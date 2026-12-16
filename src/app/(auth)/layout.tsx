import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { BadgeCheck, Fingerprint, QrCode, ShieldCheck } from "lucide-react";
import { Logo } from "@/components/ui";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const tr = await getTr();
  const { t } = await getT();
  return (
    <div className="grid min-h-screen lg:grid-cols-[1fr_1.1fr]">
      <aside className="relative hidden overflow-hidden bg-ink p-12 text-white lg:flex lg:flex-col">
        <div className="bg-grid absolute inset-0 opacity-40" />
        <div className="absolute -top-40 -left-40 h-96 w-96 rounded-full bg-brand-600/40 blur-3xl" />
        <div className="absolute -right-20 bottom-0 h-80 w-80 rounded-full bg-cyan-500/20 blur-3xl" />
        <Link href="/" className="relative">
          <Logo light descriptor size={56} />
        </Link>
        <div className="relative mt-auto max-w-md">
          <p className="mb-4 text-xs font-bold tracking-[0.25em] text-sky-300">{tr("VERIFY. TRUST. CERTIFY.")}</p>
          <h2 className="text-3xl leading-tight font-semibold">{t("auth.heroTitle")}</h2>
          <p className="mt-4 text-slate-300">
            {t("auth.heroBody")}
          </p>
          <ul className="mt-8 space-y-4 text-sm text-slate-200">
            {[
              [ShieldCheck, t("auth.point1")],
              [QrCode, t("auth.point2")],
              [BadgeCheck, t("auth.point3")],
              [Fingerprint, t("auth.point4")],
            ].map(([Icon, text], i) => {
              const I = Icon as typeof ShieldCheck;
              return (
                <li key={i} className="flex items-start gap-3">
                  <span className="rounded-md bg-white/10 p-1.5">
                    <I className="h-4 w-4 text-brand-300" />
                  </span>
                  <span className="pt-0.5">{text as string}</span>
                </li>
              );
            })}
          </ul>
        </div>
        <p className="relative mt-12 text-xs text-slate-500">{tr("© {0} AIVEERA · Create → Issue → Share → Scan → Verify", new Date().getFullYear())}</p>
      </aside>
      <main className="relative flex items-center justify-center px-6 py-12">
        <LanguageSwitcher className="absolute top-4 right-6" />
        <div className="w-full max-w-md">
          <Link href="/" className="mb-8 inline-block lg:hidden">
            <Logo descriptor size={48} />
          </Link>
          {children}
        </div>
      </main>
    </div>
  );
}
