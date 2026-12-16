import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { Badge, PageHeader, Pagination } from "@/components/ui";
import { requireSuperAdmin } from "@/lib/auth/session";
import { emailCount, emailLog } from "@/lib/db/logs";
import { activeMailTransport } from "@/lib/services/mail-config";
import { formatDateTime } from "@/lib/utils";

export async function generateMetadata() {
  return { title: (await getTr())("Email outbox") };
}

export default async function OutboxPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  const sp = await searchParams;
  await requireSuperAdmin();
  const total = await emailCount();
  const pages = Math.max(1, Math.ceil(total / 30));
  const current = Math.min(pages, Math.max(1, Number(sp.page ?? 1) || 1));
  const page = { items: await emailLog({ limit: 30, offset: (current - 1) * 30 }), page: current, pages, total };
  const transport = activeMailTransport();
  const description =
    transport === "ses"
      ? tr("Delivered via AWS SES. Every message is also recorded here.")
      : transport === "smtp"
        ? tr("Delivered via SMTP. Every message is also recorded here.")
        : tr("No email service is configured — messages are captured here instead of being sent (set AIVEERA_MAIL_ENABLED for AWS SES or SMTP_HOST for SMTP).");
  return (
    <div>
      <PageHeader
        title={tr("Email outbox")}
        description={description}
        actions={<Link href="/mailbox" className="btn-secondary">{tr("Open dev mailbox")}</Link>}
      />
      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>{tr("Sent")}</th><th>{tr("To")}</th><th>{tr("Subject")}</th><th>{tr("Template")}</th><th>{tr("Transport")}</th><th>{tr("Status")}</th></tr></thead>
          <tbody>
            {page.items.map((e) => (
              <tr key={e.id}>
                <td className="text-xs whitespace-nowrap">{formatDateTime(e.createdAt)}</td>
                <td className="text-sm">{e.to}</td>
                <td><Link href={`/mailbox?id=${e.id}`} className="text-sm hover:text-brand-700">{e.subject}</Link></td>
                <td className="mono text-xs">{e.template}</td>
                <td className="text-xs uppercase">{e.transport}</td>
                <td><Badge tone={e.status === "failed" ? "red" : e.status === "sent" ? "green" : "blue"}>{e.status}</Badge>{e.error && <p className="text-xs text-red-600">{tr.message(e.error)}</p>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <Pagination page={page.page} pages={page.pages} total={page.total} makeHref={(p) => `?page=${p}`} />
      </div>
    </div>
  );
}
