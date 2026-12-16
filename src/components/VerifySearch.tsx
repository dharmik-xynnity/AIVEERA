"use client";

import { useTr } from "#tr";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Camera, CameraOff, FileCheck, Loader2, QrCode, Search, Upload } from "lucide-react";
import { cn } from "@/lib/utils";
import { DocumentAiCheck } from "@/components/ai/PublicAi";
import { useT } from "@/lib/i18n/client";

type Detector = { detect: (src: CanvasImageSource | ImageBitmap) => Promise<{ rawValue: string }[]> };

function extractId(value: string) {
  return /CERT-\d{4}-[0-9A-Z]{8}/i.exec(value)?.[0]?.toUpperCase() ?? null;
}

/** `aiDocument`: the AI document reader is available, so photos and scans can be checked too. */
export function VerifySearch({ compact = false, initial = "", aiDocument = false }: { compact?: boolean; initial?: string; aiDocument?: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const t = useT();
  const [value, setValue] = useState(initial);
  const [mode, setMode] = useState<"id" | "scan" | "pdf">("id");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const go = (raw: string, src: "id" | "qr" | "url") => {
    const id = extractId(raw);
    if (!id) return setError(t("verify.badId"));
    setBusy(true);
    router.push(`/verify/${id}?s=${raw.includes("/verify/") ? "url" : src}`);
  };

  return (
    <div className={cn("w-full", !compact && "rounded-2xl border border-slate-200 bg-white p-2 shadow-xl shadow-slate-900/5")}>
      {!compact && (<div className="mb-2 flex gap-1 rounded-xl bg-slate-100 p-1">
          {([["id", t("verify.tab.id"), Search], ["scan", t("verify.tab.scan"), QrCode], ["pdf", aiDocument ? t("verify.tab.document") : t("verify.tab.pdf"), FileCheck]] as const).map(([k, label, Icon]) => (
            <button key={k} onClick={() => { setMode(k); setError(null); }} className={cn("flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition", mode === k ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800")}>
              <Icon className="h-4 w-4" /> <span className="hidden sm:inline">{tr(label)}</span>
            </button>
          ))}
        </div>)}
      {mode === "id" && (<form onSubmit={(e) => { e.preventDefault(); setError(null); go(value, "id"); }} className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <Search className="absolute top-1/2 left-4 h-5 w-5 -translate-y-1/2 text-slate-400" />
            <input value={value} onChange={(e) => setValue(e.target.value)} className="input h-12 pl-12 font-mono text-base uppercase placeholder:font-sans placeholder:normal-case" placeholder={t("verify.placeholder")} aria-label={t("verify.field.id")} />
          </div>
          <button className="btn-primary h-12 px-6 text-base" disabled={busy}>{busy ? <Loader2 className="h-5 w-5 animate-spin" /> : t("verify.button")}</button>
        </form>)}
      {mode === "scan" && <QrScanner onResult={(v) => go(v, "qr")} onError={setError} />}
      {mode === "pdf" && <PdfCheck onError={setError} ai={aiDocument} />}
      {error && <p className="mt-2 px-2 text-sm text-red-600">{tr.message(error)}</p>}
    </div>
  );
}

function QrScanner({ onResult, onError }: { onResult: (v: string) => void; onError: (e: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [active, setActive] = useState(false);
  const [supported, setSupported] = useState(true);
  const t = useT();
  const stream = useRef<MediaStream | null>(null);
  useEffect(() => {
    setSupported("BarcodeDetector" in window);
    return () => stream.current?.getTracks().forEach((t) => t.stop());
  }, []);
  const getDetector = (): Detector | null => {
    const BD = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
    return BD ? new BD({ formats: ["qr_code"] }) : null;
  };
  const start = async () => {
    const detector = getDetector();
    if (!detector) return onError(t("verify.scan.unsupported"));
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      if (video.current) {
        video.current.srcObject = stream.current;
        await video.current.play();
      }
      setActive(true);
      const tick = async () => {
        if (!video.current || !stream.current) return;
        try {
          const codes = await detector.detect(video.current);
          if (codes[0]) {
            stream.current.getTracks().forEach((t) => t.stop());
            stream.current = null;
            setActive(false);
            return onResult(codes[0].rawValue);
          }
        } catch {}
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    } catch {
      onError(t("verify.scan.denied"));
    }
  };
  const stop = () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setActive(false);
  };
  const fromImage = async (file: File) => {
    const detector = getDetector();
    if (!detector) return onError(t("verify.scan.noImageSupport"));
    const bmp = await createImageBitmap(file);
    const codes = await detector.detect(bmp);
    if (!codes[0]) return onError(t("verify.scan.none"));
    onResult(codes[0].rawValue);
  };
  return (
    <div className="space-y-3 p-2">
      <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-xl bg-slate-900">
        <video ref={video} className={cn("h-full w-full object-cover", !active && "hidden")} muted playsInline />
        {active && <div className="pointer-events-none absolute inset-[18%] rounded-2xl border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />}
        {!active && <div className="text-center text-slate-400"><QrCode className="mx-auto h-12 w-12" /><p className="mt-2 text-sm">{t("verify.scan.point")}</p></div>}
      </div>
      <div className="flex flex-wrap gap-2">
        {active ? <button className="btn-secondary" onClick={stop}><CameraOff className="h-4 w-4" /> {t("verify.scan.stop")}</button> : <button className="btn-primary" onClick={start} disabled={!supported}><Camera className="h-4 w-4" /> {t("verify.scan.start")}</button>}
        <label className="btn-secondary cursor-pointer"><Upload className="h-4 w-4" /> {t("verify.scan.upload")}<input type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && fromImage(e.target.files[0])} /></label>
      </div>
      {!supported && <p className="text-xs text-slate-500">{t("verify.scan.tip")}</p>}
    </div>
  );
}

function PdfCheck({ onError, ai }: { onError: (e: string) => void; ai: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    certificateNumber: string | null; match: boolean | null; message: string;
    /** signer is only set once the signing certificate is recognized as one AIVEERA uses */
    signature?: { signed: boolean; intact: boolean; signer: string | null; recognized?: boolean };
    /** the headline already says the file was changed after it was signed */
    alteredAfterSigning?: boolean;
    /** the headline already says the PDF was signed with a certificate AIVEERA does not use */
    unknownSigner?: boolean;
  } | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const upload = async (f: File) => {
    setResult(null);
    setFile(f);
    // photos and scans have no embedded fingerprint: go straight to the AI reader
    if (f.type !== "application/pdf") {
      if (!ai) onError(t("verify.pdf.only"));
      return;
    }
    setBusy(true);
    const fd = new FormData();
    fd.append("file", f);
    try {
      const r = await fetch("/api/verify/pdf", { method: "POST", body: fd });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? t("verify.pdf.failed"));
      setResult(j);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3 p-2">
      <label className="flex cursor-pointer flex-col items-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-6 py-10 text-center hover:border-brand-400">
        {busy ? <Loader2 className="h-8 w-8 animate-spin text-brand-600" /> : <FileCheck className="h-8 w-8 text-slate-400" />}
        <p className="mt-3 text-sm font-medium text-slate-800">{ai ? t("verify.pdf.uploadAi") : t("verify.pdf.upload")}</p>
        <p className="text-xs text-slate-500">{t("verify.pdf.private")}</p>
        <input type="file" accept={ai ? "application/pdf,image/png,image/jpeg,image/webp" : "application/pdf"} className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
      </label>
      {result && (<div className={cn("rounded-lg border p-3 text-sm", result.match ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-red-200 bg-red-50 text-red-900")}>
          <p className="font-semibold">{tr.message(result.message)}</p>
          {result.signature?.signed && (result.signature.intact && result.signature.recognized && result.signature.signer
            ? <p className="mt-1">{t("verify.pdf.signed", { signer: result.signature.signer })}</p>
            : !result.alteredAfterSigning && !result.unknownSigner && <p className="mt-1">{t("verify.pdf.signatureBroken")}</p>)}
          {result.certificateNumber && <button className="mt-2 text-sm font-semibold underline" onClick={() => router.push(`/verify/${result.certificateNumber}?s=pdf`)}>{t("verify.pdf.open", { number: result.certificateNumber })}</button>}
        </div>)}
      {ai && file && (file.type !== "application/pdf" || (result && !result.match)) && <DocumentAiCheck key={`${file.name}:${file.size}:${file.lastModified}`} file={file} />}
    </div>
  );
}
