"use client";

import { useTr } from "#tr";
import { useActionState, useState } from "react";
import { Check, X } from "lucide-react";
import { FormMessage, Modal, SubmitButton, type ActionState } from "@/components/ui/client";
import { decideApprovalAction } from "./actions";

/**
 * Approve / reject buttons for one approval request (AV-75). Rejecting needs a comment; approving takes an optional one.
 * `ownRequest` hides Approve: nobody approves their own request.
 */
export function ApprovalDecision({ kind, id, label, ownRequest, resume = false }: {
  kind: "certificate" | "batch";
  id: string;
  label: string;
  ownRequest: boolean;
  /** an approved batch whose issuing stopped: offer to continue */
  resume?: boolean;
}) {
  const tr = useTr();
  const [open, setOpen] = useState<"approve" | "reject" | null>(null);
  const [state, action] = useActionState<ActionState, FormData>(async (prev, form) => {
    const result = await decideApprovalAction(prev, form);
    if (result?.ok) setOpen(null);
    return result;
  }, null);
  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="flex flex-wrap justify-end gap-2">
        {!resume && (
          <button type="button" className="btn-secondary btn-sm text-red-700" onClick={() => setOpen("reject")}>
            <X className="h-4 w-4" />{" "}{tr("Reject")}
          </button>
        )}
        <button
          type="button"
          className="btn-primary btn-sm"
          disabled={ownRequest}
          title={ownRequest ? tr("You asked for this approval, so someone else has to approve it.") : undefined}
          onClick={() => setOpen("approve")}
        >
          <Check className="h-4 w-4" />{" "}{resume ? tr("Continue issuing") : tr("Approve")}
        </button>
      </div>
      {!open && state?.ok && <FormMessage state={state} />}
      <Modal
        open={open !== null}
        onClose={() => setOpen(null)}
        title={open === "reject" ? tr("Reject this request?") : resume ? tr("Continue issuing?") : tr("Approve and issue?")}
        description={label}
      >
        <form action={action} className="space-y-4 text-sm text-slate-600">
          <input type="hidden" name="kind" value={kind} />
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="decision" value={open ?? ""} />
          <p>
            {open === "reject"
              ? tr("The certificates go back to draft with your comment, so the requester can change them and ask again.")
              : tr("The certificates are sealed, issued and, if requested, emailed to recipients. Webhooks are sent.")}
          </p>
          {!resume && (
            <div>
              <label className="label" htmlFor={`comment-${id}`}>{open === "reject" ? tr("Reason (required)") : tr("Comment (optional)")}</label>
              <textarea id={`comment-${id}`} name="comment" rows={3} maxLength={1000} required={open === "reject"} minLength={open === "reject" ? 3 : undefined} className="input" />
            </div>
          )}
          <FormMessage state={state?.ok ? null : state} />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setOpen(null)}>{tr("Cancel")}</button>
            {open === "reject" ? (
              <SubmitButton className="btn-danger" pendingText={tr("Rejecting…")}><X className="h-4 w-4" /> {tr("Reject")}</SubmitButton>
            ) : (
              <SubmitButton pendingText={tr("Approving…")}><Check className="h-4 w-4" /> {resume ? tr("Continue issuing") : tr("Approve")}</SubmitButton>
            )}
          </div>
        </form>
      </Modal>
    </div>
  );
}
