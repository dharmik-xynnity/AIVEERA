import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { getRecipientSession } from "@/lib/auth/session";
import { claimDetails } from "@/lib/services/recipient-accounts";
import { ConfirmLinkForm } from "../PortalForms";

export async function generateMetadata() {
  return { title: (await getTr())("Add this email to your account"), robots: { index: false } };
}

/**
 * Opened from the email sent to the address being added. It can only be confirmed by the signed-in account that asked
 * for the address, so a link sent to someone else's mailbox cannot attach their address (or account) to yours.
 */
export default async function RecipientClaim({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  const { token = "" } = await searchParams;
  const [claim, session] = await Promise.all([claimDetails(token), getRecipientSession()]);
  const merge = Boolean(claim?.ownerAccountId && claim.ownerAccountId !== claim.requesterId);
  return (
    <section className="bg-slate-50 py-16">
      <div className="card card-body mx-auto max-w-md">
        <h1 className="text-xl font-semibold">{tr("Add this email to your account")}</h1>
        {!claim ? (
          <>
            <p className="mt-2 text-sm text-slate-600">{tr("This confirmation link is invalid, was already used or has expired.")}</p>
            <Link href="/me/sign-in" className="btn-primary mt-5">{tr("Back to sign in")}</Link>
          </>
        ) : session?.account.id !== claim.requesterId ? (
          <>
            <p className="mt-2 text-sm text-slate-600">
              {tr("The account {0} asked to add {1}. Only that account can confirm it: sign in to it in this browser, then open the link again.", <span className="font-medium text-slate-900">{claim.requesterEmail}</span>, <span className="font-medium text-slate-900">{claim.email}</span>)}
            </p>
            <p className="mt-2 text-sm text-slate-600">{tr("If you did not ask for this, ignore the email: nothing changes.")}</p>
            {!session && <Link href="/me/sign-in" className="btn-primary mt-5">{tr("Sign in")}</Link>}
          </>
        ) : (
          <>
            <p className="mt-2 mb-5 text-sm text-slate-600">
              {tr("Add {0} to your account {1}? Certificates issued to it will appear with your others.", <span className="font-medium text-slate-900">{claim.email}</span>, <span className="font-medium text-slate-900">{claim.requesterEmail}</span>)}
            </p>
            <ConfirmLinkForm token={token} kind="claim" mergeFrom={merge ? claim.email : undefined} />
          </>
        )}
      </div>
    </section>
  );
}
