import crypto from "node:crypto";
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRef, PDFString } from "pdf-lib";
import { signDetached, cmsCertificates, readSignedCms, type CmsSigner } from "./cms";
import { parse } from "./asn1";
import { certInfo, crlUrls } from "./x509";

/**
 * PAdES signatures for certificate PDFs (AV-70).
 *
 * 1. `addSignaturePlaceholder` adds an invisible signature field whose /Contents is a block of zeros and whose
 *    /ByteRange is a fixed-width placeholder; the document must then be saved without object streams.
 * 2. `signPdf` fills in the byte range, signs the bytes around /Contents (CMS, ETSI.CAdES.detached) and writes the
 *    signature into the placeholder. With a time-stamp this is PAdES-B-T.
 * 3. It then appends an incremental update with a document security store (/DSS: the signer's and the time-stamp
 *    authority's certificates and their CRLs, when they publish any), which is what PAdES-B-LT adds. An incremental
 *    update leaves the signed bytes untouched, so the signature stays valid; any other change breaks it.
 */

const BYTE_RANGE_PLACEHOLDER = "**********";
/** how pdf-lib writes the placeholder array (spacing varies, so match it) */
const BYTE_RANGE_PATTERN = /\/ByteRange\s*\[\s*0\s+\/\*{10}\s+\/\*{10}\s+\/\*{10}\s*\]/g;

export interface SignatureDetails {
  /** shown by readers as the signer's name when the certificate has none to show */
  name: string;
  reason: string;
  location?: string;
  contactInfo?: string;
}

/** Bytes reserved for the CMS signature: the chain, the signature, a time-stamp token and some headroom. */
export function signatureSize(chain: Buffer[], timestamped: boolean) {
  return chain.reduce((n, c) => n + c.length, 0) + 2048 + (timestamped ? 12_288 : 0);
}

export function addSignaturePlaceholder(doc: PDFDocument, details: SignatureDetails, size: number, now = new Date()) {
  const ctx = doc.context;
  const sig = ctx.obj({
    Type: "Sig",
    Filter: "Adobe.PPKLite",
    SubFilter: "ETSI.CAdES.detached",
    ByteRange: [0, PDFName.of(BYTE_RANGE_PLACEHOLDER), PDFName.of(BYTE_RANGE_PLACEHOLDER), PDFName.of(BYTE_RANGE_PLACEHOLDER)],
    Contents: PDFHexString.of("0".repeat(size * 2)),
    M: PDFString.fromDate(now),
    Name: PDFHexString.fromText(details.name),
    Reason: PDFHexString.fromText(details.reason),
    ...(details.location ? { Location: PDFHexString.fromText(details.location) } : {}),
    ...(details.contactInfo ? { ContactInfo: PDFHexString.fromText(details.contactInfo) } : {}),
  });
  const sigRef = ctx.register(sig);
  const page = doc.getPage(0);
  const widget = ctx.obj({
    Type: "Annot", Subtype: "Widget", FT: "Sig", Rect: [0, 0, 0, 0], F: 132, // print + locked
    T: PDFHexString.fromText("AIVEERA signature"), V: sigRef, P: page.ref,
  });
  const widgetRef = ctx.register(widget);
  const annots = page.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
  if (annots) annots.push(widgetRef);
  else page.node.set(PDFName.of("Annots"), ctx.obj([widgetRef]));
  doc.catalog.set(PDFName.of("AcroForm"), ctx.obj({ Fields: [widgetRef], SigFlags: 3 }));
}

export interface PdfSigner extends CmsSigner {
  details: SignatureDetails;
  /** time-stamp the signature (RFC 3161) */
  timestamp?: (sha256: Buffer) => Promise<Buffer | null>;
  /** fetches CRLs for the document security store; omit to leave revocation data out */
  fetchCrl?: (url: string) => Promise<Buffer | null>;
}

/** Writes `text` over `bytes` at `at` (same length). */
function overwrite(bytes: Buffer, at: number, text: string) {
  bytes.write(text, at, "latin1");
}

/** Signs a PDF saved from a document that went through addSignaturePlaceholder. */
export async function signPreparedPdf(input: Uint8Array, signer: PdfSigner): Promise<{ pdf: Uint8Array; timestamped: boolean }> {
  const pdf = Buffer.from(input);
  const text = pdf.toString("latin1");
  const placeholders = [...text.matchAll(BYTE_RANGE_PATTERN)];
  if (placeholders.length !== 1) throw new Error("signature placeholder not found");
  const brAt = placeholders[0].index;
  const brLength = placeholders[0][0].length;
  const contentsMatch = /\/Contents\s*(<0{512,}>)/.exec(text);
  if (!contentsMatch) throw new Error("signature contents placeholder not found");
  const contentsStart = contentsMatch.index + contentsMatch[0].length - contentsMatch[1].length;
  const contentsEnd = contentsStart + contentsMatch[1].length;
  const range = [0, contentsStart, contentsEnd, pdf.length - contentsEnd];
  const filled = `/ByteRange [${range.join(" ")}]`;
  if (filled.length > brLength) throw new Error("document too large to sign");
  overwrite(pdf, brAt, filled.padEnd(brLength, " "));

  const digest = crypto.createHash("sha256").update(pdf.subarray(0, contentsStart)).update(pdf.subarray(contentsEnd)).digest();
  const cms = await signDetached(digest, signer, { timestamp: signer.timestamp });
  const hex = cms.der.toString("hex");
  const room = contentsEnd - contentsStart - 2;
  if (hex.length > room) throw new Error(`signature (${hex.length / 2} bytes) does not fit the ${room / 2}-byte placeholder`);
  overwrite(pdf, contentsStart + 1, hex.padEnd(room, "0"));

  const dssCerts = [...signer.chain, ...(cms.timestampToken ? cmsCertificates(cms.timestampToken) : [])];
  const withDss = await appendDss(pdf, dssCerts, signer.fetchCrl);
  return { pdf: withDss, timestamped: cms.timestamped };
}

const uniqueBuffers = (list: Buffer[]) => {
  const seen = new Set<string>();
  return list.filter((b) => {
    const k = crypto.createHash("sha256").update(b).digest("hex");
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

/** Appends an incremental update that adds /DSS (certificates and CRLs) to the catalog. */
export async function appendDss(pdf: Buffer, certs: Buffer[], fetchCrl?: (url: string) => Promise<Buffer | null>): Promise<Buffer> {
  const certList = uniqueBuffers(certs);
  const crls: Buffer[] = [];
  if (fetchCrl) {
    const urls = [...new Set(certList.flatMap((c) => {
      try {
        return crlUrls(certInfo(c));
      } catch {
        return [];
      }
    }))];
    const fetched = await Promise.all(urls.map((u) => fetchCrl(u).catch(() => null)));
    crls.push(...uniqueBuffers(fetched.filter((c): c is Buffer => Boolean(c))));
  }

  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  const { Root, Info, ID } = doc.context.trailerInfo;
  if (!(Root instanceof PDFRef)) throw new Error("PDF has no catalog reference");
  const startXref = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(pdf.subarray(Math.max(0, pdf.length - 1024)).toString("latin1"));
  if (!startXref) throw new Error("PDF has no startxref");

  let next = doc.context.largestObjectNumber + 1;
  const objects: { num: number; body: Buffer }[] = [];
  const addStream = (data: Buffer) => {
    const num = next++;
    objects.push({ num, body: Buffer.concat([Buffer.from(`<< /Length ${data.length} >>\nstream\n`, "latin1"), data, Buffer.from("\nendstream", "latin1")]) });
    return `${num} 0 R`;
  };
  const certRefs = certList.map(addStream);
  const crlRefs = crls.map(addStream);
  const dssNum = next++;
  objects.push({ num: dssNum, body: Buffer.from(`<< /Type /DSS /Certs [${certRefs.join(" ")}]${crlRefs.length ? ` /CRLs [${crlRefs.join(" ")}]` : ""} >>`, "latin1") });

  const catalog = doc.catalog.clone(doc.context);
  catalog.set(PDFName.of("DSS"), PDFRef.of(dssNum));
  const extensions = PDFDict.withContext(doc.context);
  extensions.set(PDFName.of("ESIC"), doc.context.obj({ BaseVersion: PDFName.of("1.7"), ExtensionLevel: PDFNumber.of(5) }));
  if (!catalog.has(PDFName.of("Extensions"))) catalog.set(PDFName.of("Extensions"), extensions);
  objects.push({ num: Root.objectNumber, body: Buffer.from(catalog.toString(), "latin1") });

  const parts: Buffer[] = [pdf, Buffer.from(pdf[pdf.length - 1] === 0x0a ? "" : "\n", "latin1")];
  let offset = parts.reduce((n, p) => n + p.length, 0);
  const offsets = new Map<number, number>();
  for (const o of objects) {
    const chunk = Buffer.concat([Buffer.from(`${o.num} ${o.num === Root.objectNumber ? Root.generationNumber : 0} obj\n`, "latin1"), o.body, Buffer.from("\nendobj\n", "latin1")]);
    offsets.set(o.num, offset);
    parts.push(chunk);
    offset += chunk.length;
  }
  const xrefAt = offset;
  const nums = [...offsets.keys()].sort((a, b) => a - b);
  let xref = "xref\n";
  for (let i = 0; i < nums.length;) {
    let j = i;
    while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
    xref += `${nums[i]} ${j - i + 1}\n`;
    for (let k = i; k <= j; k++) {
      const gen = nums[k] === Root.objectNumber ? Root.generationNumber : 0;
      xref += `${String(offsets.get(nums[k])).padStart(10, "0")} ${String(gen).padStart(5, "0")} n \n`;
    }
    i = j + 1;
  }
  const trailer = [`/Size ${next}`, `/Root ${Root.toString()}`, ...(Info ? [`/Info ${Info.toString()}`] : []), ...(ID ? [`/ID ${ID.toString()}`] : []), `/Prev ${startXref[1]}`];
  parts.push(Buffer.from(`${xref}trailer\n<< ${trailer.join(" ")} >>\nstartxref\n${xrefAt}\n%%EOF\n`, "latin1"));
  return Buffer.concat(parts);
}

/** Reads the PAdES signature of a PDF: the signed byte ranges and the CMS blob (for checks and tests). */
export function extractSignature(input: Uint8Array) {
  const pdf = Buffer.from(input);
  const text = pdf.toString("latin1");
  const m = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/.exec(text);
  if (!m) return null;
  const [a, b, c, d] = m.slice(1).map(Number);
  const signed = Buffer.concat([pdf.subarray(a, a + b), pdf.subarray(c, c + d)]);
  // the placeholder is padded with zeros after the DER blob; its own length says where it ends
  const cms = Buffer.from(parse(Buffer.from(text.slice(a + b + 1, c - 1), "hex")).raw);
  return { byteRange: [a, b, c, d], signed, cms, signedRevisionEnd: c + d };
}

/**
 * Whether everything after the signed revision is limited to what appendDss() writes (call with the end of the
 * signed revision): new streams and a /DSS dictionary, plus the catalog again with only /DSS and /Extensions added.
 * Any other change (a page, an annotation, form values, a new /Root or /Info, a deleted object) returns false,
 * because readers render it although it is not covered by the signature.
 */
export async function onlyDssAfterSignature(pdf: Buffer, signedEnd: number) {
  const tail = pdf.subarray(signedEnd).toString("latin1");
  if (!tail.trim()) return true;
  const base = await PDFDocument.load(pdf.subarray(0, signedEnd), { updateMetadata: false, ignoreEncryption: true });
  const { Root, Info } = base.context.trailerInfo;
  if (!(Root instanceof PDFRef)) return false;
  const largest = base.context.largestObjectNumber;

  // walk the appended objects, skipping stream data by its /Length so binary CRLs cannot fake an "endobj"
  const defined = new Map<number, string>();
  let rest = "";
  let i = 0;
  const objHead = /(\d+)\s+(\d+)\s+obj\b/g;
  for (;;) {
    objHead.lastIndex = i;
    const m = objHead.exec(tail);
    if (!m) {
      rest += tail.slice(i);
      break;
    }
    rest += tail.slice(i, m.index);
    let j = m.index + m[0].length;
    const streamAt = /^\s*(<<[\s\S]*?>>)\s*stream\r?\n/.exec(tail.slice(j, j + 4096));
    let body: string;
    if (streamAt) {
      const len = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(streamAt[1]);
      if (!len) return false;
      j += streamAt[0].length + Number(len[1]);
      body = `${streamAt[1]} stream`;
    } else {
      const stop = tail.indexOf("endobj", j);
      if (stop < 0) return false;
      body = tail.slice(j, stop);
      j = stop;
    }
    const close = /^\s*(?:endstream\s*)?endobj/.exec(tail.slice(j));
    if (!close) return false;
    const num = Number(m[1]);
    if (defined.has(num)) return false;
    defined.set(num, body.trim());
    i = j + close[0].length;
  }

  for (const [num, body] of defined) {
    if (num === Root.objectNumber) continue;
    if (num <= largest) return false; // an existing object was rewritten
    const isStream = /^<<\s*\/Length\s+\d+\s*>>\s*stream$/.test(body);
    const isDss = /^<<\s*\/Type\s*\/DSS\b/.test(body);
    if (!isStream && !isDss) return false;
  }

  // what is left outside objects: cross-reference sections and trailers only
  const xrefEntries = [...rest.matchAll(/(\d{10}) (\d{5}) ([nf])/g)];
  const subsections = [...rest.matchAll(/^(\d+) (\d+)\s*$/gm)];
  if (/\/Type\s*\/XRef|\/Encrypt\b|\/XRefStm\b/.test(rest)) return false;
  let entry = 0;
  for (const sub of subsections) {
    for (let k = 0; k < Number(sub[2]); k++, entry++) {
      const e = xrefEntries[entry];
      if (!e) return false;
      const num = Number(sub[1]) + k;
      if (e[3] === "f" ? num !== 0 : !defined.has(num)) return false;
    }
  }
  for (const t of rest.matchAll(/trailer\s*<<([\s\S]*?)>>\s*startxref/g)) {
    const root = /\/Root\s+(\d+)\s+(\d+)\s+R/.exec(t[1]);
    if (!root || Number(root[1]) !== Root.objectNumber) return false;
    const info = /\/Info\s+(\d+)\s+(\d+)\s+R/.exec(t[1]);
    if (info && !(Info instanceof PDFRef && Number(info[1]) === Info.objectNumber)) return false;
  }

  if (defined.has(Root.objectNumber)) {
    const full = await PDFDocument.load(pdf, { updateMetadata: false, ignoreEncryption: true });
    const before = base.catalog;
    const after = full.catalog;
    const allowed = new Set(["/DSS", "/Extensions"]);
    for (const [key, value] of after.entries()) {
      if (allowed.has(key.toString())) continue;
      if (before.get(key)?.toString() !== value.toString()) return false;
    }
    for (const [key] of before.entries()) if (!allowed.has(key.toString()) && !after.has(key)) return false;
    const ext = after.get(PDFName.of("Extensions"));
    if (ext && !before.has(PDFName.of("Extensions")) && / R\b/.test(ext.toString())) return false;
  }
  return true;
}

export interface PdfSignatureCheck {
  signed: boolean;
  /** the signed bytes are unchanged, the signature verifies, and nothing but the /DSS was added afterwards */
  intact: boolean;
  /** common name of the signing certificate as it claims it; only meaningful once the certificate is recognized */
  signer: string | null;
  /** SHA-256 of the signing certificate (DER), to compare with the certificates AIVEERA signs with */
  signerFingerprint: string | null;
  timestamped: boolean;
}

/**
 * Checks the PAdES signature of a PDF: whether one is present, whether the signed bytes are unchanged, the
 * signature verifies with the certificate it carries and only the /DSS was appended. It does not decide whether the
 * signer is trustworthy: anyone can sign a PDF with a certificate of their own, so callers compare
 * signerFingerprint with the certificates they actually use.
 */
export async function checkPdfSignature(input: Uint8Array): Promise<PdfSignatureCheck> {
  const none = { signer: null, signerFingerprint: null, timestamped: false };
  let sig;
  try {
    sig = extractSignature(input);
  } catch {
    return { signed: true, intact: false, ...none };
  }
  if (!sig) return { signed: false, intact: false, ...none };
  try {
    const cms = readSignedCms(sig.cms);
    const digest = crypto.createHash("sha256").update(sig.signed).digest();
    const digestOk = Boolean(cms.digest && cms.digest.equals(digest));
    for (const der of cms.certificates) {
      const x = new crypto.X509Certificate(der);
      const ec = x.publicKey.asymmetricKeyType === "ec";
      if (crypto.verify("sha256", cms.signedAttrs, ec ? { key: x.publicKey, dsaEncoding: "der" } : x.publicKey, cms.signature)) {
        const cn = /(?:^|\n)CN=([^\n]+)/.exec(x.subject)?.[1] ?? x.subject;
        const tailOk = digestOk && await onlyDssAfterSignature(Buffer.from(input), sig.signedRevisionEnd).catch(() => false);
        return {
          signed: true, intact: digestOk && tailOk, signer: cn,
          signerFingerprint: crypto.createHash("sha256").update(der).digest("hex"), timestamped: Boolean(cms.timestampToken),
        };
      }
    }
    return { signed: true, intact: false, ...none, timestamped: Boolean(cms.timestampToken) };
  } catch {
    return { signed: true, intact: false, ...none };
  }
}
