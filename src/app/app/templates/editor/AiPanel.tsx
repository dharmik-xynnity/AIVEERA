"use client";

import { useTr } from "#tr";
import { useEffect, useRef, useState, useTransition } from "react";
import { AlertCircle, ArrowUp, FileUp, ImageUp, Languages, Loader2, RotateCcw, Sparkles, Undo2, Wand2, X } from "lucide-react";
import type { CanvasDesign } from "@/lib/types";
import { cn } from "@/lib/utils";
import { streamStudio, type StudioStage } from "./studio-client";
import { ACCEPTED_TYPES, prepareUpload, type PreparedUpload } from "@/lib/certificate/prepare-upload";
import { translateDesignAction } from "@/lib/ai/actions";
import { TRANSLATION_LANGUAGES } from "@/lib/ai/features";

interface Turn {
  kind: "chat" | "import" | "translate";
  prompt: string;
  summary: string;
  templateName: string | null;
  skipped: number;
  crops?: number;
  /** the imported design has no verification QR code */
  missingQr?: boolean;
}

const STARTERS = [
  "An elegant award certificate for our annual sales gala, navy and gold, with two signatures",
  "A modern course completion certificate for a data science bootcamp in teal",
  "A playful certificate for a kids' swimming gala with bright colours",
  "A formal internship certificate on A4 portrait, minimal and black & white",
];
const STAGE_LABEL: Record<StudioStage | "starting", string> = {
  starting: "Starting…",
  picking: "Choosing the best library design…",
  designing: "Tailoring colours, fonts and wording…",
  reading: "Reading your design…",
  rebuilding: "Rebuilding it as an editable design…",
  finishing: "Applying the changes…",
};
const ASSIST_STEPS = ["picking", "designing", "finishing"] as const;
const IMPORT_STEPS = ["reading", "rebuilding", "finishing"] as const;
const FOLLOW_UPS = ["Make the title bigger", "Use our brand colours", "Use a script font for the name", "Add a subtle dotted background", "Make it more minimal"];

/** Studio panel: plain-language design requests and design import, handled by the configured AI agents. Each result is one undoable step. */
export function AiPanel({ canvas, canChat, canImport, canTranslate = false, apply, undo }: {
  canvas: CanvasDesign;
  canChat: boolean;
  canImport: boolean;
  canTranslate?: boolean;
  apply: (next: CanvasDesign) => void;
  undo: () => void;
}) {
  const tr = useTr();
  const [prompt, setPrompt] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [translating, startTransition] = useTransition();
  const [pendingKind, setPendingKind] = useState<Turn["kind"]>("chat");
  // streamed Studio requests (design assistant, import): progress stage, elapsed time and Cancel
  const [streaming, setStreaming] = useState(false);
  const [stage, setStage] = useState<StudioStage | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const pending = translating || streaming;
  useEffect(() => {
    if (!streaming) return;
    const t0 = Date.now();
    setElapsed(0);
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(id);
  }, [streaming]);
  useEffect(() => () => abortRef.current?.abort(), []);

  async function runStream<T extends { canvas: CanvasDesign }>(body: Record<string, unknown>, onDone: (r: T) => void) {
    const controller = new AbortController();
    abortRef.current = controller;
    setStreaming(true);
    setStage(null);
    try {
      const res = await streamStudio<T>(body, controller.signal, setStage);
      if (res.cancelled) return;
      if (res.error) setError(res.error);
      else if (res.result) onDone(res.result);
    } finally {
      abortRef.current = null;
      setStreaming(false);
      setStage(null);
    }
  }

  function cancel() {
    abortRef.current?.abort();
    setError(tr("Cancelled — no credits were used."));
  }
  const [undone, setUndone] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [translateOpen, setTranslateOpen] = useState(false);
  const [language, setLanguage] = useState<string>("Spanish");
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [turns.length, pending, importOpen]);

  function send(text = prompt) {
    const request = text.trim();
    if (request.length < 3 || pending || !canChat) return;
    setError(null);
    setPendingKind("chat");
    void runStream<{ canvas: CanvasDesign; summary: string; templateName: string | null; skipped: number }>(
      { kind: "assist", prompt: request, canvas, history: turns.map((t) => ({ prompt: t.prompt, summary: t.summary })) },
      (res) => {
        apply(res.canvas);
        setUndone(false);
        setTurns((t) => [...t, { kind: "chat", prompt: request, summary: res.summary, templateName: res.templateName, skipped: res.skipped }]);
        setPrompt("");
      },
    );
  }

  function runImport(upload: PreparedUpload, fileName: string, note: string) {
    setError(null);
    setPendingKind("import");
    void runStream<{ canvas: CanvasDesign; summary: string; skipped: number; crops: number }>(
      { kind: "import", image: upload.dataUrl, note, rights: true },
      (res) => {
        apply(res.canvas);
        setUndone(false);
        setImportOpen(false);
        setTurns((t) => [...t, { kind: "import", prompt: `Rebuild my design from ${fileName}${note ? ` — ${note}` : ""}`, summary: res.summary, templateName: null, skipped: res.skipped, crops: res.crops, missingQr: !res.canvas.elements.some((e) => e.type === "qr") }]);
      },
    );
  }

  function runTranslate() {
    const texts = canvas.elements.filter((e) => e.type === "text" && e.text?.trim()).map((e) => ({ id: e.id, text: e.text! }));
    if (!texts.length) return setError(tr("This design has no text to translate."));
    setError(null);
    setPendingKind("translate");
    startTransition(async () => {
      const res = await translateDesignAction({ language, texts });
      if (!res.ok) return setError(res.error);
      const byId = new Map(res.data.texts.map((t) => [t.id, t.text]));
      apply({ ...canvas, elements: canvas.elements.map((e) => (byId.has(e.id) ? { ...e, text: byId.get(e.id)! } : e)) });
      setUndone(false);
      setTranslateOpen(false);
      setTurns((t) => [...t, {
        kind: "translate", prompt: `Translate the design into ${language}`, templateName: null, skipped: res.data.kept,
        summary: `Translated ${texts.length - res.data.kept} text${texts.length - res.data.kept === 1 ? "" : "s"} into ${language}. Dynamic fields such as {{recipient}} were kept as they are. Check long lines still fit.`,
      }]);
    });
  }

  const translateCard = translateOpen && canTranslate && (
    <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
      <div className="mb-2 flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-900"><Languages className="h-3.5 w-3.5 text-brand-600" />{" "}{tr("Translate design")}</span>
        <button onClick={() => setTranslateOpen(false)} className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label={tr("Close translate")}><X className="h-3.5 w-3.5" /></button>
      </div>
      <label className="block text-[11px] font-medium text-slate-600">{tr("Language")}
        <select value={language} onChange={(e) => setLanguage(e.target.value)} disabled={pending} className="input mt-1 text-xs">
          {TRANSLATION_LANGUAGES.map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
      </label>
      <p className="mt-2 text-[11px] leading-snug text-slate-500">{tr("Every text on the page is translated; dynamic fields and names stay unchanged. Scripts the chosen font lacks (Hindi, Arabic, Chinese…) print with a matching Noto font.")}</p>
      <div className="mt-3 flex justify-end gap-2">
        <button onClick={() => setTranslateOpen(false)} className="btn-secondary btn-sm" disabled={pending}>{tr("Cancel")}</button>
        <button onClick={runTranslate} disabled={pending} className="btn-primary btn-sm">{pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Languages className="h-3.5 w-3.5" />}{" "}{tr("Translate")}</button>
      </div>
    </div>
  );

  const importCard = importOpen && canImport && (
    <ImportCard pending={pending} onCancel={() => setImportOpen(false)} onSubmit={runImport} onError={setError} />
  );

  return (
    <div className="-m-4 flex h-[calc(100%+2rem)] flex-col">
      <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto p-4">
        {turns.length === 0 && !pending && !importOpen && !translateOpen && (<div>
            <div className="rounded-xl border border-brand-100 bg-gradient-to-br from-brand-50 to-white p-3.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900"><Wand2 className="h-4 w-4 text-brand-600" />{" "}{tr("Design with AI")}</div>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                {canChat ? tr("Describe the certificate — occasion, style, colours, signatures. The assistant picks the best library design and tailors it. Then refine it with follow-ups.") : tr("Upload a certificate you already use and the assistant rebuilds it as an editable design.")}
              </p>
            </div>
            {canImport && (<button onClick={() => { setImportOpen(true); setError(null); }}
                className="mt-3 flex w-full items-start gap-3 rounded-xl border border-dashed border-slate-300 p-3 text-left transition hover:border-brand-400 hover:bg-brand-50/40">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-600/10 text-brand-700"><ImageUp className="h-4 w-4" /></span>
                <span>
                  <span className="block text-xs font-semibold text-slate-900">{tr("Import an existing design")}</span>
                  <span className="mt-0.5 block text-[11px] leading-snug text-slate-500">{tr("Upload an image or PDF of your certificate. We rebuild it with editable text, shapes and your artwork.")}</span>
                </span>
              </button>)}
            {canTranslate && (<button onClick={() => { setTranslateOpen(true); setImportOpen(false); setError(null); }}
                className="mt-2 flex w-full items-start gap-3 rounded-xl border border-dashed border-slate-300 p-3 text-left transition hover:border-brand-400 hover:bg-brand-50/40">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-600/10 text-brand-700"><Languages className="h-4 w-4" /></span>
                <span>
                  <span className="block text-xs font-semibold text-slate-900">{tr("Translate this design")}</span>
                  <span className="mt-0.5 block text-[11px] leading-snug text-slate-500">{tr("Create a Spanish, French, German … version while keeping the layout and dynamic fields.")}</span>
                </span>
              </button>)}
            {canChat && (<>
                <p className="mt-4 mb-2 text-[11px] font-semibold tracking-wide text-slate-400 uppercase">{tr("Or try")}</p>
                <div className="space-y-1.5">
                  {STARTERS.map((s) => (
                    <button key={s} onClick={() => send(s)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-left text-xs leading-snug text-slate-700 transition hover:border-brand-300 hover:bg-brand-50/50">
                      {tr(s)}
                    </button>
                  ))}
                </div>
              </>)}
          </div>)}

        {turns.map((t, i) => (
          <div key={i} className="space-y-2">
            <div className="ml-6 flex items-start gap-1.5 rounded-xl rounded-tr-sm bg-brand-600 px-3 py-2 text-xs leading-relaxed text-white">
              {t.kind === "import" && <FileUp className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
              {t.kind === "translate" && <Languages className="mt-0.5 h-3.5 w-3.5 shrink-0" />}<span>{t.prompt}</span>
            </div>
            <div className="mr-4 rounded-xl rounded-tl-sm border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-700">
              <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-brand-700"><Sparkles className="h-3 w-3" />{" "}{tr("Assistant")}</div>
              {t.templateName && <p className="mb-1 text-slate-500">{tr("Started from {0}.", <span className="font-medium text-slate-700">{t.templateName}</span>)}</p>}
              <p>{t.summary}</p>
              {t.kind === "import" && (<p className="mt-1 text-slate-500">
                  {tr("{0}Check the dynamic fields, then refine with follow-ups{1}.", t.crops ? tr("{0} piece{1} of artwork (logos, seals, signatures) kept as images. ", t.crops, t.crops === 1 ? "" : "s") : "", canChat ? "" : tr(" in the other panels"))}
                </p>)}
              {t.missingQr && <p className="mt-1 text-amber-700">{tr("The original has no verification QR code — add one from Elements so recipients' certificates can be verified.")}</p>}
              {t.kind === "translate" && t.skipped > 0 && <p className="mt-1 text-amber-700">{tr("{0} text{1} kept in the original language because the translation changed a dynamic field.", t.skipped, t.skipped === 1 ? tr(" was") : tr("s were"))}</p>}
              {t.kind !== "translate" && t.skipped > 0 && <p className="mt-1 text-amber-700">{tr("{0} suggested item{1} not valid and skipped.", t.skipped, t.skipped === 1 ? tr(" was") : tr("s were"))}</p>}
              {i === turns.length - 1 && (<button onClick={() => { undo(); setUndone(true); }} disabled={undone}
                  className="mt-2 inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50">
                  <Undo2 className="h-3 w-3" /> {undone ? tr("Undone") : tr("Undo this change")}
                </button>)}
            </div>
          </div>
        ))}

        {importCard}
        {translateCard}

        {pending && (<div className="mr-4 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-600" role="status" aria-live="polite">
            <div className="flex items-start gap-2">
              <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-brand-600" />
              <span className="flex-1">
                {pendingKind === "translate" ? tr("Translating into {0}…", language) : tr(STAGE_LABEL[stage ?? (pendingKind === "import" ? "reading" : "starting")])}
                {streaming && <span className="block text-[11px] text-slate-400">{elapsed}s{pendingKind === "import" ? tr(" · usually under a minute") : ""}</span>}
              </span>
              {streaming && (<button type="button" onClick={cancel} className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100">{tr("Cancel")}</button>)}
            </div>
            {streaming && (<ol className="mt-2 flex gap-1" aria-hidden="true">
                {(pendingKind === "import" ? IMPORT_STEPS : ASSIST_STEPS).map((st) => {
                  const steps: readonly string[] = pendingKind === "import" ? IMPORT_STEPS : ASSIST_STEPS;
                  const done = stage ? steps.indexOf(st) <= steps.indexOf(stage) : false;
                  return <li key={st} className={cn("h-1 flex-1 rounded-full", done ? "bg-brand-500" : "bg-slate-200")} />;
                })}
              </ol>)}
          </div>)}

        {error && (<div className="flex gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700" role="alert">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> <span>{tr.message(error)}</span>
          </div>)}
      </div>

      <div className="border-t border-slate-200 p-3">
        {canChat && turns.length > 0 && !pending && (<div className="mb-2 flex flex-wrap gap-1">
            {FOLLOW_UPS.map((f) => (
              <button key={f} onClick={() => send(f)} className="rounded-full border border-slate-200 px-2 py-0.5 text-[11px] text-slate-600 hover:border-brand-300 hover:text-brand-700">{tr(f)}</button>
            ))}
          </div>)}
        {canChat ? (<div className="relative">
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
              rows={3}
              maxLength={1500}
              placeholder={turns.length ? tr("Ask for a change… e.g. make the title bigger") : tr("Describe your certificate…")}
              aria-label={tr("Describe the design you want")}
              className={cn("input w-full resize-none text-xs", canImport && canTranslate ? "pr-28" : canImport || canTranslate ? "pr-20" : "pr-11")}
              disabled={pending}
            />
            <div className="absolute right-2 bottom-2 flex gap-1">
              {canTranslate && (<button onClick={() => { setTranslateOpen((o) => !o); setImportOpen(false); setError(null); }} disabled={pending} title={tr("Translate design")} aria-label={tr("Translate design")}
                  className={cn("flex h-7 w-7 items-center justify-center rounded-md border transition disabled:opacity-50", translateOpen ? "border-brand-300 bg-brand-50 text-brand-700" : "border-slate-200 bg-white text-slate-500 hover:text-brand-700")}>
                  <Languages className="h-3.5 w-3.5" />
                </button>)}
              {canImport && (<button onClick={() => { setImportOpen((o) => !o); setTranslateOpen(false); setError(null); }} disabled={pending} title={tr("Import a design (image or PDF)")} aria-label={tr("Import a design")}
                  className={cn("flex h-7 w-7 items-center justify-center rounded-md border transition disabled:opacity-50", importOpen ? "border-brand-300 bg-brand-50 text-brand-700" : "border-slate-200 bg-white text-slate-500 hover:text-brand-700")}>
                  <ImageUp className="h-3.5 w-3.5" />
                </button>)}
              <button onClick={() => send()} disabled={pending || prompt.trim().length < 3} title={tr("Send (Enter)")} aria-label={tr("Send")}
                className="flex h-7 w-7 items-center justify-center rounded-md bg-brand-600 text-white transition hover:bg-brand-700 disabled:bg-slate-300">
                {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowUp className="h-4 w-4" />}
              </button>
            </div>
          </div>) : (<div className="flex gap-2">
            {canImport && <button onClick={() => { setImportOpen(true); setTranslateOpen(false); setError(null); }} disabled={pending} className="btn-secondary flex-1 justify-center text-xs"><ImageUp className="h-4 w-4" />{" "}{tr("Import")}</button>}
            {canTranslate && <button onClick={() => { setTranslateOpen(true); setImportOpen(false); setError(null); }} disabled={pending} className="btn-secondary flex-1 justify-center text-xs"><Languages className="h-4 w-4" />{" "}{tr("Translate")}</button>}
          </div>)}
        <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-400">
          <span>{canChat ? tr("Enter to send · Shift+Enter for a new line") : tr("PNG, JPG, WebP or PDF · up to 10 MB")}</span>
          {turns.length > 0 && (<button onClick={() => { setTurns([]); setError(null); }} className="inline-flex items-center gap-1 hover:text-slate-600"><RotateCcw className="h-3 w-3" />{" "}{tr("New conversation")}</button>)}
        </div>
      </div>
    </div>
  );
}

/** Upload step: pick or drop a file, preview it, add an optional note and confirm the right to use it. */
function ImportCard({ pending, onCancel, onSubmit, onError }: {
  pending: boolean;
  onCancel: () => void;
  onSubmit: (upload: PreparedUpload, fileName: string, note: string) => void;
  onError: (message: string | null) => void;
}) {
  const tr = useTr();
  const inputRef = useRef<HTMLInputElement>(null);
  const [upload, setUpload] = useState<(PreparedUpload & { name: string }) | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [note, setNote] = useState("");
  const [rights, setRights] = useState(false);

  async function choose(file: File | undefined) {
    if (!file) return;
    onError(null);
    setPreparing(true);
    try {
      setUpload({ ...(await prepareUpload(file)), name: file.name });
    } catch (e) {
      setUpload(null);
      onError((e as Error).message);
    } finally {
      setPreparing(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
      <div className="mb-2 flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-900"><ImageUp className="h-3.5 w-3.5 text-brand-600" />{" "}{tr("Import a design")}</span>
        <button onClick={onCancel} className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label={tr("Close import")}><X className="h-3.5 w-3.5" /></button>
      </div>
      <input ref={inputRef} type="file" accept={ACCEPTED_TYPES.join(",")} className="hidden" aria-label={tr("Certificate file")} data-testid="ai-import-file"
        onChange={(e) => void choose(e.target.files?.[0])} />
      <button type="button" disabled={pending || preparing} onClick={() => inputRef.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); void choose(e.dataTransfer.files?.[0]); }}
        className={cn("flex w-full flex-col items-center justify-center gap-1 overflow-hidden rounded-lg border border-dashed p-2 text-center transition",
          dragging ? "border-brand-500 bg-brand-50" : "border-slate-300 hover:border-brand-400 hover:bg-slate-50", upload ? "min-h-0" : "min-h-[110px]")}>
        {preparing ? (<span className="flex items-center gap-2 text-xs text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />{" "}{tr("Preparing file…")}</span>) : upload ? (<img src={upload.dataUrl} alt={tr("Uploaded certificate")} className="max-h-40 w-auto rounded object-contain" />) : (<>
            <FileUp className="h-5 w-5 text-slate-400" />
            <span className="text-xs font-medium text-slate-700">{tr("Drop a file or click to upload")}</span>
            <span className="text-[11px] text-slate-400">{tr("PNG, JPG, WebP or PDF · up to 10 MB")}</span>
          </>)}
      </button>
      {upload && (<p className="mt-1.5 truncate text-[11px] text-slate-500" title={upload.name}>
          {upload.name}{upload.pages > 1 ? tr(" · page 1 of {0} used", upload.pages) : ""} · <button className="text-brand-700 hover:underline" onClick={() => inputRef.current?.click()} disabled={pending}>{tr("Change")}</button>
        </p>)}
      <label className="mt-2 block">
        <span className="text-[11px] font-medium text-slate-600">{tr("Notes for the assistant (optional)")}</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} disabled={pending} className="input mt-1 text-xs" placeholder={tr("e.g. keep the gold border, the name is in script")} />
      </label>
      <label className="mt-2 flex items-start gap-2 text-[11px] leading-snug text-slate-600">
        <input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} disabled={pending} className="mt-0.5" />
        {tr("I own this design or have permission to reuse it.")}
      </label>
      <div className="mt-3 flex justify-end gap-2">
        <button onClick={onCancel} className="btn-secondary btn-sm" disabled={pending}>{tr("Cancel")}</button>
        <button onClick={() => upload && onSubmit(upload, upload.name, note.trim())} disabled={!upload || !rights || pending || preparing} className="btn-primary btn-sm">
          {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}{" "}{tr("Rebuild design")}
        </button>
      </div>
    </div>
  );
}
