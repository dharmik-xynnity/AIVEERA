"use client";

import { useTr } from "#tr";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { setErrorResolvedAction } from "./actions";

export function ErrorRowActions({ fingerprint, resolved }: { fingerprint: string; resolved: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button type="button" className="btn-secondary btn-sm" disabled={pending}
      onClick={() => start(async () => { await setErrorResolvedAction(fingerprint, !resolved); router.refresh(); })}>
      {resolved ? tr("Reopen") : tr("Mark resolved")}
    </button>
  );
}
