"use client";

import { useTr } from "#tr";
import Link from "next/link";
import { confirmDialog } from "@/components/ui/dialogs";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { Archive, ArchiveRestore, Copy, EyeOff, MoreHorizontal, Pencil, Rocket, Settings2, Trash2 } from "lucide-react";
import { FormMessage, Modal, SubmitButton, type ActionState } from "@/components/ui/client";
import { cn } from "@/lib/utils";
import { suggestTemplateDetailsAction } from "@/lib/ai/actions";
import { AiButton, AiError } from "@/components/ai/AiKit";
import { deletePlatformTemplateAction, duplicatePlatformTemplateAction, setPlatformTemplateStatusAction, updatePlatformTemplateSettingsAction } from "./actions";

export interface LibraryCardInfo {
  id: string;
  name: string;
  description: string;
  category: string;
  type: string;
  minPlan: string;
  featured: boolean;
  status: "draft" | "published" | "archived";
}

export function LibraryCardActions({ t, categories, types, plans, aiTagging = false }: {
  t: LibraryCardInfo;
  categories: string[];
  types: { slug: string; name: string }[];
  plans: { id: string; name: string }[];
  aiTagging?: boolean;
}) {
  const tr = useTr();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState(false);
  const [msg, setMsg] = useState<ActionState>(null);
  const [pending, start] = useTransition();
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!menu.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const run = (fn: () => Promise<ActionState>, after?: (s: ActionState) => void) => {
    setOpen(false);
    start(async () => {
      const r = await fn();
      setMsg(r);
      after?.(r);
      router.refresh();
      setTimeout(() => setMsg(null), 3500);
    });
  };

  const item = "flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] text-slate-700 hover:bg-slate-100";

  return (
    <div className="relative flex items-center gap-1.5" ref={menu}>
      {t.status === "draft" && (
        <button className="btn-primary btn-sm" disabled={pending} onClick={() => run(() => setPlatformTemplateStatusAction(t.id, "published"))}><Rocket className="h-3.5 w-3.5" />{" "}{tr("Publish")}</button>
      )}
      <Link href={`/admin/templates/${t.id}`} className="btn-secondary btn-sm"><Pencil className="h-3.5 w-3.5" />{" "}{tr("Edit")}</Link>
      <button className="btn-icon" aria-label={tr("More actions for {0}", t.name)} onClick={() => setOpen((o) => !o)} disabled={pending}><MoreHorizontal className="h-4 w-4" /></button>
      {open && (
        <div className="absolute top-full right-0 z-30 mt-1 w-52 rounded-lg border border-slate-200 bg-white p-1 shadow-xl">
          <button className={item} onClick={() => { setOpen(false); setSettings(true); }}><Settings2 className="h-4 w-4 text-slate-400" />{" "}{tr("Settings & access")}</button>
          <button className={item} onClick={() => run(() => duplicatePlatformTemplateAction(t.id))}><Copy className="h-4 w-4 text-slate-400" />{" "}{tr("Duplicate")}</button>
          {t.status === "published" && <button className={item} onClick={() => run(() => setPlatformTemplateStatusAction(t.id, "draft"))}><EyeOff className="h-4 w-4 text-slate-400" />{" "}{tr("Unpublish (draft)")}</button>}
          {t.status !== "archived" ? (
            <button className={item} onClick={() => run(() => setPlatformTemplateStatusAction(t.id, "archived"))}><Archive className="h-4 w-4 text-slate-400" />{" "}{tr("Archive")}</button>
          ) : (
            <>
              <button className={item} onClick={() => run(() => setPlatformTemplateStatusAction(t.id, "draft"))}><ArchiveRestore className="h-4 w-4 text-slate-400" />{" "}{tr("Restore as draft")}</button>
              <button className={cn(item, "text-red-600 hover:bg-red-50")} onClick={async () => {
                if (!(await confirmDialog({ title: tr("Delete “{0}” from the library?", t.name), message: tr("Organizations that already used it keep their own copies. This cannot be undone."), confirmLabel: tr("Delete permanently"), danger: true }))) return;
                run(() => deletePlatformTemplateAction(t.id));
              }}><Trash2 className="h-4 w-4" />{" "}{tr("Delete permanently")}</button>
            </>
          )}
        </div>
      )}
      {msg && (msg.error || msg.message) && (
        <div className={cn("absolute right-0 bottom-full z-30 mb-2 w-64 rounded-md px-3 py-2 text-xs shadow-lg", msg.error ? "bg-red-600 text-white" : "bg-slate-900 text-white")}>{tr.message(msg.error) ?? tr.message(msg.message)}</div>
      )}
      {settings && <SettingsModal open={settings} onClose={() => setSettings(false)} t={t} categories={categories} types={types} plans={plans} aiTagging={aiTagging} />}
    </div>
  );
}

function SettingsModal({ open, onClose, t, categories, types, plans, aiTagging }: {
  open: boolean;
  onClose: () => void;
  t: LibraryCardInfo;
  categories: string[];
  types: { slug: string; name: string }[];
  plans: { id: string; name: string }[];
  aiTagging: boolean;
}) {
  const tr = useTr();
  const router = useRouter();
  const [state, action] = useActionState(updatePlatformTemplateSettingsAction.bind(null, t.id), null);
  const formRef = useRef<HTMLFormElement>(null);
  const [aiPending, startAi] = useTransition();
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiFilled, setAiFilled] = useState(false);
  // fills the (uncontrolled) fields with the suggestion; nothing is saved until "Save settings"
  const suggest = () => startAi(async () => {
    setAiError(null);
    const r = await suggestTemplateDetailsAction(t.id);
    if (!r.ok) return setAiError(r.error);
    const form = formRef.current;
    if (!form) return;
    const set = (name: string, value: string) => {
      const el = form.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null;
      if (el) el.value = value;
    };
    set("name", r.data.name);
    set("description", r.data.description);
    set("category", r.data.category);
    set("type", r.data.type);
    setAiFilled(true);
  });
  useEffect(() => {
    if (state?.ok) {
      router.refresh();
      const id = setTimeout(onClose, 900);
      return () => clearTimeout(id);
    }
  }, [state, router, onClose]);
  return (
    <Modal open={open} onClose={onClose} title={tr("Library template settings")} description={tr("Controls how this design appears in every organization's template gallery.")} wide>
      <form ref={formRef} key={`${t.name}|${t.category}|${t.type}|${t.minPlan}|${t.featured}|${t.description}`} action={action} className="space-y-4">
        {aiTagging && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-violet-100 bg-violet-50/50 px-3 py-2">
            <span className="text-xs text-slate-600">{aiFilled ? tr("Suggestion filled in below — review it, then save.") : tr("Let AI suggest the name, description, category and type from the design.")}</span>
            <AiButton onClick={suggest} pending={aiPending}>{tr("Suggest details")}</AiButton>
          </div>
        )}
        <AiError message={aiError} onClose={() => setAiError(null)} />
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="sm:col-span-2"><span className="label">{tr("Name")}</span><input name="name" defaultValue={t.name} required minLength={2} maxLength={120} className="input" placeholder={tr("e.g. Imperial Navy")} /></label>
          <label className="sm:col-span-2"><span className="label">{tr("Description")}</span><textarea name="description" defaultValue={t.description} maxLength={300} rows={2} className="input" placeholder={tr("Short note shown to organizations, e.g. Formal navy and gold design for awards")} /></label>
          <label>
            <span className="label">{tr("Gallery category")}</span>
            <input name="category" list={`cats-${t.id}`} defaultValue={t.category} required className="input" placeholder={tr("e.g. Awards")} />
            <datalist id={`cats-${t.id}`}>{categories.map((c) => <option key={c} value={c} />)}</datalist>
            <span className="hint">{tr("Pick one or type a new category.")}</span>
          </label>
          <label>
            <span className="label">{tr("Default certificate type")}</span>
            <select name="type" defaultValue={t.type} className="input">{types.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}</select>
          </label>
          <label>
            <span className="label">{tr("Available on")}</span>
            <select name="minPlan" defaultValue={t.minPlan} className="input">
              {plans.map((p, i) => <option key={p.id} value={p.id}>{i === 0 ? tr("All plans") : tr("{0} and above", p.name)}</option>)}
            </select>
            <span className="hint">{tr("Organizations below this plan see the design locked.")}</span>
          </label>
          <label className="flex items-center gap-2 self-center pt-5 text-[13px] text-slate-700">
            <input type="checkbox" name="featured" defaultChecked={t.featured} className="h-4 w-4 rounded border-slate-300 accent-[#1d55e0]" />
            {tr("Featured (shown first, with a badge)")}
          </label>
        </div>
        <FormMessage state={state} />
        <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
          <button type="button" className="btn-secondary" onClick={onClose}>{tr("Cancel")}</button>
          <SubmitButton pendingText={tr("Saving…")}>{tr("Save settings")}</SubmitButton>
        </div>
      </form>
    </Modal>
  );
}
