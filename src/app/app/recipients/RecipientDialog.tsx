"use client";

import { useTr } from "#tr";
import { useActionState, useEffect, useState } from "react";
import { Pencil, UserPlus } from "lucide-react";
import { FormMessage, Modal, SubmitButton, type ActionState } from "@/components/ui/client";
import type { Recipient } from "@/lib/types";
import { saveRecipientAction } from "./actions";

function RecipientForm({ recipient, onClose }: { recipient?: Recipient; onClose: () => void }) {
  const tr = useTr();
  const [state, action] = useActionState<ActionState, FormData>(saveRecipientAction, null);
  useEffect(() => {
    if (state?.ok) {
      const t = setTimeout(onClose, 700);
      return () => clearTimeout(t);
    }
  }, [state, onClose]);
  return (
    <form action={action} className="grid gap-4 sm:grid-cols-2">
      {recipient && <input type="hidden" name="id" value={recipient.id} />}
      <div className="sm:col-span-2"><label className="label">{tr("Full name *")}</label><input name="name" className="input" defaultValue={recipient?.name} required placeholder={tr("e.g. John Smith")} /></div>
      <div><label className="label">{tr("Email")}</label><input name="email" type="email" className="input" defaultValue={recipient?.email ?? ""} placeholder="john.smith@example.com" /></div>
      <div><label className="label">{tr("Phone")}</label><input name="phone" type="tel" className="input" defaultValue={recipient?.phone ?? ""} placeholder="+1 (555) 010-2030" /></div>
      <div><label className="label">{tr("External ID")}</label><input name="externalId" className="input" defaultValue={recipient?.externalId ?? ""} placeholder={tr("e.g. STU-10421")} /></div>
      <div><label className="label">{tr("Department")}</label><input name="department" className="input" defaultValue={recipient?.department ?? ""} placeholder={tr("e.g. Engineering")} /></div>
      <div className="sm:col-span-2"><label className="label">{tr("Course / program")}</label><input name="program" className="input" defaultValue={recipient?.program ?? ""} placeholder={tr("e.g. Advanced Web Development")} /></div>
      <div className="sm:col-span-2"><FormMessage state={state} /></div>
      <div className="flex justify-end gap-2 sm:col-span-2">
        <button type="button" className="btn-secondary" onClick={onClose}>{tr("Cancel")}</button>
        <SubmitButton>{tr("Save recipient")}</SubmitButton>
      </div>
    </form>
  );
}

export function RecipientDialog({ recipient }: { recipient?: Recipient }) {
  const tr = useTr();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className={recipient ? "btn-secondary" : "btn-primary"} onClick={() => setOpen(true)}>
        {recipient ? <><Pencil className="h-4 w-4" />{" "}{tr("Edit")}</> : <><UserPlus className="h-4 w-4" />{" "}{tr("Add recipient")}</>}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={recipient ? tr("Edit recipient") : tr("Add recipient")}>
        {open && <RecipientForm recipient={recipient} onClose={() => setOpen(false)} />}
      </Modal>
    </>
  );
}