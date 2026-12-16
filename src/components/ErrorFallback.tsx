"use client";

import { useTr } from "#tr";
import { useEffect } from "react";
import { RotateCcw, TriangleAlert } from "lucide-react";

/** Shown by the error boundaries; reports the crash to the built-in error monitoring once. */
export function ErrorFallback({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const tr = useTr();
  useEffect(() => {
    fetch("/api/errors", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: error.message, stack: error.stack, digest: error.digest, path: window.location.pathname }),
      keepalive: true,
    }).catch(() => undefined);
  }, [error]);
  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-4 py-20 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600"><TriangleAlert className="h-6 w-6" /></span>
      <h1 className="mt-4 text-lg font-semibold text-slate-900">{tr("Something went wrong")}</h1>
      <p className="mt-1 text-sm text-slate-500">{tr("The problem was reported automatically. Try again — if it keeps happening, contact support")}{error.digest ? <>{" "}{tr("and mention reference {0}", <code className="mono">{error.digest}</code>)}</> : null}.</p>
      <button type="button" onClick={reset} className="btn-primary mt-5"><RotateCcw className="h-4 w-4" />{" "}{tr("Try again")}</button>
    </div>
  );
}
