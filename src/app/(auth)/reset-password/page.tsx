import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { Alert } from "@/components/ui";
import { getDb } from "@/lib/db/store";
import { findValidToken } from "@/lib/auth/tokens";
import { ResetForm } from "../forms";

export async function generateMetadata() {
  return { title: (await getTr())("Choose a new password") };
}

export default async function ResetPassword({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  const { token = "" } = await searchParams;
  const valid = token ? findValidToken(await getDb(), token, "password_reset") : null;
  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">{tr("Choose a new password")}</h1>
      <div className="mt-6">
        {valid ? (
          <ResetForm token={token} />
        ) : (
          <Alert tone="red" title={tr("Invalid link")}>
            {tr("This password reset link is invalid or has expired. {0}.", <Link className="underline" href="/forgot-password">
              {tr("Request a new one")}
            </Link>)}
          </Alert>
        )}
      </div>
    </div>
  );
}
