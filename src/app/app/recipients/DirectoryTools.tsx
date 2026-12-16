"use client";

import { useTr } from "#tr";
import Link from "next/link";
import { confirmDialog } from "@/components/ui/dialogs";
import { useActionState, useState } from "react";
import { FormMessage, type ActionState } from "@/components/ui/client";
import { bulkEditRecipientsAction, deleteRecipientsAction, mergeRecipientsAction } from "./actions";

export interface DirectoryRow {
  id: string;
  name: string;
  email: string | null;
  externalId: string | null;
  detail: string;
  total: number;
  active: number;
  last: string;
}

export function DirectoryTools({ rows }: { rows: DirectoryRow[] }) {
  const tr = useTr();
  const [selected, setSelected] = useState<string[]>([]);
  const [mode, setMode] = useState<"edit" | "merge" | null>(null);
  const [deleteState, deleteAction] = useActionState<ActionState, FormData>(deleteRecipientsAction, null);
  const [editState, editAction] = useActionState<ActionState, FormData>(bulkEditRecipientsAction, null);
  const [mergeState, mergeAction] = useActionState<ActionState, FormData>(mergeRecipientsAction, null);
  const allChecked = rows.length > 0 && rows.every((row) => selected.includes(row.id));
  const toggle = (id: string) => setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  const primary = selected[0];
  const primaryName = rows.find((row) => row.id === primary)?.name;

  return (
    <div>
      <div className="toolbar flex-wrap">
        <span className="text-xs text-slate-500 tabular-nums">{tr("{0} selected", selected.length)}</span>
        <button type="button" className="btn-secondary btn-sm" disabled={selected.length === 0} onClick={() => setMode(mode === "edit" ? null : "edit")}>{tr("Edit department / program")}</button>
        <button type="button" className="btn-secondary btn-sm" disabled={selected.length < 2} onClick={() => setMode(mode === "merge" ? null : "merge")}>{tr("Merge duplicates")}</button>
        <form action={deleteAction}>
          {selected.map((id) => <input key={id} type="hidden" name="recipientId" value={id} />)}
          <button type="button" className="btn-ghost btn-sm text-red-700" disabled={selected.length === 0}
            onClick={async (event) => {
              const form = event.currentTarget.form;
              if (await confirmDialog({ title: tr("Remove {0} {1} from the directory?", selected.length, selected.length === 1 ? tr("person") : tr("people")), message: tr("Certificates already issued stay on record."), confirmLabel: tr("Remove"), danger: true })) form?.requestSubmit();
            }}>{tr("Delete")}</button>
        </form>
        <FormMessage state={deleteState} />
      </div>
      {mode === "edit" && (
        <form action={editAction} className="grid gap-3 border-b border-line bg-slate-50 px-4 py-4 sm:grid-cols-[1fr_1fr_auto]">
          {selected.map((id) => <input key={id} type="hidden" name="recipientId" value={id} />)}
          <input name="department" className="input" placeholder={tr("Department")} />
          <input name="program" className="input" placeholder={tr("Program")} />
          <button className="btn-primary">{tr("Apply to {0}", selected.length)}</button>
          <div className="sm:col-span-3"><FormMessage state={editState} /></div>
        </form>
      )}
      {mode === "merge" && primary && (
        <form action={mergeAction} className="space-y-3 border-b border-line bg-slate-50 px-4 py-4">
          <input type="hidden" name="primaryId" value={primary} />
          {selected.slice(1).map((id) => <input key={id} type="hidden" name="duplicateId" value={id} />)}
          <p className="text-sm text-slate-700">{tr("Keep {0} and fold {1} other {2} into them. Certificates and group membership move to the person you keep.", <span className="font-semibold">{primaryName}</span>, selected.length - 1, selected.length - 1 === 1 ? tr("record") : tr("records"))}</p>
          <button className="btn-primary">{tr("Merge into {0}", primaryName)}</button>
          <FormMessage state={mergeState} />
        </form>
      )}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th className="w-10">
                <input type="checkbox" checked={allChecked} onChange={() => setSelected(allChecked ? [] : rows.map((row) => row.id))} aria-label={tr("Select everyone on this page")} />
              </th>
              <th>{tr("Name")}</th><th>{tr("Email")}</th><th>{tr("External ID")}</th><th>{tr("Department / program")}</th><th className="text-right">{tr("Certificates")}</th><th>{tr("Last issued")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td><input type="checkbox" checked={selected.includes(row.id)} onChange={() => toggle(row.id)} aria-label={tr("Select {0}", row.name)} /></td>
                <td><Link href={`/app/recipients/${row.id}`} className="font-medium text-slate-900 hover:text-brand-700">{row.name}</Link></td>
                <td className="text-xs">{row.email ?? "—"}</td>
                <td className="mono text-xs">{row.externalId ?? "—"}</td>
                <td className="text-xs">{row.detail || "—"}</td>
                <td className="text-right"><span className="font-medium">{row.total}</span> <span className="text-xs text-slate-400">{tr("({0} active)", row.active)}</span></td>
                <td className="text-xs">{row.last || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
