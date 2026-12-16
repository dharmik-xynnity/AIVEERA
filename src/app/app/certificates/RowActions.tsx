"use client";

import { useTr } from "#tr";
import Link from "next/link";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { Ban, Copy, Download, Ellipsis, Eye, History, Mail, Replace, Send } from "lucide-react";
import { FormMessage, Modal, SubmitButton, type ActionState } from "@/components/ui/client";
import { resendAction, revokeAction } from "./actions";

function RevokeForm({ onClose, certId }: { onClose: () => void; certId: string }) {
  const tr = useTr();
  const [state, action] = useActionState<ActionState, FormData>(revokeAction, null);
  // controlled fields: React resets uncontrolled form fields after every submit, which would wipe the reason
  // and silently re-tick "notify" when the server returns a validation error
  const [reason, setReason] = useState("");
  const [publicReason, setPublicReason] = useState(true);
  const [notify, setNotify] = useState(true);
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => {
    if (state?.ok) {
      const t = setTimeout(onClose, 900);
      return () => clearTimeout(t);
    }
  }, [state, onClose]);
  return (
    <form action={action} className="space-y-4 whitespace-normal">
      <input type="hidden" name="certId" value={certId} />
      <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
        {tr("Revocation is permanent. The certificate record is retained and public verification will immediately show it as {0}.", <b>revoked</b>)}
      </div>
      <div>
        <label className="label">{tr("Reason for revocation *")}</label>
        <textarea name="reason" rows={3} className="input" required minLength={5} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={tr("e.g. Issued in error — duplicate record")} />
      </div>
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" name="publicReason" checked={publicReason} onChange={(e) => setPublicReason(e.target.checked)} className="rounded border-slate-300" />{" "}{tr("Show the reason on the public verification page")}
      </label>
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" name="notify" checked={notify} onChange={(e) => setNotify(e.target.checked)} className="rounded border-slate-300" />{" "}{tr("Notify the recipient by email")}
      </label>
      <label className="flex items-center gap-2 text-sm font-medium text-slate-900">
        <input type="checkbox" name="confirm" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="rounded border-slate-300" />{" "}{tr("I understand this action cannot be undone")}
      </label>
      <FormMessage state={state} />
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={onClose}>{tr("Cancel")}</button>
        <SubmitButton className="btn-danger" pendingText={tr("Revoking…")} disabled={!confirmed || reason.trim().length < 5}><Ban className="h-4 w-4" />{" "}{tr("Revoke certificate")}</SubmitButton>
      </div>
    </form>
  );
}

export function RevokeDialog({ open, onClose, certId, certificateNumber, recipientName }: {
  open: boolean; onClose: () => void; certId: string; certificateNumber: string; recipientName: string;
}) {
  const tr = useTr();
  return (
    <Modal open={open} onClose={onClose} title={tr("Revoke certificate")} description={`${certificateNumber} · ${recipientName}`}>
      {open && <RevokeForm onClose={onClose} certId={certId} />}
    </Modal>
  );
}
export function RowActions({ cert, perms }: {
  cert: { id: string; certificateNumber: string; recipientName: string; status: string; verificationUrl: string; hasEmail: boolean };
  perms: { download: boolean; revoke: boolean };
}) {
  const tr = useTr();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; up: boolean }>({ top: 0, left: 0, up: false });
  const [revoke, setRevoke] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const hide = () => setOpen(false);
    document.addEventListener("mousedown", close);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      document.removeEventListener("mousedown", close);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, []);
  const issued = !["draft", "pending_approval", "pending_signatures"].includes(cert.status);
  const active = ["valid", "expired", "suspended"].includes(cert.status);
  const item = "flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-[13px] text-slate-700 hover:bg-slate-50 [&>svg]:h-4 [&>svg]:w-4 [&>svg]:text-slate-400";
  return (
    <div className="relative inline-block text-left" ref={ref}>
      <button className="btn-icon h-7 w-7" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); const up = window.innerHeight - r.bottom < 300; setPos({ top: up ? r.top - 4 : r.bottom + 4, left: Math.max(8, r.right - 224), up }); setOpen(!open); }} aria-label={tr("Actions")} aria-haspopup="menu" aria-expanded={open}>
        <Ellipsis className="h-4 w-4" />
      </button>
      {msg && <span className="absolute top-1 right-9 rounded bg-slate-900 px-2 py-1 text-xs whitespace-nowrap text-white">{tr.message(msg)}</span>}
      {open && (
        <div role="menu" className="fixed z-50 w-56 overflow-hidden rounded-lg border border-line bg-white py-1 shadow-xl" style={{ left: pos.left, top: pos.top, transform: pos.up ? "translateY(-100%)" : undefined }}>
          <Link href={`/app/certificates/${cert.id}`} className={item}><Eye className="h-4 w-4" />{" "}{tr("View details")}</Link>
          {issued && perms.download && (
            <a href={`/api/certificates/${cert.certificateNumber}/pdf?download=1`} className={item}><Download className="h-4 w-4" />{" "}{tr("Download PDF")}</a>
          )}
          {issued && (
            <button className={item} onClick={async () => {
              await navigator.clipboard.writeText(cert.verificationUrl);
              setOpen(false);
              setMsg(tr("Link copied"));
              setTimeout(() => setMsg(null), 1500);
            }}>
              <Copy className="h-4 w-4" />{" "}{tr("Copy verification link")}
            </button>
          )}
          {issued && cert.hasEmail && (
            <button className={item} disabled={pending} onClick={() => start(async () => {
              const r = await resendAction(cert.id);
              setOpen(false);
              setMsg(r?.error ?? "Email sent");
              setTimeout(() => setMsg(null), 2200);
            })}>
              <Send className="h-4 w-4" />{" "}{tr("Resend to recipient")}
            </button>
          )}
          <Link href={`/app/certificates/${cert.id}#history`} className={item}><History className="h-4 w-4" />{" "}{tr("Verification history")}</Link>
          {issued && perms.revoke && cert.status !== "replaced" && (
            <Link href={`/app/certificates/new?replace=${cert.id}`} className={item}><Replace className="h-4 w-4" />{" "}{tr("Replace / reissue")}</Link>
          )}
          {active && perms.revoke && (
            <button className={`${item} text-red-600 hover:bg-red-50`} onClick={() => { setOpen(false); setRevoke(true); }}>
              <Ban className="h-4 w-4" />{" "}{tr("Revoke")}
            </button>
          )}
          {!issued && <Link href={`/app/certificates/${cert.id}/edit`} className={item}><Mail className="h-4 w-4" />{" "}{tr("Edit draft")}</Link>}
        </div>
      )}
      {revoke && <RevokeDialog open={revoke} onClose={() => setRevoke(false)} certId={cert.id} certificateNumber={cert.certificateNumber} recipientName={cert.recipientName} />}
    </div>
  );
}
