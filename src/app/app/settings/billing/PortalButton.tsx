"use client";

import { useTr } from "#tr";
import { useState, useTransition } from "react";
import { ExternalLink } from "lucide-react";

export function PortalButton({ open }: { open: () => Promise<{ error?: string; redirect?: string }> }) {
  const tr = useTr();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="text-right">
      <button type="button" className="btn-secondary" disabled={pending} onClick={() => start(async () => {
        const r = await open();
        if (r.redirect) window.location.assign(r.redirect);
        else setError(r.error ?? null);
      })}>
        {tr("Manage billing")}{" "}<ExternalLink className="h-3.5 w-3.5" />
      </button>
      {error && <p className="mt-1 text-xs text-red-600">{tr.message(error)}</p>}
    </div>
  );
}
