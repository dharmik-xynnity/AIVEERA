import { describe, expect, it } from "vitest";
import { hanScript, preferHan, FONTS } from "@/lib/certificate/fonts";
import { wrapText } from "@/lib/certificate/layout";
import { renderCertificatePdf } from "@/lib/certificate/pdf";
import type { CanvasElement, Certificate, TemplateDesign } from "@/lib/types";
import { makeOrg } from "./fixtures";

const text = (id: string, y: number, value: string, extra: Partial<CanvasElement> = {}): CanvasElement =>
  ({ id, type: "text", x: 40, y, w: 700, h: 40, rotation: 0, opacity: 1, text: value, font: "sans", fontSize: 24, color: "#000000", align: "left", ...extra }) as CanvasElement;

async function extract(values: CanvasElement[]) {
  const cert = {
    id: "c1", certificateNumber: "CERT-2026-ABCD1234", organizationId: "o1", status: "issued", title: "Test", recipientName: "Asha", type: "achievement",
    issuedAt: "2026-01-01", expiresAt: null, issuerName: "X", issuerDesignation: "", createdAt: "2026-01-01T00:00:00Z", issuedTimestamp: null, metadata: {},
    verificationUrl: "https://example.com/v", certificateHash: null, description: "",
    design: { fontFamily: "sans", signatures: [], canvas: { width: 842, height: 595, background: "#ffffff", elements: values } } as unknown as TemplateDesign,
  } as unknown as Certificate;
  const bytes = await renderCertificatePdf(cert, makeOrg("o1"));
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pdf = await getDocument({ data: bytes, useSystemFonts: false }).promise;
  const content = await (await pdf.getPage(1)).getTextContent();
  return content.items.map((i) => ("str" in i ? i.str : "")).join("").normalize("NFC");
}

describe("certificate PDF text", () => {
  it("keeps Indic, Arabic, Hebrew and Thai text selectable", async () => {
    const lines = ["प्रमाणपत्र सफलतापूर्वक", "પ્રમાણપત્ર એનાયત કરવામાં આવે છે", "শংসাপত্র", "சான்றிதழ்", "شهادة إتمام", "תעודת הצטיינות", "ใบรับรอง"];
    const out = await extract(lines.map((l, i) => text(`t${i}`, 20 + i * 60, l)));
    for (const l of lines) expect(out).toContain(l.normalize("NFC"));
  }, 60_000);

  it("prints Gujarati fonts, Japanese and Korean instead of question marks", async () => {
    const out = await extract([text("a", 20, "ગુજરાતી", { font: "shrikhand" }), text("b", 90, "修了証書です"), text("c", 160, "수료증")]);
    expect(out).toContain("ગુજરાતી");
    expect(out).toContain("修了証書です");
    expect(out).toContain("수료증");
    expect(out).not.toContain("?");
  }, 60_000);

  it("prefers the font of the text's own language for Han characters", () => {
    expect(hanScript("修了証書です")).toBe("jp");
    expect(hanScript("수료증")).toBe("kr");
    expect(hanScript("证书")).toBe("sc");
    expect(preferHan(FONTS.sans.css, "jp")).toMatch(/'Noto Sans JP', 'Noto Sans SC', 'Noto Sans KR'/);
  });

  it("wraps Japanese, which has no spaces", () => {
    const lines = wrapText("これは修了証書です。おめでとうございます。", 20, 120, "sans");
    expect(lines.length).toBeGreaterThan(2);
    expect(lines.some((l) => l.startsWith("。"))).toBe(false);
  });
});
