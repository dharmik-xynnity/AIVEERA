import { getTr } from "@/lib/i18n/server";
import { redirect } from "next/navigation";
import { Award, MailCheck, Share2, ShieldCheck } from "lucide-react";
import { Alert } from "@/components/ui";
import { getRecipientSession } from "@/lib/auth/session";
import { devMailboxEnabled } from "@/lib/env";
import { activeMailTransport } from "@/lib/services/mail-config";
import { RecipientSignInForm } from "../PortalForms";

export async function generateMetadata() {
  return { title: (await getTr())("My certificates — sign in"), robots: { index: false } };
}

/** Recipient sign-in (AV-73): email only, no password. Separate from organization sign-in at /login. */
export default async function RecipientSignIn({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  if (await getRecipientSession()) redirect("/me");
  const tr = await getTr();
  const { deleted } = await searchParams;
  return (
    <section className="bg-slate-50 py-16">
      <div className="mx-auto grid max-w-5xl gap-10 px-4 sm:px-6 md:grid-cols-2">
        <div>
          <p className="text-xs font-bold tracking-[0.2em] text-brand-600">{tr("FOR CERTIFICATE RECIPIENTS")}</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">{tr("All your certificates in one place")}</h1>
          <p className="mt-3 text-slate-600">{tr("Sign in with the email your certificates were sent to. We email you a one-time link, so there is no password to remember.")}</p>
          <ul className="mt-6 space-y-3 text-sm text-slate-700">
            <li className="flex gap-2"><Award className="h-4 w-4 text-brand-600" />{tr("See certificates from every organization that issued one to you")}</li>
            <li className="flex gap-2"><Share2 className="h-4 w-4 text-brand-600" />{tr("Download, share to LinkedIn and get Open Badges")}</li>
            <li className="flex gap-2"><ShieldCheck className="h-4 w-4 text-brand-600" />{tr("Choose what your public profile shows")}</li>
          </ul>
        </div>
        <div className="card card-body">
          {deleted && <div className="mb-4"><Alert tone="green">{tr("Your account was deleted. Your certificates stay valid with the organizations that issued them.")}</Alert></div>}
          <span className="inline-flex rounded-xl bg-brand-50 p-3 text-brand-600"><MailCheck className="h-6 w-6" /></span>
          <h2 className="mt-4 text-xl font-semibold">{tr("Sign in to My certificates")}</h2>
          <p className="mt-1 mb-5 text-sm text-slate-500">{tr("Issuing certificates for an organization? Use the organization sign-in instead.")}{" "}<a href="/login" className="font-medium text-brand-600 hover:text-brand-700">{tr("Organization sign-in")}</a></p>
          <RecipientSignInForm devMailbox={devMailboxEnabled() && activeMailTransport() === "outbox"} />
        </div>
      </div>
    </section>
  );
}
