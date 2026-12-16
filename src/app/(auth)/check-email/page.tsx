import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { MailCheck } from "lucide-react";
import { devMailboxEnabled } from "@/lib/env";
import { activeMailTransport } from "@/lib/services/mail-config";
import { ResendForm } from "../forms";

export async function generateMetadata() {
  return { title: (await getTr())("Check your email") };
}

export default async function CheckEmail({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  const { email = "" } = await searchParams;
  return (
    <div>
      <span className="inline-flex rounded-xl bg-emerald-50 p-3 text-emerald-600">
        <MailCheck className="h-6 w-6" />
      </span>
      <h1 className="mt-4 text-2xl font-semibold tracking-tight">{tr("Verify your email")}</h1>
      <p className="mt-2 text-sm text-slate-600">
        {tr("We sent a verification link to {0}. Click it to activate your account.", <span className="font-medium text-slate-900">{email}</span>)}
      </p>
      {devMailboxEnabled() && activeMailTransport() === "outbox" && (
        <div className="mt-5 rounded-lg border border-dashed border-brand-300 bg-brand-50 p-4 text-sm text-brand-900">
          <p className="font-semibold">{tr("Development mode")}</p>
          <p className="mt-1">{tr("No email service (AWS SES or SMTP) is configured, so emails are captured locally.")}</p>
          <Link href={`/mailbox?to=${encodeURIComponent(email)}`} className="btn-primary btn-sm mt-3">
            {tr("Open dev mailbox")}
          </Link>
        </div>
      )}
      <div className="mt-6">
        <ResendForm email={email} />
      </div>
      <p className="mt-6 text-center text-sm">
        <Link href="/login" className="text-slate-500 hover:text-slate-800">
          {tr("Back to sign in")}
        </Link>
      </p>
    </div>
  );
}
