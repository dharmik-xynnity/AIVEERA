import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Alert } from "@/components/ui";
import { getSession } from "@/lib/auth/session";
import { LoginForm } from "../forms";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  return { title: (await getTr())("Sign in") };
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  const sp = await searchParams;
  const s = await getSession();
  const { t } = await getT();
  if (s) redirect(s.user.role === "super_admin" ? "/admin" : "/app/dashboard");
  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{t("auth.login.title")}</h1>
      <p className="mt-1 text-sm text-slate-500">
        {t("auth.login.newOrg")}{" "}
        <Link href="/register" className="font-medium text-brand-600 hover:text-brand-700">
          {t("auth.login.createAccount")}
        </Link>
      </p>
      <div className="mt-6 space-y-3">
        {sp.reset && <Alert tone="green" title={t("auth.login.passwordUpdated")}>{t("auth.login.passwordUpdatedBody")}</Alert>}
        {sp.verified && <Alert tone="green" title={t("auth.login.emailVerified")}>{t("auth.login.emailVerifiedBody")}</Alert>}
      </div>
      <div className="mt-6">
        <LoginForm next={sp.next} />
      </div>
      <div className="mt-8 rounded-xl border border-dashed border-slate-300 bg-white p-4 text-xs text-slate-600">
        <p className="mb-2 font-semibold text-slate-800">{t("auth.login.demo")}</p>
        <table className="w-full">
          <tbody className="[&_td]:py-0.5">
            <tr><td className="pr-2 text-slate-500">{tr("Super admin")}</td><td className="mono">admin@aivira.io</td><td className="mono">Admin@12345!</td></tr>
            <tr><td className="pr-2 text-slate-500">{tr("Org admin")}</td><td className="mono">owner@abc-institute.com</td><td className="mono">Owner@12345!</td></tr>
            <tr><td className="pr-2 text-slate-500">{tr("Staff")}</td><td className="mono">staff@abc-institute.com</td><td className="mono">Staff@12345!</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
