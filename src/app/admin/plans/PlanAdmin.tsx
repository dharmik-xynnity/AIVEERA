"use client";

import { useTr } from "#tr";
import { useCallback, useState } from "react";
import { Plus } from "lucide-react";
import { Modal } from "@/components/ui/client";
import { PlanForm } from "../SystemForms";

/** "Add plan" button with the plan form in a dialog. */
export function AddPlanButton() {
  const tr = useTr();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <button type="button" className="btn-primary" onClick={() => setOpen(true)}><Plus className="h-4 w-4" />{tr("Add plan")}</button>
      <Modal open={open} onClose={close} title={tr("Add plan")} description={tr("New plans appear on the pricing page and in Plan & billing for organizations to choose.")} wide>
        {open && <PlanForm plan={null} onDone={close} />}
      </Modal>
    </>
  );
}
