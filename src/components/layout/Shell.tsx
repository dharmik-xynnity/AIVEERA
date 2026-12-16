"use client";

import { useTr } from "#tr";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Activity, BadgeCheck, Bell, CalendarClock, ClipboardCheck, BookOpen, Building2, ChartColumn, ChevronsUpDown, CreditCard, Wallet, FileBadge, FileSpreadsheet, FileText, Flag, Gauge, Inbox, KeyRound, Layers, LayoutDashboard, LogOut, Mail, Menu, Palette, PenLine, PanelLeftClose, PanelLeftOpen, ScrollText, Search, Settings, ShieldCheck, Globe2, HeartPulse, Sparkles, Tags, Trash2, UserRound, Users, X, TicketPercent, Receipt } from "lucide-react";
import { BrandMark, Logo, OrgAvatar } from "@/components/ui";
import { CommandPalette } from "./CommandPalette";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { useT } from "@/lib/i18n/client";
import { cn, timeAgo } from "@/lib/utils";

const ICONS = {
  dashboard: LayoutDashboard, certificates: FileBadge, bulk: FileSpreadsheet, scheduled: CalendarClock, templates: Layers, recipients: UserRound,
  analytics: ChartColumn, audit: ScrollText, team: Users, developers: KeyRound, settings: Settings, orgs: Building2,
  users: Users, verifications: Activity, fraud: Flag, categories: Tags, plans: CreditCard, payments: Wallet, coupons: TicketPercent, transactions: Receipt, mail: Mail, outbox: Inbox,
  approvals: ClipboardCheck, signatures: PenLine, security: ShieldCheck, overview: Gauge, branding: Palette, verify: BadgeCheck, ai: Sparkles, globe: Globe2, health: HeartPulse, trash: Trash2, legal: FileText,
} as const;
export type IconKey = keyof typeof ICONS;

export interface NavItem {
  href: string;
  label: string;
  icon: IconKey;
  section?: string;
  badge?: string | number;
}

export interface ShellNotification {
  id: string;
  title: string;
  detail: string;
  time: string;
  href?: string;
  tone?: "info" | "warn" | "danger" | "success";
  /** a personal message that has not been seen yet */
  unread?: boolean;
}

export const SIDEBAR_COOKIE = "aiveera_sidebar";

export function Shell({
  nav,
  children,
  workspace,
  user,
  logoutAction,
  banners,
  homeHref,
  initialCollapsed = false,
  notifications = [],
  onNotificationsOpened,
}: {
  nav: NavItem[];
  children: React.ReactNode;
  workspace: { name: string; subtitle: React.ReactNode; logo: string | null; kind: "org" | "platform" };
  user: { name: string; email: string; role: string };
  logoutAction: () => Promise<void>;
  banners?: React.ReactNode;
  homeHref: string;
  initialCollapsed?: boolean;
  notifications?: ShellNotification[];
  /** called when the bell is opened, to mark personal messages read */
  onNotificationsOpened?: () => Promise<void>;
}) {
  const tr = useTr();
  const path = usePathname();
  const t = useT();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [tip, setTip] = useState<{ label: string; top: number; badge?: string | number } | null>(null);
  const isAdmin = homeHref.startsWith("/admin");

  const toggle = useCallback(() => {
    setCollapsed((c) => {
      const next = !c;
      document.cookie = `${SIDEBAR_COOKIE}=${next ? "collapsed" : "expanded"}; path=/; max-age=31536000; samesite=lax`;
      return next;
    });
    setTip(null);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return;
      if (e.key === "[" && !e.ctrlKey && !e.metaKey) toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);
  useEffect(() => setMobileOpen(false), [path]);

  const sections: { title: string | undefined; items: NavItem[] }[] = [];
  for (const item of nav) {
    const last = sections[sections.length - 1];
    if (!last || last.title !== item.section) sections.push({ title: item.section, items: [item] });
    else last.items.push(item);
  }
  const isActive = (href: string) => (href === homeHref ? path === href : path === href || path.startsWith(`${href}/`));
  const current = [...nav].sort((a, b) => b.href.length - a.href.length).find((n) => isActive(n.href));

  const sidebar = (mini: boolean) => (
    <div className="flex h-full flex-col bg-ink text-slate-300">
      {/* brand */}
      <div className={cn("flex h-14 shrink-0 items-center border-b border-white/[0.06]", mini ? "justify-center" : "justify-between px-4")}>
        <Link href={homeHref} aria-label={tr("AIVEERA home")} className="flex items-center">
          {mini ? <BrandMark size={26} dark /> : <Logo light size={30} />}
        </Link>
        {!mini && (
          <button className="rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white lg:hidden" onClick={() => setMobileOpen(false)} aria-label={t("shell.closeMenu")}>
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* workspace */}
      <div className={cn("shrink-0 py-3", mini ? "px-2" : "px-3")}>
        <div
          className={cn("flex items-center rounded-lg border border-white/[0.07] bg-white/[0.04]", mini ? "justify-center p-1.5" : "gap-2.5 px-2.5 py-2")}
          onMouseEnter={(e) => mini && setTip({ label: workspace.name, top: e.currentTarget.getBoundingClientRect().top + 8 })}
          onMouseLeave={() => setTip(null)}
        >
          {workspace.kind === "org" ? (
            <OrgAvatar name={workspace.name} logo={workspace.logo} size={mini ? 30 : 32} />
          ) : (
            <span className={cn("flex items-center justify-center rounded-md bg-brand-600/25 text-brand-200", mini ? "h-[30px] w-[30px]" : "h-8 w-8")}>
              <ShieldCheck className="h-4 w-4" />
            </span>
          )}
          {!mini && (
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-semibold text-white">{workspace.name}</p>
              <div className="truncate text-[11.5px] text-slate-400">{workspace.subtitle}</div>
            </div>
          )}
          {!mini && <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />}
        </div>
      </div>

      {/* navigation */}
      <nav className={cn("flex-1 overflow-x-hidden overflow-y-auto pb-4", mini ? "px-2" : "px-3")} aria-label={tr("Primary")}>
        {sections.map((s, i) => (
          <div key={i} className={cn(i > 0 && (mini ? "mt-2 border-t border-white/[0.06] pt-2" : "mt-4"))}>
            {s.title && !mini && <p className="mb-1 px-2.5 text-[10.5px] font-semibold tracking-[0.08em] text-slate-500 uppercase">{s.title}</p>}
            <div className="space-y-0.5">
              {s.items.map((item) => {
                const Icon = ICONS[item.icon];
                const active = isActive(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-label={mini ? tr(item.label) : undefined}
                    aria-current={active ? "page" : undefined}
                    onMouseEnter={(e) => mini && setTip({ label: item.label, top: e.currentTarget.getBoundingClientRect().top + 8, badge: item.badge })}
                    onMouseLeave={() => setTip(null)}
                    className={cn("nav-link", active && "nav-link-active", mini && "justify-center px-0 before:-left-2")}
                  >
                    <span className="relative">
                      <Icon className="h-[18px] w-[18px] shrink-0" />
                      {mini && item.badge !== undefined && <span className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-sky-400 ring-2 ring-ink" />}
                    </span>
                    {!mini && <span className="flex-1 truncate">{tr(item.label)}</span>}
                    {!mini && item.badge !== undefined && (
                      <span className="rounded bg-sky-400/15 px-1.5 py-px text-[10.5px] font-semibold text-sky-300 tabular-nums">{item.badge}</span>
                    )}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* footer */}
      <div className={cn("shrink-0 border-t border-white/[0.06]", mini ? "p-2" : "p-3")}>
        <Link
          href="/docs/api"
          className={cn("nav-link mb-1", mini && "justify-center px-0")}
          onMouseEnter={(e) => mini && setTip({ label: t("shell.docs"), top: e.currentTarget.getBoundingClientRect().top + 8 })}
          onMouseLeave={() => setTip(null)}
        >
          <BookOpen className="h-[18px] w-[18px]" />
          {!mini && <span>{t("shell.docs")}</span>}
        </Link>
        <button
          onClick={toggle}
          className={cn("nav-link hidden w-full lg:flex", mini && "justify-center px-0")}
          onMouseEnter={(e) => mini && setTip({ label: `${t("shell.expandSidebar")}  [`, top: e.currentTarget.getBoundingClientRect().top + 8 })}
          onMouseLeave={() => setTip(null)}
          aria-label={mini ? t("shell.expandSidebar") : t("shell.collapseSidebar")}
        >
          {mini ? <PanelLeftOpen className="h-[18px] w-[18px]" /> : <PanelLeftClose className="h-[18px] w-[18px]" />}
          {!mini && (
            <>
              <span className="flex-1 text-left">{t("shell.collapseSidebar")}</span>
              <span className="rounded border border-white/15 px-1 font-mono text-[10px] text-slate-500">[</span>
            </>
          )}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen">
      {/* desktop sidebar */}
      <aside className={cn("fixed inset-y-0 left-0 z-30 hidden transition-[width] duration-200 lg:block", collapsed ? "w-[68px]" : "w-[248px]")}>{sidebar(collapsed)}</aside>
      {tip && collapsed && (
        <div className="pointer-events-none fixed z-50 flex items-center gap-2 rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-medium whitespace-nowrap text-white shadow-lg" style={{ left: 76, top: tip.top }}>
          {tr(tip.label)}
          {tip.badge !== undefined && <span className="rounded bg-sky-400/20 px-1 text-[10px] text-sky-300">{tip.badge}</span>}
        </div>
      )}
      {/* mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-slate-900/60" onClick={() => setMobileOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-[264px] shadow-2xl">{sidebar(false)}</div>
        </div>
      )}

      <div className={cn("transition-[padding] duration-200", collapsed ? "lg:pl-[68px]" : "lg:pl-[248px]")}>
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line bg-white/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-white/80 sm:px-5">
          <button className="btn-icon lg:hidden" onClick={() => setMobileOpen(true)} aria-label={t("shell.openMenu")}>
            <Menu className="h-5 w-5" />
          </button>
          <button className="btn-icon hidden lg:inline-flex" onClick={toggle} title={`${collapsed ? t("shell.expandSidebar") : t("shell.collapseSidebar")} ( [ )`} aria-label={collapsed ? t("shell.expandSidebar") : t("shell.collapseSidebar")}>
            {collapsed ? <PanelLeftOpen className="h-[18px] w-[18px]" /> : <PanelLeftClose className="h-[18px] w-[18px]" />}
          </button>
          <div className="hidden min-w-0 items-center gap-1.5 text-[13px] whitespace-nowrap md:flex">
            <span className="hidden max-w-[180px] truncate text-slate-400 2xl:inline">{isAdmin ? t("shell.platform") : workspace.name}</span>
            {current?.section && (
              <>
                <span className="hidden text-slate-300 2xl:inline">/</span>
                <span className="text-slate-400">{current.section}</span>
              </>
            )}
            {current && (
              <>
                <span className={cn("text-slate-300", !current.section && "hidden 2xl:inline")}>/</span>
                <span className="truncate font-medium text-slate-800">{tr(current.label)}</span>
              </>
            )}
          </div>

          <button
            onClick={() => window.dispatchEvent(new Event("aiveera:palette"))}
            className="ml-auto flex h-9 w-full max-w-[340px] items-center gap-2 rounded-md border border-line-strong bg-slate-50/70 px-3 text-left text-[13px] text-slate-400 transition hover:border-slate-300 hover:bg-white"
          >
            <Search className="h-4 w-4" />
            <span className="flex-1 truncate">{t("shell.search")}</span>
            <span className="kbd">{tr("Ctrl K")}</span>
          </button>
          <div className="flex items-center gap-1">
            <Link href="/verify" target="_blank" className="btn-ghost hidden xl:inline-flex" title={t("shell.verifyPortalTitle")}>
              <BadgeCheck className="h-4 w-4" /> {t("shell.verifyPortal")}
            </Link>
            <LanguageSwitcher className="mx-1 hidden md:inline-flex" compact />
            <Notifications items={notifications} onOpened={onNotificationsOpened} />
            <UserMenu user={user} accountHref={isAdmin ? "/admin/account" : "/app/account"} logoutAction={logoutAction} />
          </div>
        </header>
        {banners}
        <main className="page">{children}</main>
        <footer className="mx-auto flex w-full max-w-[1480px] flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-6 py-3.5 text-xs text-slate-400">
          <span>{tr("© {0} AIVEERA · {1}", new Date().getFullYear(), t("shell.footer"))}</span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            {t("shell.operational")}
          </span>
          <span className="ml-auto font-semibold tracking-[0.16em]">{tr("VERIFY. TRUST. CERTIFY.")}</span>
        </footer>
        <CommandPalette
          searchBase={isAdmin ? "/admin/certificates" : "/app/certificates"}
          items={[
            ...nav.map((n) => ({ label: n.label, href: n.href, group: n.section ?? t("shell.cmd.navigate") })),
            ...(!isAdmin
              ? [
                  { label: t("shell.cmd.issue"), href: "/app/certificates/new", group: t("shell.cmd.actions"), hint: t("nav.section.issuance") },
                  { label: t("shell.cmd.bulk"), href: "/app/bulk", group: t("shell.cmd.actions"), hint: t("nav.section.issuance") },
                  { label: t("shell.cmd.studio"), href: "/app/templates/new", group: t("shell.cmd.actions"), hint: tr("Studio") },
                ]
              : []),
            { label: t("shell.cmd.portal"), href: "/verify", group: t("shell.cmd.public") },
            { label: t("shell.apiReference"), href: "/docs/api", group: t("shell.cmd.console") },
          ]}
        />
      </div>
    </div>
  );
}

function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return { open, setOpen, ref };
}

function Notifications({ items, onOpened }: { items: ShellNotification[]; onOpened?: () => Promise<void> }) {
  const tr = useTr();
  const { open, setOpen, ref } = usePopover();
  const [seen, setSeen] = useState(false);
  const t = useT();
  const dot = { info: "bg-brand-500", warn: "bg-amber-500", danger: "bg-red-500", success: "bg-emerald-500" };
  return (
    <div className="relative" ref={ref}>
      <button className="btn-icon relative" onClick={() => { setOpen(!open); if (!seen && onOpened) void onOpened().catch(() => undefined); setSeen(true); }} aria-label={t("shell.notifications")} aria-expanded={open}>
        <Bell className="h-[18px] w-[18px]" />
        {!seen && items.length > 0 && <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-red-500 ring-2 ring-white" />}
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-2 w-[360px] overflow-hidden rounded-lg border border-line bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
            <p className="text-sm font-semibold text-slate-900">{t("shell.activity")}</p>
            <span className="text-xs text-slate-500">{t("shell.recent", { count: items.length })}</span>
          </div>
          <ul className="max-h-[360px] divide-y divide-slate-100 overflow-y-auto">
            {items.map((n) => {
              const content = (
                <div className="flex gap-3 px-4 py-2.5 hover:bg-slate-50">
                  <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", dot[n.tone ?? "info"])} />
                  <div className="min-w-0 flex-1">
                    <p className={cn("truncate text-[13px] text-slate-800", n.unread ? "font-semibold" : "font-medium")}>{tr(n.title)}</p>
                    <p className="truncate text-xs text-slate-500">{n.detail}</p>
                  </div>
                  <span className="shrink-0 text-[11px] text-slate-400">{tr.message(timeAgo(n.time))}</span>
                </div>
              );
              return <li key={n.id}>{n.href ? <Link href={n.href} onClick={() => setOpen(false)}>{content}</Link> : content}</li>;
            })}
            {!items.length && <li className="px-4 py-8 text-center text-[13px] text-slate-500">{t("shell.caughtUp")}</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

function UserMenu({ user, accountHref, logoutAction }: { user: { name: string; email: string; role: string }; accountHref: string; logoutAction: () => Promise<void> }) {
  const { open, setOpen, ref } = usePopover();
  const tr = useTr();
  const t = useT();
  const initialsText = user.name.split(" ").map((p) => p[0]).slice(0, 2).join("");
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen(!open)} className="ml-1 flex items-center gap-2 rounded-md py-1 pr-1.5 pl-1 hover:bg-slate-100" aria-haspopup="menu" aria-expanded={open}>
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-brand-500 to-brand-950 text-xs font-semibold text-white">{initialsText}</span>
        <span className="hidden text-left leading-tight lg:block">
          <span className="block max-w-[140px] truncate text-[13px] font-medium text-slate-800">{user.name}</span>
          <span className="block max-w-[140px] truncate text-[11.5px] text-slate-500">{tr(user.role)}</span>
        </span>
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-2 w-64 overflow-hidden rounded-lg border border-line bg-white py-1 shadow-xl" role="menu">
          <div className="border-b border-line px-4 py-2.5">
            <p className="text-[13px] font-semibold text-slate-900">{user.name}</p>
            <p className="truncate text-xs text-slate-500">{user.email}</p>
          </div>
          <div className="border-b border-line px-4 py-1.5 md:hidden"><LanguageSwitcher /></div>
          <Link href={accountHref} onClick={() => setOpen(false)} className="flex items-center gap-2 px-4 py-2 text-[13px] text-slate-700 hover:bg-slate-50" role="menuitem"><ShieldCheck className="h-4 w-4 text-slate-400" />{t("shell.accountSecurity")}</Link>
          <Link href="/verify" target="_blank" className="flex items-center gap-2 px-4 py-2 text-[13px] text-slate-700 hover:bg-slate-50" role="menuitem"><BadgeCheck className="h-4 w-4 text-slate-400" />{t("shell.verificationPortal")}</Link>
          <Link href="/docs/api" onClick={() => setOpen(false)} className="flex items-center gap-2 px-4 py-2 text-[13px] text-slate-700 hover:bg-slate-50" role="menuitem"><BookOpen className="h-4 w-4 text-slate-400" />{t("shell.apiReference")}</Link>
          <form action={logoutAction} className="mt-1 border-t border-line pt-1">
            <button className="flex w-full items-center gap-2 px-4 py-2 text-left text-[13px] text-red-600 hover:bg-red-50" role="menuitem"><LogOut className="h-4 w-4" />{t("shell.signOut")}</button>
          </form>
        </div>
      )}
    </div>
  );
}
