import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { Logo } from "@/components/ui";
import { getSession } from "@/lib/auth/session";
import { getT } from "@/lib/i18n/server";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { PublicMobileMenu } from "./PublicMobileMenu";

export async function PublicHeader() {
  const tr = await getTr();
  const s = await getSession();
  const { t } = await getT();
  return (
    <header className="sticky top-0 z-30 border-b border-slate-200/70 bg-white/80 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-8 px-4 sm:px-6">
        <Link href="/" aria-label={tr("AIVEERA home")}><Logo size={38} /></Link>
        <nav className="hidden items-center gap-6 text-sm font-medium text-slate-600 md:flex">
          <Link href="/verify" className="hover:text-slate-900">{t("public.verify")}</Link>
          <Link href="/features" className="hover:text-slate-900">{t("public.platform")}</Link>
          <Link href="/solutions" className="hover:text-slate-900">{tr("Solutions")}</Link>
          <Link href="/pricing" className="hover:text-slate-900">{t("public.pricing")}</Link>
          <Link href="/me" className="hover:text-slate-900">{tr("My certificates")}</Link>
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <PublicMobileMenu
            label={tr("Menu")}
            items={[
              { href: "/verify", label: t("public.verify") },
              { href: "/features", label: t("public.platform") },
              { href: "/solutions", label: tr("Solutions") },
              { href: "/pricing", label: t("public.pricing") },
              { href: "/about", label: tr("About") },
              { href: "/contact", label: tr("Contact") },
              { href: "/me", label: tr("My certificates") },
              ...(s ? [] : [{ href: "/login", label: t("public.signIn") }]),
            ]}
          />
          <LanguageSwitcher className="mr-1" compact />
          {s ? (
            <Link href={s.user.role === "super_admin" ? "/admin" : "/app/dashboard"} className="btn-primary">{t("public.openConsole")}</Link>
          ) : (
            <>
              <Link href="/login" className="btn-ghost hidden sm:inline-flex">{t("public.signIn")}</Link>
              <Link href="/register" className="btn-primary">{t("public.startIssuing")}</Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

export async function PublicFooter() {
  const tr = await getTr();
  const { t } = await getT();
  return (
    <footer className="border-t border-slate-200 bg-white">
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-12 sm:px-6 md:grid-cols-5">
        <div className="md:col-span-2">
          <Logo descriptor size={56} />
          <p className="mt-2 max-w-sm text-sm text-slate-500">{t("public.footerAbout")}</p>
        </div>
        <div className="text-sm">
          <p className="font-semibold text-slate-900">{t("public.product")}</p>
          <ul className="mt-3 space-y-2 text-slate-500">
            <li><Link href="/features" className="hover:text-slate-900">{tr("Features")}</Link></li>
            <li><Link href="/solutions" className="hover:text-slate-900">{tr("Solutions")}</Link></li>
            <li><Link href="/pricing" className="hover:text-slate-900">{t("public.pricing")}</Link></li>
            <li><Link href="/verify" className="hover:text-slate-900">{t("public.verifyShort")}</Link></li>
            <li><Link href="/me" className="hover:text-slate-900">{tr("My certificates")}</Link></li>
          </ul>
        </div>
        <div className="text-sm">
          <p className="font-semibold text-slate-900">{tr("Company")}</p>
          <ul className="mt-3 space-y-2 text-slate-500">
            <li><Link href="/about" className="hover:text-slate-900">{tr("About")}</Link></li>
            <li><Link href="/security" className="hover:text-slate-900">{tr("Security")}</Link></li>
            <li><Link href="/contact" className="hover:text-slate-900">{tr("Contact")}</Link></li>
          </ul>
        </div>
        <div className="text-sm">
          <p className="font-semibold text-slate-900">{t("public.trust")}</p>
          <ul className="mt-3 space-y-2 text-slate-500">
            <li><Link href="/terms" className="hover:text-slate-900">{tr("Terms & Conditions")}</Link></li>
            <li><Link href="/privacy" className="hover:text-slate-900">{tr("Privacy Policy")}</Link></li>
            <li><Link href="/report" className="hover:text-slate-900">{t("public.report")}</Link></li>
            <li><Link href="/status" className="hover:text-slate-900">{t("public.status")}</Link></li>
            <li><span>security@aiveera.io</span></li>
          </ul>
        </div>
      </div>
      <div className="border-t border-slate-100 py-5 text-center text-xs text-slate-400">{tr("© {0} AIVEERA. {1}", new Date().getFullYear(), t("public.rights"))}</div>
    </footer>
  );
}
