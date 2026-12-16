import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { ForgotForm } from "../forms";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  return { title: (await getTr())("Forgot password") };
}

export default async function ForgotPassword() {
  const { t } = await getT();
  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">{t("auth.forgot.title")}</h1>
      <p className="mt-1 text-sm text-slate-500">{t("auth.forgot.body")}</p>
      <div className="mt-6">
        <ForgotForm />
      </div>
      <p className="mt-6 text-center text-sm">
        <Link href="/login" className="text-slate-500 hover:text-slate-800">
          {t("auth.back")}
        </Link>
      </p>
    </div>
  );
}
