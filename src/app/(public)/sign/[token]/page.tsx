import { getTr } from "@/lib/i18n/server";
import { CircleCheck, Clock, Link2Off, PenLine } from "lucide-react";
import { CertificateSvg } from "@/components/certificate/CertificateSvg";
import { OrgAvatar } from "@/components/ui";
import { getDb } from "@/lib/db/store";
import { toRenderData } from "@/lib/certificate/render-data";
import { pendingFor, signatoryForToken } from "@/lib/services/signatures";
import type { Certificate } from "@/lib/types";
import { formatDateTime } from "@/lib/utils";
import { SignForm } from "@/app/app/signatures/SignatureForms";
import { signWithLinkAction } from "./actions";

export const metadata = { title: "Sign certificates", robots: { index: false }, referrer: "no-referrer" };

function groups(certs: Certificate[]) {
  const map = new Map<string, Certificate[]>();
  for (const c of certs) map.set(c.batchId ?? c.id, [...(map.get(c.batchId ?? c.id) ?? []), c]);
  return [...map.values()];
}

/**
 * Signing page for signatories who are not team members (AV-77). The emailed link identifies the signatory; it shows
 * every certificate that waits for their signature, for review, and captures the signature.
 */
export default async function SignPage({ params }: { params: Promise<{ token: string }> }) {
  const tr = await getTr();
  const { token } = await params;
  const db = await getDb();
  const signatory = signatoryForToken(db, token);
  const org = signatory ? db.organizations.find((o) => o.id === signatory.organizationId) : null;

  if (!signatory || !org) {
    return (
      <section className="mx-auto max-w-xl px-4 py-24 text-center">
        <Link2Off className="mx-auto h-12 w-12 text-slate-400" />
        <h1 className="mt-4 text-2xl font-semibold">{tr("This signing link is not valid")}</h1>
        <p className="mt-2 text-slate-500">{tr("It may have expired. Ask the organization to send you a new one.")}</p>
      </section>
    );
  }

  const pending = pendingFor(db, signatory);
  const template = (id: string) => db.templates.find((t) => t.id === id)?.name ?? "";
  return (
    <section className="bg-slate-50 py-10">
      <div className="mx-auto max-w-5xl px-4 sm:px-6">
        <div className="mb-6 flex items-center gap-4">
          <OrgAvatar name={org.name} logo={org.logo} size={48} />
          <div>
            <p className="text-sm text-slate-500">{org.name}</p>
            <h1 className="text-2xl font-semibold text-slate-900">{tr("Sign as {0}", `${signatory.name}${signatory.designation ? `, ${signatory.designation}` : ""}`)}</h1>
          </div>
        </div>
        {!pending.length && (
          <div className="card p-10 text-center">
            <CircleCheck className="mx-auto h-10 w-10 text-emerald-600" />
            <p className="mt-3 font-semibold text-slate-900">{tr("Nothing waits for your signature")}</p>
            <p className="mt-1 text-sm text-slate-500">{tr("Thank you. You will get another email when a certificate needs your signature.")}</p>
          </div>
        )}
        {groups(pending).map((group) => {
          const first = group[0];
          return (
            <div key={first.batchId ?? first.id} className="card mb-6 grid gap-6 p-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  {group.length > 1 ? tr("{0} certificates · {1}", group.length, template(first.templateId)) : `${first.certificateNumber} · ${first.recipientName}`}
                </p>
                <p className="mb-3 text-xs text-slate-500">{first.title}{group.length > 1 ? ` · ${tr("preview of the first one")}` : ""}</p>
                <div className="overflow-hidden rounded-lg border border-slate-200">
                  <CertificateSvg design={first.design} data={toRenderData(first, org)} />
                </div>
                {group.length > 1 && (
                  <details className="mt-3 text-sm text-slate-600">
                    <summary className="cursor-pointer font-medium">{tr("Recipients")}</summary>
                    <ul className="mt-2 max-h-48 space-y-0.5 overflow-y-auto text-xs">
                      {group.map((c) => <li key={c.id}><span className="mono">{c.certificateNumber}</span> · {c.recipientName}</li>)}
                    </ul>
                  </details>
                )}
                <ul className="mt-3 space-y-1 text-xs text-slate-600">
                  {first.signatures!.map((s) => (
                    <li key={s.id} className="flex items-center gap-1.5">
                      {s.status === "signed" ? <CircleCheck className="h-3.5 w-3.5 text-emerald-600" /> : <Clock className="h-3.5 w-3.5 text-amber-600" />}
                      {s.name}{s.designation ? ` · ${s.designation}` : ""}{s.status === "signed" ? ` · ${formatDateTime(s.signedAt)}` : ""}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-slate-900"><PenLine className="h-4 w-4" />{tr("Your signature")}</p>
                <SignForm action={signWithLinkAction} certIds={group.map((c) => c.id)} token={token} saved={signatory.signatureImage} count={group.length} />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
