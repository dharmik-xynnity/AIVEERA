"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RotateCcw, Trash2 } from "lucide-react";
import { FormMessage, Modal, type ActionState } from "@/components/ui/client";
import { confirmDialog } from "@/components/ui/dialogs";
import { useTr } from "@/lib/i18n/tr.client";
import { eraseDeletedOrganizationAction, restoreDeletedItemAction } from "./actions";

export function RestoreItemButton({ table, id, title }: { table: string; id: string; title: string }) {
  const tr = useTr();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [state, setState] = useState<ActionState>(null);

  return (
    <div className="inline-flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={pending}
        className="btn-secondary btn-sm"
        onClick={async () => {
          if (!(await confirmDialog({
            title: tr('Restore "{0}"?', title),
            message: tr("This clears deleted_at and restores any dependent records deleted with it."),
            confirmLabel: tr("Restore"),
          }))) return;
          start(async () => {
            const res = await restoreDeletedItemAction(table, id);
            setState(res);
            if (res?.ok) router.refresh();
          });
        }}
      >
        <RotateCcw className="h-3.5 w-3.5" /> {tr("Restore")}
      </button>
      {state?.error && <span className="max-w-xs text-right text-xs text-red-600">{state.error}</span>}
    </div>
  );
}

export function EraseOrgButton({ orgId, orgName }: { orgId: string; orgName: string }) {
  const tr = useTr();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [state, setState] = useState<ActionState>(null);
  const [pending, start] = useTransition();

  return (
    <>
      <button
        type="button"
        className="btn-secondary btn-sm text-red-600 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
        onClick={() => { setTyped(""); setState(null); setOpen(true); }}
      >
        <Trash2 className="h-3.5 w-3.5" /> {tr("Remove organization")}
      </button>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={tr("Remove organization")}
        description={tr('Hides "{0}" and its records for good (cannot be restored) and anonymizes its logs.', orgName)}
      >
        <div className="space-y-4">
          <div>
            <label className="label">{tr('Type "{0}" to confirm', orgName)}</label>
            <input
              className="input"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={orgName}
            />
          </div>
          <FormMessage state={state} />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>{tr("Cancel")}</button>
            <button
              type="button"
              disabled={pending || typed.trim() !== orgName.trim()}
              className="btn-primary bg-red-600 hover:bg-red-700"
              onClick={() => {
                start(async () => {
                  const res = await eraseDeletedOrganizationAction(orgId, typed);
                  setState(res);
                  if (res?.ok) {
                    setOpen(false);
                    router.refresh();
                  }
                });
              }}
            >
              {pending ? tr("Removing…") : tr("Remove organization")}
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
