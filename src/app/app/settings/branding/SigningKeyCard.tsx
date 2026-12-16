"use client";

import { useTr } from "#tr";
import Link from "next/link";
import { useState, useTransition } from "react";
import { KeyRound, RefreshCw } from "lucide-react";
import { confirmDialog } from "@/components/ui/dialogs";
import { CopyButton, FormMessage, type ActionState } from "@/components/ui/client";
import { rotateSigningKeyAction } from "../actions";

export function SigningKeyCard({ enabled, did, didUrl, keys }: {
  enabled: boolean;
  did: string;
  didUrl: string;
  keys: { id: string; status: "active" | "retired"; createdAt: string; retiredAt: string | null }[];
}) {
  const tr = useTr();
  const [state, setState] = useState<ActionState>(null);
  const [pending, start] = useTransition();
  const active = keys.find((k) => k.status === "active");
  const rotate = async () => {
    if (active && !(await confirmDialog({
      title: tr("Rotate the signing key?"),
      message: tr("New credentials will be signed with a new key. The current key is retired but stays published, so credentials already issued keep verifying."),
      confirmLabel: tr("Rotate key"),
    }))) return;
    start(async () => setState(await rotateSigningKeyAction()));
  };
  return (
    <div className="card card-body mt-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="card-title flex items-center gap-2"><KeyRound className="h-4 w-4" />{" "}{tr("Open Badges signing key")}</h2>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">{tr("Issued certificates are also signed as Open Badges 3.0 credentials, which universities, employers and digital wallets can verify without contacting AIVEERA.")}</p>
        </div>
        {enabled && (
          <button type="button" className="btn-secondary" disabled={pending} onClick={rotate}>
            <RefreshCw className="h-4 w-4" />{" "}{active ? tr("Rotate key") : tr("Create key")}
          </button>
        )}
      </div>
      {!enabled ? (
        <p className="text-sm text-amber-700">{tr("{0} to issue Open Badges 3.0 credentials (Business and Enterprise).", <Link href="/app/settings/billing" className="underline">{tr("Upgrade your plan")}</Link>)}</p>
      ) : (
        <>
          <div className="space-y-2 text-xs text-slate-600">
            <div><span className="label">{tr("Issuer DID")}</span><div className="flex items-center gap-2 rounded border border-slate-200 bg-slate-50 px-2 py-1"><code className="mono flex-1 break-all">{did}</code><CopyButton value={did} /></div></div>
            <p>{tr("Public keys are published at {0}.", <a href={didUrl} className="mono text-brand-600 underline" target="_blank" rel="noreferrer">{didUrl}</a>)}</p>
          </div>
          {keys.length === 0 ? (
            <p className="text-sm text-slate-500">{tr("A key is created automatically when you issue your first certificate.")}</p>
          ) : (
            <table className="table text-sm">
              <thead><tr><th>{tr("Key")}</th><th>{tr("Status")}</th><th>{tr("Created")}</th><th>{tr("Retired")}</th></tr></thead>
              <tbody>
                {keys.map((k) => (
                  <tr key={k.id}>
                    <td className="mono text-xs">{k.id}</td>
                    <td>{k.status === "active" ? <span className="text-emerald-700">{tr("Active")}</span> : <span className="text-slate-500">{tr("Retired")}</span>}</td>
                    <td>{k.createdAt.slice(0, 10)}</td>
                    <td>{k.retiredAt ? k.retiredAt.slice(0, 10) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
      <FormMessage state={state} />
    </div>
  );
}
