"use client";

import { useTr } from "#tr";
import { useActionState, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { FormMessage, SubmitButton } from "@/components/ui/client";
import { deleteOrganizationAction } from "../../actions";

/** Danger zone: delete (soft-delete) an organization (type its name to confirm). */
export function DeleteOrganization({ orgId, name, counts }: { orgId: string; name: string; counts: { certificates: number; recipients: number; users: number } }) {
  const tr = useTr();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [state, action] = useActionState(deleteOrganizationAction.bind(null, orgId), null);
  return (
    <div className="card mt-6 border-red-200">
      <div className="card-header">
        <div>
          <h2 className="card-title flex items-center gap-2 text-red-700"><TriangleAlert className="h-4 w-4" />{" "}{tr("Delete organization")}</h2>
          <p className="text-xs text-slate-500">{tr("Removes the organization, its users (unless they belong to another organization), templates, recipients, certificates, API keys and webhooks from the platform. Certificate numbers are retired so they are never reused. Everything is kept in the database marked as deleted, with its verification and audit history; only a database administrator can restore it. Export the data first if needed.")}</p>
        </div>
        {!open && <button type="button" className="btn-danger btn-sm shrink-0" onClick={() => setOpen(true)}>{tr("Delete…")}</button>}
      </div>
      {open && (
        <form action={action} className="card-body space-y-3">
          <p className="text-sm text-slate-700">{tr("This deletes {0} certificate{1} (they will show as not found when verified), {2} recipient{3} and up to {4} user account{5}.", <b>{counts.certificates}</b>, counts.certificates === 1 ? "" : "s", <b>{counts.recipients}</b>, counts.recipients === 1 ? "" : "s", <b>{counts.users}</b>, counts.users === 1 ? "" : "s")}</p>
          <label className="block">
            <span className="label">{tr("Type {0} to confirm", <b>{name}</b>)}</span>
            <input name="confirm" value={typed} onChange={(e) => setTyped(e.target.value)} className="input" autoComplete="off" />
          </label>
          <FormMessage state={state} />
          <div className="flex gap-2">
            <button type="button" className="btn-secondary" onClick={() => { setOpen(false); setTyped(""); }}>{tr("Cancel")}</button>
            <SubmitButton className="btn-danger" pendingText={tr("Deleting…")} disabled={typed.trim() !== name}>{tr("Delete organization")}</SubmitButton>
          </div>
        </form>
      )}
    </div>
  );
}
