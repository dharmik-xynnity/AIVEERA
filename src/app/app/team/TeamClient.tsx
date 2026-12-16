"use client";

import { useTr } from "#tr";
import { useActionState, useEffect, useState, useTransition } from "react";
import { confirmDialog } from "@/components/ui/dialogs";
import { PauseCircle, PlayCircle, Settings2, UserMinus, UserPlus } from "lucide-react";
import { FormMessage, Modal, SubmitButton, type ActionState } from "@/components/ui/client";
import { STAFF_PERMISSIONS } from "@/lib/types";
import { inviteStaffAction, setStaffStatusAction, updateStaffAction } from "./actions";

function PermissionGrid({ selected }: { selected: string[] }) {
  const tr = useTr();
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {STAFF_PERMISSIONS.map((p) => (
        <label key={p.key} className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm">
          <input type="checkbox" name="permissions" value={p.key} defaultChecked={selected.includes(p.key)} className="rounded border-slate-300" />
          {tr(p.label)}
        </label>
      ))}
    </div>
  );
}

function InviteForm({ onClose }: { onClose: () => void }) {
  const tr = useTr();
  const [role, setRole] = useState("staff");
  const [state, action] = useActionState<ActionState, FormData>(inviteStaffAction, null);
  useEffect(() => {
    if (state?.ok) {
      const t = setTimeout(onClose, 900);
      return () => clearTimeout(t);
    }
  }, [state, onClose]);
  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div><label className="label">{tr("Name")}</label><input name="name" className="input" required placeholder={tr("e.g. Jordan Lee")} /></div>
        <div><label className="label">{tr("Email")}</label><input name="email" type="email" className="input" required placeholder="jordan.lee@yourorg.com" /></div>
      </div>
      <div>
        <label className="label">{tr("Role")}</label>
        <select name="role" className="input" value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="staff">{tr("Staff — permissions below")}</option>
          <option value="org_admin">{tr("Organization admin — full access")}</option>
        </select>
      </div>
      {role === "staff" && <div><p className="label">{tr("Permissions")}</p><PermissionGrid selected={["certificates.view", "certificates.create", "certificates.edit_draft", "certificates.download"]} /></div>}
      <FormMessage state={state} />
      <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={onClose}>{tr("Cancel")}</button><SubmitButton>{tr("Send invitation")}</SubmitButton></div>
    </form>
  );
}

export function InviteButton() {
  const tr = useTr();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn-primary" onClick={() => setOpen(true)}><UserPlus className="h-4 w-4" />{" "}{tr("Invite member")}</button>
      <Modal open={open} onClose={() => setOpen(false)} title={tr("Invite a team member")} description={tr("They'll receive an email to set their password.")} wide>
        {open && <InviteForm onClose={() => setOpen(false)} />}
      </Modal>
    </>
  );
}

function PermissionsForm({ member }: { member: { id: string; permissions: string[] } }) {
  const tr = useTr();
  const [state, action] = useActionState<ActionState, FormData>(updateStaffAction, null);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="id" value={member.id} />
      <PermissionGrid selected={member.permissions} />
      <FormMessage state={state} />
      <div className="flex justify-end"><SubmitButton>{tr("Save permissions")}</SubmitButton></div>
    </form>
  );
}

export function MemberActions({ member, isSelf }: { member: { id: string; name: string; role: string; status: string; permissions: string[] }; isSelf: boolean }) {
  const tr = useTr();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  if (isSelf) return <span className="block text-right text-xs text-slate-400">{tr("You")}</span>;
  return (
    <div className="flex justify-end gap-0.5">
      {member.role === "staff" && (
        <button className="btn-icon h-7 w-7" title={tr("Edit permissions")} aria-label={tr("Edit permissions")} onClick={() => setOpen(true)}><Settings2 className="h-4 w-4" /></button>
      )}
      {member.status === "active" && <button className="btn-icon h-7 w-7" title={tr("Suspend member")} aria-label={tr("Suspend member")} disabled={pending} onClick={() => start(() => setStaffStatusAction(member.id, "suspended"))}><PauseCircle className="h-4 w-4" /></button>}
      {member.status === "suspended" && <button className="btn-icon h-7 w-7" title={tr("Reactivate member")} aria-label={tr("Reactivate member")} disabled={pending} onClick={() => start(() => setStaffStatusAction(member.id, "active"))}><PlayCircle className="h-4 w-4" /></button>}
      <button className="btn-icon h-7 w-7 hover:bg-red-50 hover:text-red-600" title={tr("Remove from organization")} aria-label={tr("Remove from organization")} disabled={pending} onClick={async () => { if (await confirmDialog({ title: tr("Remove {0} from the organization?", member.name), confirmLabel: tr("Remove member"), danger: true })) start(() => setStaffStatusAction(member.id, "removed")); }}><UserMinus className="h-4 w-4" /></button>
      <Modal open={open} onClose={() => setOpen(false)} title={tr("Permissions — {0}", member.name)} wide>
        {open && <PermissionsForm member={member} />}
      </Modal>
    </div>
  );
}