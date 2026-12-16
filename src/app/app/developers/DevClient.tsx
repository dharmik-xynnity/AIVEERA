"use client";

import { useTr } from "#tr";
import { useActionState, useState, useTransition } from "react";
import { confirmDialog } from "@/components/ui/dialogs";
import { KeyRound, Plus, Webhook } from "lucide-react";
import { CopyButton, FormMessage, Modal, SubmitButton, type ActionState } from "@/components/ui/client";
import { WEBHOOK_EVENTS } from "@/lib/types";
import { createApiKeyAction, createWebhookAction, deleteWebhookAction, revokeApiKeyAction, toggleWebhookAction } from "./actions";

function CreateKeyForm({ onClose }: { onClose: () => void }) {
  const tr = useTr();
  const [state, action] = useActionState<ActionState, FormData>(createApiKeyAction, null);
  const key = state?.data?.key as string | undefined;
  return key ? (
    <div className="space-y-4">
      <FormMessage state={state} />
      <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
        <code className="mono flex-1 text-xs break-all">{key}</code>
        <CopyButton value={key} />
      </div>
      <p className="text-xs text-slate-500">{tr("Store it in a secret manager. AIVEERA only keeps a SHA-256 hash of the key.")}</p>
      <div className="flex justify-end"><button className="btn-primary" onClick={onClose}>{tr("Done")}</button></div>
    </div>
  ) : (
    <form action={action} className="space-y-4">
      <div><label className="label">{tr("Key name")}</label><input name="name" className="input" placeholder={tr("e.g. HRIS integration")} required /></div>
      <div>
        <p className="label">{tr("Scopes")}</p>
        {[["verify:read", "Verify certificates"], ["certificates:read", "Read your certificates"], ["certificates:write", "Issue & revoke certificates"]].map(([v, l]) => (
          <label key={v} className="mb-2 flex items-center gap-2 text-sm"><input type="checkbox" name="scopes" value={v} defaultChecked={v === "verify:read"} className="rounded border-slate-300" /> <span className="mono text-xs">{v}</span> — {tr(l)}</label>
        ))}
      </div>
      <FormMessage state={state} />
      <div className="flex justify-end"><SubmitButton>{tr("Create key")}</SubmitButton></div>
    </form>
  );
}

export function CreateKeyButton({ disabled }: { disabled?: boolean }) {
  const tr = useTr();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn-primary" disabled={disabled} onClick={() => setOpen(true)}><KeyRound className="h-4 w-4" />{" "}{tr("Create API key")}</button>
      <Modal open={open} onClose={() => setOpen(false)} title={tr("Create API key")}>
        {open && <CreateKeyForm onClose={() => setOpen(false)} />}
      </Modal>
    </>
  );
}

export function RevokeKeyButton({ id }: { id: string }) {
  const tr = useTr();
  const [pending, start] = useTransition();
  return <button className="btn-ghost btn-sm text-red-600" disabled={pending} onClick={async () => { if (await confirmDialog({ title: tr("Revoke this API key?"), message: tr("Integrations using it stop working immediately."), confirmLabel: tr("Revoke key"), danger: true })) start(() => revokeApiKeyAction(id)); }}>{tr("Revoke")}</button>;
}

function CreateWebhookForm({ onClose }: { onClose: () => void }) {
  const tr = useTr();
  const [state, action] = useActionState<ActionState, FormData>(createWebhookAction, null);
  const secret = state?.data?.secret as string | undefined;
  return secret ? (
    <div className="space-y-4">
      <FormMessage state={state} />
      <p className="text-sm text-slate-600">{tr("Signing secret — use it to verify the {0} header:", <code className="mono">x-aiveera-signature</code>)}</p>
      <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3"><code className="mono flex-1 text-xs break-all">{secret}</code><CopyButton value={secret} /></div>
      <div className="flex justify-end"><button className="btn-primary" onClick={onClose}>{tr("Done")}</button></div>
    </div>
  ) : (
    <form action={action} className="space-y-4">
      <div><label className="label">{tr("Endpoint URL")}</label><input name="url" className="input" placeholder="https://example.com/webhooks/aiveera" required /></div>
      <div>
        <p className="label">{tr("Events")}</p>
        {WEBHOOK_EVENTS.map((e) => (
          <label key={e} className="mb-2 flex items-center gap-2 text-sm"><input type="checkbox" name="events" value={e} defaultChecked={e !== "certificate.verified"} className="rounded border-slate-300" /> <span className="mono text-xs">{e}</span></label>
        ))}
      </div>
      <FormMessage state={state} />
      <div className="flex justify-end"><SubmitButton><Webhook className="h-4 w-4" />{" "}{tr("Add endpoint")}</SubmitButton></div>
    </form>
  );
}

export function CreateWebhookButton({ disabled }: { disabled?: boolean }) {
  const tr = useTr();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn-secondary" disabled={disabled} onClick={() => setOpen(true)}><Plus className="h-4 w-4" />{" "}{tr("Add endpoint")}</button>
      <Modal open={open} onClose={() => setOpen(false)} title={tr("Add webhook endpoint")}>
        {open && <CreateWebhookForm onClose={() => setOpen(false)} />}
      </Modal>
    </>
  );
}

export function WebhookControls({ id, active }: { id: string; active: boolean }) {
  const tr = useTr();
  const [pending, start] = useTransition();
  return (
    <div className="flex justify-end gap-1">
      <button className="btn-ghost btn-sm" disabled={pending} onClick={() => start(() => toggleWebhookAction(id))}>{active ? tr("Disable") : tr("Enable")}</button>
      <button className="btn-ghost btn-sm text-red-600" disabled={pending} onClick={async () => { if (await confirmDialog({ title: tr("Delete this webhook endpoint?"), confirmLabel: tr("Delete webhook"), danger: true })) start(() => deleteWebhookAction(id)); }}>{tr("Delete")}</button>
    </div>
  );
}
