import { getTr } from "@/lib/i18n/server";
import { Badge, PageHeader } from "@/components/ui";
import { requireOrgSession } from "@/lib/auth/session";
import { emailLog } from "@/lib/db/logs";
import { formatDateTime } from "@/lib/utils";
import { markBouncedAction } from "./actions";

export async function generateMetadata() {
  return { title: (await getTr())("Messages") };
}

export default async function MessagesPage() {
  const tr = await getTr();
  const { org } = await requireOrgSession("reports.view");
  const emails = await emailLog({ orgId: org.id, limit: 100 });
  const count = (status: string) => emails.filter((message) => message.status === status).length;
  const variants = {
    A: emails.filter((message) => message.variant === "A").length,
    B: emails.filter((message) => message.variant === "B").length,
  };
  return (
    <div>
      <PageHeader
        title={tr("Messages")}
        description={tr("Delivery record for certificate and team email. A provider can report a bounce, or you can mark one here.")}
      />
      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        {[
          ["Sent or captured", count("sent") + count("captured")],
          ["Bounced", count("bounced")],
          ["Failed", count("failed")],
          ["A / B variants", `${variants.A} / ${variants.B}`],
        ].map(([label, value]) => (
          <div key={String(label)} className="card card-body">
            <p className="text-xs text-slate-500">{tr(label)}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{tr(value)}</p>
          </div>
        ))}
      </div>
      <div className="card overflow-hidden">
        <table className="table">
          <thead><tr><th>{tr("To")}</th><th>{tr("Subject")}</th><th>{tr("Template")}</th><th>{tr("Status")}</th><th>{tr("When")}</th><th /></tr></thead>
          <tbody>
            {emails.map((message) => (
              <tr key={message.id}>
                <td className="text-xs">{message.to}</td>
                <td>
                  <p className="font-medium text-slate-900">{message.subject}</p>
                  {message.variant && <p className="text-xs text-slate-500">{tr("Variant {0}", message.variant)}</p>}
                  {message.error && <p className="text-xs text-red-600">{tr.message(message.error)}</p>}
                </td>
                <td className="mono text-xs">{message.template}</td>
                <td><Badge tone={message.status === "bounced" || message.status === "failed" ? "red" : message.status === "sent" ? "green" : "slate"}>{message.status}</Badge></td>
                <td className="text-xs text-slate-500">{formatDateTime(message.createdAt)}</td>
                <td className="text-right">
                  {message.status !== "bounced" && (<form action={markBouncedAction}>
                      <input type="hidden" name="id" value={message.id} />
                      <button className="btn-ghost btn-sm">{tr("Mark bounced")}</button>
                    </form>)}
                </td>
              </tr>
            ))}
            {!emails.length && <tr><td colSpan={6} className="py-8 text-center text-slate-500">{tr("No messages for this organization yet.")}</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
