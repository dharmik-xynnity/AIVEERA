import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { CircleCheck, CircleX } from "lucide-react";
import { getDb, mutate } from "@/lib/db/store";
import { findValidToken } from "@/lib/auth/tokens";

export async function generateMetadata() {
  return { title: (await getTr())("Email verification") };
}

export default async function VerifyEmail({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  const { token = "" } = await searchParams;
  const t = token ? findValidToken(await getDb(), token, "email_verify") : null;
  if (t) {
    await mutate((d) => {
      const now = new Date().toISOString();
      d.tokens.find((x) => x.id === t.id)!.usedAt = now;
      const u = d.users.find((x) => x.id === t.userId);
      if (u) {
        u.emailVerified = true;
        u.updatedAt = now;
      }
    });
  }
  return (
    <div className="text-center">
      {t ? (
        <>
          <CircleCheck className="mx-auto h-12 w-12 text-emerald-500" />
          <h1 className="mt-4 text-2xl font-semibold">{tr("Email verified")}</h1>
          <p className="mt-2 text-sm text-slate-600">{tr("Your account is active. Sign in to set up your organization.")}</p>
          <Link href="/login?verified=1" className="btn-primary mt-6">
            {tr("Continue to sign in")}
          </Link>
        </>
      ) : (
        <>
          <CircleX className="mx-auto h-12 w-12 text-red-500" />
          <h1 className="mt-4 text-2xl font-semibold">{tr("Link invalid or expired")}</h1>
          <p className="mt-2 text-sm text-slate-600">{tr("Request a new verification email from the sign-in page.")}</p>
          <Link href="/login" className="btn-secondary mt-6">
            {tr("Back to sign in")}
          </Link>
        </>
      )}
    </div>
  );
}
