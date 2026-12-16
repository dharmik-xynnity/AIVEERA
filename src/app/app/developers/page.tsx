import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { recentDeliveries } from "@/lib/db/logs";
import { BookOpen, Lock } from "lucide-react";
import { Alert, Badge, PageHeader } from "@/components/ui";
import { requireOrgSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { hasFeature } from "@/lib/services/plans";
import { appUrl, formatDate, formatDateTime, timeAgo } from "@/lib/utils";
import { CreateKeyButton, CreateWebhookButton, RevokeKeyButton, WebhookControls } from "./DevClient";
import { retryWebhookDeliveryAction } from "./actions";

export async function generateMetadata() {
  return { title: (await getTr())("API & webhooks") };
}

export default async function DevelopersPage() {
  const tr = await getTr();
  const { org } = await requireOrgSession("api.manage");
  const db = await getDb();
  const api = hasFeature(db, org, "api");
  const wh = hasFeature(db, org, "webhooks");
  const keys = db.apiKeys.filter((k) => k.organizationId === org.id);
  const hooks = db.webhooks.filter((w) => w.organizationId === org.id);
  const deliveries = await recentDeliveries(org.id);
  const users = new Map(db.users.map((u) => [u.id, u.name]));
  return (
    <div>
      <PageHeader
        title={tr("API & webhooks")}
        description={tr("Integrate certificate verification and issuance into HR, LMS and university systems.")}
        actions={<Link href="/docs/api" className="btn-secondary"><BookOpen className="h-4 w-4" />{" "}{tr("API reference")}</Link>}
      />
      {!api && (
        <Alert tone="amber" icon={Lock} className="mb-6" title={tr("API access requires the Business plan")}>
          {tr("Public verification ({0}) is always available with anonymous rate limits. {1} for API keys and webhooks.", <code className="mono">GET /api/v1/certificates/:id/verify</code>, <Link href="/app/settings/billing" className="font-semibold underline">{tr("Upgrade")}</Link>)}
        </Alert>
      )}

      <div className="card mb-6 overflow-hidden">
        <div className="card-header">
          <div><h2 className="card-title">{tr("API keys")}</h2><p className="text-xs text-slate-500">{tr("Send as {0} · base URL {1}", <code className="mono">Authorization: Bearer &lt;key&gt;</code>, <code className="mono">{appUrl()}/api/v1</code>)}</p></div>
          <CreateKeyButton disabled={!api} />
        </div>
        <table className="table">
          <thead><tr><th>{tr("Name")}</th><th>{tr("Key")}</th><th>{tr("Scopes")}</th><th>{tr("Created")}</th><th>{tr("Last used")}</th><th className="text-right">{tr("Requests")}</th><th /></tr></thead>
          <tbody>
            {keys.map((k) => (
              <tr key={k.id} className={k.revokedAt ? "opacity-50" : ""}>
                <td className="font-medium">{k.name}<p className="text-xs text-slate-500">{tr("by {0}", users.get(k.createdBy) ?? "—")}</p></td>
                <td className="mono text-xs">{k.prefix}••••••••</td>
                <td><div className="flex flex-wrap gap-1">{k.scopes.map((s) => <Badge key={s} tone="blue">{s}</Badge>)}</div></td>
                <td className="text-xs">{formatDate(k.createdAt)}</td>
                <td className="text-xs">{tr.message(timeAgo(k.lastUsedAt))}</td>
                <td className="text-right">{k.requestCount.toLocaleString("en-US")}</td>
                <td className="text-right">{k.revokedAt ? <Badge tone="red">{tr("Revoked")}</Badge> : <RevokeKeyButton id={k.id} />}</td>
              </tr>
            ))}
            {!keys.length && <tr><td colSpan={7} className="py-8 text-center text-slate-500">{tr("No API keys yet.")}</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <div className="card overflow-hidden">
          <div className="card-header">
            <div><h2 className="card-title">{tr("Webhook endpoints")}</h2><p className="text-xs text-slate-500">{tr("Signed with HMAC-SHA256 ({0})", <code className="mono">x-aiveera-signature</code>)}</p></div>
            <CreateWebhookButton disabled={!wh} />
          </div>
          <table className="table">
            <tbody>
              {hooks.map((w) => (
                <tr key={w.id}>
                  <td>
                    <p className="mono text-xs break-all text-slate-800">{w.url}</p>
                    <div className="mt-1 flex flex-wrap gap-1">{w.events.map((e) => <span key={e} className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">{e}</span>)}</div>
                  </td>
                  <td>{w.active ? <Badge tone="green">{tr("Active")}</Badge> : <Badge tone="slate">{tr("Disabled")}</Badge>}{w.failureCount > 0 && <Badge tone="red" className="ml-1">{tr("{0} failures", w.failureCount)}</Badge>}</td>
                  <td><WebhookControls id={w.id} active={w.active} /></td>
                </tr>
              ))}
              {!hooks.length && <tr><td className="py-8 text-center text-slate-500">{tr("No endpoints configured.")}</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="card overflow-hidden">
          <div className="card-header">
            <div>
              <h2 className="card-title">{tr("Recent deliveries")}</h2>
              <p className="text-xs text-slate-500">{tr("Failed calls retry at 1 minute, 5 minutes, 30 minutes, and 2 hours.")}</p>
            </div>
          </div>
          <table className="table">
            <tbody>
              {deliveries.map((d) => (
                <tr key={d.id}>
                  <td className="mono text-xs">{d.event}<p className="text-[10px] text-slate-400">attempt {d.attempt ?? 1}</p></td>
                  <td>{d.success ? <Badge tone="green">{d.statusCode}</Badge> : <Badge tone="red">{d.statusCode ?? tr("error")}</Badge>}</td>
                  <td className="text-xs text-slate-500">{tr.message(d.error) ?? tr("{0} ms", d.durationMs)}{d.nextRetryAt ? <p>{tr("Retry {0}", formatDateTime(d.nextRetryAt))}</p> : null}</td>
                  <td className="text-right">
                    {!d.success && d.payload ? (
                      <form action={retryWebhookDeliveryAction}>
                        <input type="hidden" name="id" value={d.id} />
                        <button className="btn-ghost btn-sm">{tr("Retry")}</button>
                      </form>
                    ) : <span className="text-xs text-slate-500">{formatDateTime(d.createdAt)}</span>}
                  </td>
                </tr>
              ))}
              {!deliveries.length && <tr><td className="py-8 text-center text-slate-500">{tr("No deliveries yet.")}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
