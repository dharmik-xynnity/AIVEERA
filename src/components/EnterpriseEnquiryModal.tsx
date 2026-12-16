"use client";

import { useTr } from "#tr";
import { useActionState, useState } from "react";
import { FormMessage, Modal, SubmitButton, type ActionState } from "@/components/ui/client";
import { submitEnterpriseEnquiryAction } from "@/lib/actions/enquiry";

export interface EnquiryDefaults {
    name?: string;
    workEmail?: string;
    organizationName?: string;
}

/** The sales enquiry form: in the Enterprise modal, or inline on the contact page (no onClose). */
export function EnquiryForm({ defaults, onClose }: { defaults?: EnquiryDefaults; onClose?: () => void }) {
    const tr = useTr();
    const [state, action] = useActionState<ActionState, FormData>(submitEnterpriseEnquiryAction, null);

    if (state?.ok) {
        return (
            <div className="space-y-4">
                <FormMessage state={state} />
                {onClose && (
                    <div className="flex justify-end">
                        <button type="button" className="btn-primary" onClick={onClose}>{tr("Done")}</button>
                    </div>
                )}
            </div>
        );
    }

    return (
        <form action={action} className="grid gap-4 sm:grid-cols-2">
            <div>
                <label className="label">{tr("Name *")}</label>
                <input name="name" className="input" defaultValue={defaults?.name ?? ""} required placeholder={tr("Your name")} />
            </div>
            <div>
                <label className="label">{tr("Work email *")}</label>
                <input name="workEmail" type="email" className="input" defaultValue={defaults?.workEmail ?? ""} required placeholder="you@company.com" />
            </div>
            <div className="sm:col-span-2">
                <label className="label">{tr("Organization *")}</label>
                <input name="organizationName" className="input" defaultValue={defaults?.organizationName ?? ""} required placeholder={tr("Company or institute name")} />
            </div>
            <div>
                <label className="label">{tr("Expected certificates / month")}</label>
                <input name="expectedCertsPerMonth" type="number" min={0} defaultValue={1000} className="input" />
            </div>
            <div>
                <label className="label">{tr("Seats")}</label>
                <input name="seats" type="number" min={1} defaultValue={10} required className="input" />
            </div>
            <div className="sm:col-span-2">
                <label className="label">{tr("Message")}</label>
                <textarea name="message" rows={3} className="input" placeholder={tr("Tell us about your volume, timeline, or custom requirements...")} />
            </div>
            <div className="sm:col-span-2"><FormMessage state={state} /></div>
            <div className="flex justify-end gap-2 sm:col-span-2">
                {onClose && <button type="button" className="btn-secondary" onClick={onClose}>{tr("Cancel")}</button>}
                <SubmitButton>{tr("Send enquiry")}</SubmitButton>
            </div>
        </form>
    );
}

export function EnterpriseEnquiryButton({ label, className, defaults }: { label: string; className: string; defaults?: EnquiryDefaults }) {
    const tr = useTr();
    const [open, setOpen] = useState(false);
    return (
        <>
            <button type="button" className={className} onClick={() => setOpen(true)}>{label}</button>
            <Modal open={open} onClose={() => setOpen(false)} title={tr("Contact sales — Enterprise")} description={tr("Tell us about your needs and our team will reach out shortly.")} wide>
                {open && <EnquiryForm defaults={defaults} onClose={() => setOpen(false)} />}
            </Modal>
        </>
    );
}