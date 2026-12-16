import { getTr } from "@/lib/i18n/server";
import { BadgeCheck, Link2, QrCode, Search } from "lucide-react";
import { VerifySearch } from "@/components/VerifySearch";
import { getDb } from "@/lib/db/store";
import { publicAgentAvailable } from "@/lib/ai/agents";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  return { title: (await getTr())("Verify a certificate") };
}

export default async function VerifyHome({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { id = "" } = await searchParams;
  const { t } = await getT();
  return (
    <section className="relative">
      <div className="absolute inset-x-0 top-0 h-72 bg-gradient-to-b from-brand-50 to-white" />
      <div className="relative mx-auto max-w-3xl px-4 py-16 sm:px-6">
        <div className="text-center">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-600 text-white shadow-lg shadow-brand-600/30"><BadgeCheck className="h-7 w-7" /></span>
          <h1 className="mt-6 text-3xl font-semibold tracking-tight sm:text-4xl">{t("verify.title")}</h1>
          <p className="mt-3 text-slate-500">{t("verify.subtitle")}</p>
        </div>
        <div className="mt-10"><VerifySearch initial={id} aiDocument={publicAgentAvailable(await getDb(), "document-reader")} /></div>
        <div className="mt-12 grid gap-4 sm:grid-cols-3">
          {[[QrCode, t("verify.howScan"), t("verify.howScanBody")], [Search, t("verify.howId"), t("verify.howIdBody")], [Link2, t("verify.howUrl"), t("verify.howUrlBody")]].map(([I, t, d]) => {
            const Icon = I as typeof QrCode;
            return (
              <div key={t as string} className="rounded-xl border border-slate-200 p-5">
                <Icon className="h-5 w-5 text-brand-600" />
                <p className="mt-3 text-sm font-semibold">{t as string}</p>
                <p className="mt-1 text-xs text-slate-500">{d as string}</p>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
