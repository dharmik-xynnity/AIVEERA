import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { Alert } from "@/components/ui";
import { getDb } from "@/lib/db/store";
import { RegisterForm } from "../forms";
import { countryOptions } from "@/lib/services/countries";
import { getT } from "@/lib/i18n/server";
import { currentLegalDocument } from "@/lib/services/legal";

export async function generateMetadata() {
  return { title: (await getTr())("Create account") };
}

export default async function RegisterPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const db = await getDb();
  const settings = db.settings;
  const { t } = await getT();
  const terms = await currentLegalDocument("terms");
  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{t("auth.register.title")}</h1>
      <p className="mt-1 text-sm text-slate-500">
        {t("auth.register.already")}{" "}
        <Link href="/login" className="font-medium text-brand-600 hover:text-brand-700">
          {t("auth.signIn")}
        </Link>
      </p>
      {settings.requireOrgVerification && (
        <Alert tone="blue" className="mt-5">
          {t("auth.register.review")}
        </Alert>
      )}
      <div className="mt-6">
        {settings.allowRegistration ? (
          <RegisterForm defaults={{ email: sp.email, name: sp.name }} countries={countryOptions(db)} terms={terms ? { id: terms.id, version: terms.version } : null} />
        ) : (
          <Alert tone="amber" title={t("auth.register.closed")}>
            {t("auth.register.closedBody")}
          </Alert>
        )}
      </div>
    </div>
  );
}
