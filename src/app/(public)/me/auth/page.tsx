import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { peekRecipientToken } from "@/lib/services/recipient-accounts";
import { ConfirmLinkForm } from "../PortalForms";

export async function generateMetadata() {
  return { title: (await getTr())("Sign in to My certificates"), robots: { index: false } };
}

/** Opened from the email. Nothing happens until the button is pressed, so link scanners cannot use the one-time link. */
export default async function RecipientAuth({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  const { token = "" } = await searchParams;
  const link = await peekRecipientToken(token, "sign_in");
  return (
    <section className="bg-slate-50 py-16">
      <div className="card card-body mx-auto max-w-md">
        <h1 className="text-xl font-semibold">{tr("Sign in to My certificates")}</h1>
        {link ? (
          <>
            <p className="mt-2 mb-5 text-sm text-slate-600">{tr("Continue to sign in as {0}.", <span className="font-medium text-slate-900">{link.email}</span>)}</p>
            <ConfirmLinkForm token={token} kind="sign_in" />
          </>
        ) : (
          <>
            <p className="mt-2 text-sm text-slate-600">{tr("This sign-in link is invalid, was already used or has expired. Request a new one.")}</p>
            <Link href="/me/sign-in" className="btn-primary mt-5">{tr("Back to sign in")}</Link>
          </>
        )}
      </div>
    </section>
  );
}
