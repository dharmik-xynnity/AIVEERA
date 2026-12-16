import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { getMfaChallengeUser } from "@/lib/auth/session";
import { MfaForm } from "../../forms";

export async function generateMetadata() {
  return { title: (await getTr())("Two-factor authentication") };
}

export default async function MfaPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  const sp = await searchParams;
  const user = await getMfaChallengeUser();
  if (!user) redirect("/login");
  return (
    <div>
      <span className="inline-flex rounded-xl bg-brand-50 p-3 text-brand-600">
        <ShieldCheck className="h-6 w-6" />
      </span>
      <h1 className="mt-4 text-2xl font-semibold tracking-tight">{tr("Two-factor authentication")}</h1>
      <p className="mt-1 text-sm text-slate-500">
        {tr("Enter the code from your authenticator app for {0}.", <span className="font-medium text-slate-700">{user.email}</span>)}
      </p>
      <div className="mt-6">
        <MfaForm next={sp.next} />
      </div>
      <p className="mt-6 text-center text-sm">
        <Link href="/login" className="text-slate-500 hover:text-slate-800">
          {tr("← Use a different account")}
        </Link>
      </p>
    </div>
  );
}
