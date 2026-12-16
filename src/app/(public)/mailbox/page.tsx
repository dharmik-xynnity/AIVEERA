import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Inbox } from "lucide-react";
import { emailById, emailLog } from "@/lib/db/logs";
import { devMailboxEnabled } from "@/lib/env";
import { formatDateTime } from "@/lib/utils";

export const metadata = { title: "Dev mailbox", robots: { index: false } };

/** Development-only inbox showing emails captured by the outbox transport. */
export default async function Mailbox({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  if (!devMailboxEnabled()) notFound();
  const sp = await searchParams;
  const to = sp.to?.toLowerCase();
  const emails = await emailLog({ to, limit: 50 });
  const selected = emails.find((e) => e.id === sp.id) ?? (sp.id ? await emailById(sp.id) : null) ?? emails[0];
  return (
    <section className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold"><Inbox className="h-6 w-6 text-brand-600" />{" "}{tr("Development mailbox")}</h1>
          <p className="text-sm text-slate-500">{tr("Emails captured locally because no email service (AWS SES or SMTP) is configured. Disable with {0}.", <code className="mono">DEV_MAILBOX=false</code>)}</p>
        </div>
        {to && <Link href="/mailbox" className="btn-secondary">{tr("Show all")}</Link>}
      </div>
      <div className="grid gap-6 lg:grid-cols-[340px_1fr]">
        <ul className="card divide-y divide-slate-100 overflow-hidden">
          {emails.map((e) => (
            <li key={e.id}>
              <Link href={`/mailbox?${new URLSearchParams({ ...(to ? { to } : {}), id: e.id })}`} className={`block px-4 py-3 hover:bg-slate-50 ${selected?.id === e.id ? "bg-brand-50" : ""}`}>
                <p className="truncate text-sm font-medium text-slate-900">{e.subject}</p>
                <p className="truncate text-xs text-slate-500">{tr("To {0} · {1}", e.to, formatDateTime(e.createdAt))}</p>
              </Link>
            </li>
          ))}
          {!emails.length && <li className="p-6 text-center text-sm text-slate-500">{tr("No emails yet.")}</li>}
        </ul>
        <div className="card overflow-hidden">
          {selected ? (
            <>
              <div className="border-b border-slate-100 px-5 py-3 text-sm"><p className="font-semibold">{selected.subject}</p><p className="text-xs text-slate-500">{tr("To: {0} · Template: {1}", selected.to, selected.template)}</p></div>
              <iframe title={tr("Email preview")} sandbox="allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation" srcDoc={selected.html.replace("<head>", "<head><base target=\"_top\">").replace("<html>", "<html><head><base target=\"_top\"></head>")} className="h-[640px] w-full bg-slate-100" />
            </>
          ) : <p className="p-10 text-center text-slate-500">{tr("Select an email")}</p>}
        </div>
      </div>
    </section>
  );
}
