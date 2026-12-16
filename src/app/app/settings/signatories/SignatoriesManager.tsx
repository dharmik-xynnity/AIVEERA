"use client";

import { useTr } from "#tr";
import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { PenLine, Plus, Trash2, UserRound } from "lucide-react";
import { FormMessage, Modal, SubmitButton, type ActionState } from "@/components/ui/client";
import { confirmDialog } from "@/components/ui/dialogs";
import { SignaturePad } from "@/components/certificate/SignaturePad";
import { deleteSignatoryAction, saveSignatoryAction } from "./actions";

interface Row {
  id: string;
  name: string;
  designation: string;
  email: string | null;
  userId: string | null;
  signatureImage: string | null;
  active: boolean;
  templates: string[];
  waiting: number;
}

/** List of signatories with add, edit and remove (AV-77). */
export function SignatoriesManager({ signatories, members }: { signatories: Row[]; members: { id: string; name: string; email: string }[] }) {
  const tr = useTr();
  const router = useRouter();
  const [editing, setEditing] = useState<Row | "new" | null>(null);
  const [message, setMessage] = useState<ActionState>(null);
  const [pending, start] = useTransition();
  const member = (id: string | null) => members.find((m) => m.id === id);

  const remove = async (row: Row) => {
    if (!(await confirmDialog({ title: tr("Remove {0}?", row.name), message: tr("They can no longer be chosen in templates."), confirmLabel: tr("Remove"), danger: true }))) return;
    start(async () => {
      setMessage(await deleteSignatoryAction(row.id));
      router.refresh();
    });
  };

  return (
    <div className="card overflow-hidden">
      <div className="card-header flex items-center justify-between gap-3">
        <div>
          <h2 className="card-title">{tr("Signatories")}</h2>
          <p className="text-sm text-slate-500">{tr("Team members sign in the app. Others get an email with a signing link.")}</p>
        </div>
        <button type="button" className="btn-primary btn-sm" onClick={() => setEditing("new")}><Plus className="h-4 w-4" />{" "}{tr("Add signatory")}</button>
      </div>
      {message && <div className="px-5 pt-4"><FormMessage state={message} /></div>}
      <table className="table">
        <thead><tr><th>{tr("Signatory")}</th><th>{tr("Signs as")}</th><th>{tr("Saved signature")}</th><th>{tr("Used in")}</th><th /></tr></thead>
        <tbody>
          {signatories.map((s) => (
            <tr key={s.id} className={s.active ? undefined : "opacity-60"}>
              <td>
                <p className="font-medium text-slate-900">{s.name}{!s.active && <span className="ml-2 text-xs text-slate-500">({tr("inactive")})</span>}</p>
                <p className="text-sm text-slate-600">{s.designation}</p>
              </td>
              <td className="text-sm">
                {s.userId ? (
                  <span className="inline-flex items-center gap-1"><UserRound className="h-3.5 w-3.5 text-slate-400" />{member(s.userId)?.name ?? tr("Former member")}</span>
                ) : (
                  <span className="text-slate-600">{tr("Email link: {0}", s.email ?? "—")}</span>
                )}
              </td>
              <td>{s.signatureImage ? <img src={s.signatureImage} alt="" className="h-10 max-w-[140px] object-contain" /> : <span className="text-xs text-slate-400">{tr("None yet")}</span>}</td>
              <td className="text-xs text-slate-600">
                {s.templates.length ? s.templates.join(", ") : "—"}
                {s.waiting > 0 && <p className="text-amber-700">{tr("{0} certificate(s) waiting", s.waiting)}</p>}
              </td>
              <td className="text-right whitespace-nowrap">
                <button type="button" className="btn-secondary btn-sm" onClick={() => setEditing(s)}><PenLine className="h-4 w-4" />{" "}{tr("Edit")}</button>{" "}
                <button type="button" className="btn-ghost btn-sm text-red-600" disabled={pending} onClick={() => remove(s)} aria-label={tr("Remove")}><Trash2 className="h-4 w-4" /></button>
              </td>
            </tr>
          ))}
          {!signatories.length && (
            <tr><td colSpan={5} className="py-10 text-center text-sm text-slate-500">{tr("No signatories yet. Add the people who sign your certificates, such as a director or head of department.")}</td></tr>
          )}
        </tbody>
      </table>
      {editing && (
        <SignatoryForm
          row={editing === "new" ? null : editing}
          members={members}
          onClose={() => setEditing(null)}
          onSaved={(state) => { setMessage(state); setEditing(null); router.refresh(); }}
        />
      )}
    </div>
  );
}

function SignatoryForm({ row, members, onClose, onSaved }: {
  row: Row | null;
  members: { id: string; name: string; email: string }[];
  onClose: () => void;
  onSaved: (state: ActionState) => void;
}) {
  const tr = useTr();
  const [userId, setUserId] = useState(row?.userId ?? "");
  const [changed, setChanged] = useState(false);
  const [state, action] = useActionState<ActionState, FormData>(async (prev, form) => {
    const result = await saveSignatoryAction(prev, form);
    if (result?.ok) onSaved(result);
    return result;
  }, null);
  return (
    <Modal open onClose={onClose} wide title={row ? tr("Edit signatory") : tr("Add signatory")}>
      <form action={action} className="space-y-4">
        <input type="hidden" name="id" value={row?.id ?? ""} />
        <input type="hidden" name="keepImage" value={changed ? "0" : "1"} />
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="sg-name">{tr("Name")}</label>
            <input id="sg-name" name="name" className="input" required minLength={2} maxLength={120} defaultValue={row?.name} />
          </div>
          <div>
            <label className="label" htmlFor="sg-designation">{tr("Designation")}</label>
            <input id="sg-designation" name="designation" className="input" maxLength={120} placeholder={tr("e.g. Director")} defaultValue={row?.designation} />
          </div>
          <div>
            <label className="label" htmlFor="sg-user">{tr("Team member")}</label>
            <select id="sg-user" name="userId" className="input" value={userId} onChange={(e) => setUserId(e.target.value)}>
              <option value="">{tr("Not a team member (signs through an email link)")}</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.name} · {m.email}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="sg-email">{tr("Email")}</label>
            <input id="sg-email" name="email" type="email" className="input" maxLength={200} required={!userId} defaultValue={row?.email ?? ""}
              placeholder={userId ? tr("Uses the team member's email") : "director@example.com"} />
          </div>
        </div>
        <div>
          <p className="label">{tr("Saved signature (optional)")}</p>
          <p className="mb-2 text-xs text-slate-500">{tr("Offered to the signatory when they sign. They always confirm each signature themselves.")}</p>
          <SignaturePad initial={row?.signatureImage ?? null} onChange={() => setChanged(true)} />
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" name="active" defaultChecked={row?.active ?? true} />{tr("Active (can be chosen in templates and asked to sign)")}
        </label>
        <FormMessage state={state?.ok ? null : state} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>{tr("Cancel")}</button>
          <SubmitButton pendingText={tr("Saving…")}>{tr("Save")}</SubmitButton>
        </div>
      </form>
    </Modal>
  );
}
