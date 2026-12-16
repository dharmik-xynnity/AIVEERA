import { useTr } from "#tr";
import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { AuditExplainButton, AuditSummaryPanel } from "@/components/ai/AiPanels";
import {
  ArrowUpRight, Download, ExternalLink, FileDiff, History, Lock, Monitor, Search, ShieldAlert, SlidersHorizontal, Users, X,
} from "lucide-react";
import { Badge, EmptyState, Pagination } from "@/components/ui";
import type { AuditLog } from "@/lib/types";
import { AUDIT_ACTION_LABELS } from "@/lib/services/audit";
import {
  AUDIT_CATEGORIES, auditFiltersFromParams, entityHref, entityName, isSecurityEvent, parseUserAgent,
} from "@/lib/services/audit-query";
import { auditActors, auditEvent, auditLogs, auditSummary, type LogScope } from "@/lib/db/logs";
import { cn, formatDateTime, timeAgo } from "@/lib/utils";
import { ChangeComparison, changeSummary } from "./ChangeComparison";

const PAGE_SIZE = 25;

function tone(action: string) {
  if (/revoked|suspended|failed|rejected|removed|deleted|disabled/.test(action)) return "red" as const;
  if (/issued|verified|created|registered|enabled|activated|invited/.test(action)) return "green" as const;
  if (/replaced|updated|changed|reset/.test(action)) return "amber" as const;
  return "slate" as const;
}

function Avatar({ name }: { name: string | null }) {
  const n = name ?? "System";
  return (
    <span className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold", name ? "bg-brand-100 text-brand-800" : "bg-slate-200 text-slate-600")}>
      {n.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase()}
    </span>
  );
}

export async function AuditLogView({ logScope, sp, basePath, scope, orgNames, ai = false }: {
  /** organization whose events are shown; null = the whole platform */
  logScope: LogScope;
  sp: Record<string, string>;
  basePath: string;
  scope: "org" | "admin";
  orgNames?: Map<string, string>;
  /** AI explanations (Admin → AI configuration) */
  ai?: boolean;
}) {
  const tr = await getTr();
  const f = auditFiltersFromParams(sp);
  const [summary, actors, selected] = await Promise.all([auditSummary(logScope, f), auditActors(logScope), sp.event ? auditEvent(logScope, sp.event) : null]);
  const pages = Math.max(1, Math.ceil(summary.total / PAGE_SIZE));
  const current = Math.min(pages, Math.max(1, Number(sp.page ?? 1) || 1));
  const page = { items: await auditLogs(logScope, f, { limit: PAGE_SIZE, offset: (current - 1) * PAGE_SIZE }), page: current, pages, total: summary.total };
  const qs = (over: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...sp, ...over })) if (v !== undefined && v !== "") p.set(k, String(v));
    const s = p.toString();
    return s ? `${basePath}?${s}` : basePath;
  };
  const activeFilters = [f.q, f.category, f.actor, f.entity, f.from, f.to, f.changes, f.security].filter(Boolean).length;
  const exportHref = `/api/audit/export?${new URLSearchParams(Object.entries(sp).filter(([k]) => !["event", "page", "all", "view"].includes(k))).toString()}`;

  return (
    <div>
      {ai && <AuditSummaryPanel scope={scope} sp={sp} />}
      {/* KPIs */}
      <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: tr("Events"), value: summary.total, icon: History, hint: activeFilters ? tr("matching current filters") : tr("all recorded events"), href: undefined },
          { label: tr("With field changes"), value: summary.changed, icon: FileDiff, hint: tr("before / after recorded"), href: qs({ changes: f.changes ? undefined : "1", page: undefined, event: undefined }) },
          { label: tr("Security-relevant"), value: summary.security, icon: ShieldAlert, hint: tr("auth, revocations, keys, policy"), href: qs({ security: f.security ? undefined : "1", page: undefined, event: undefined }) },
          { label: tr("Actors"), value: summary.actors, icon: Users, hint: tr("people & systems involved"), href: undefined },
        ].map((k) => {
          const inner = (
            <>
              <div className="flex items-center justify-between">
                <p className="text-[12.5px] font-medium text-slate-500">{tr(k.label)}</p>
                <k.icon className="h-4 w-4 text-slate-400" />
              </div>
              <p className="mt-1 text-xl font-semibold text-slate-900 tabular-nums">{k.value.toLocaleString("en-US")}</p>
              <p className="text-xs text-slate-500">{tr(k.hint)}</p>
            </>
          );
          const active = (k.label === tr("With field changes") && f.changes) || (k.label === tr("Security-relevant") && f.security);
          return k.href ? (
            <Link key={k.label} href={k.href} className={cn("card px-4 py-3 transition hover:border-brand-300", active && "border-brand-400 ring-2 ring-brand-500/15")}>{inner}</Link>
          ) : (
            <div key={k.label} className="card px-4 py-3">{inner}</div>
          );
        })}
      </div>

      <div className="card overflow-hidden">
        <form className="toolbar" action={basePath}>
          {f.entity && <input type="hidden" name="entity" value={f.entity} />}
          {f.changes && <input type="hidden" name="changes" value="1" />}
          {f.security && <input type="hidden" name="security" value="1" />}
          <div className="relative min-w-[220px] flex-1 lg:max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input name="q" defaultValue={f.q} className="input pl-8" placeholder={tr("Search actor, certificate ID, value, IP…")} />
          </div>
          <select name="category" defaultValue={f.category ?? ""} className="input w-auto" aria-label={tr("Event category")}>
            <option value="">{tr("All categories")}</option>
            {AUDIT_CATEGORIES.map((c) => <option key={c.key} value={c.key}>{tr(c.label)}</option>)}
          </select>
          <select name="actor" defaultValue={f.actor ?? ""} className="input w-auto max-w-[200px]" aria-label={tr("Actor")}>
            <option value="">{tr("All actors")}</option>
            {actors.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
          <details className="relative">
            <summary className="btn-secondary list-none [&::-webkit-details-marker]:hidden">
              <SlidersHorizontal className="h-4 w-4" />{" "}{tr("Date range")}
              {(f.from || f.to) && <span className="rounded bg-brand-600 px-1 text-[10px] text-white">1</span>}
            </summary>
            <div className="absolute left-0 z-20 mt-2 grid w-[300px] grid-cols-2 gap-3 rounded-lg border border-line bg-white p-3 shadow-xl">
              <div><label className="label">{tr("From")}</label><input type="date" name="from" defaultValue={f.from} className="input" /></div>
              <div><label className="label">{tr("To")}</label><input type="date" name="to" defaultValue={f.to} className="input" /></div>
              <button className="btn-primary col-span-2">{tr("Apply range")}</button>
            </div>
          </details>
          <button className="btn-secondary">{tr("Apply")}</button>
          {activeFilters > 0 && <Link href={basePath} className="btn-ghost">{tr("Reset")}</Link>}
          <a href={exportHref} className="btn-secondary ml-auto"><Download className="h-4 w-4" />{" "}{tr("Export CSV")}</a>
        </form>
        {(f.entity || f.changes || f.security) && (<div className="flex flex-wrap items-center gap-1.5 border-b border-line bg-slate-50/60 px-4 py-2 text-xs">
            <span className="text-slate-500">{tr("Showing:")}</span>
            {f.entity && <Link href={qs({ entity: undefined, page: undefined, event: undefined })} className="badge bg-white text-slate-700 ring-line-strong">{tr("History of {0}", entityName(page.items.find((l) => l.entityId === f.entity) ?? ({ entityId: f.entity } as AuditLog)))}{" "}<X className="h-3 w-3" /></Link>}
            {f.changes && <Link href={qs({ changes: undefined, page: undefined, event: undefined })} className="badge bg-white text-slate-700 ring-line-strong">{tr("Events with field changes")}{" "}<X className="h-3 w-3" /></Link>}
            {f.security && <Link href={qs({ security: undefined, page: undefined, event: undefined })} className="badge bg-white text-slate-700 ring-line-strong">{tr("Security-relevant")}{" "}<X className="h-3 w-3" /></Link>}
          </div>)}

        {page.items.length === 0 ? (<EmptyState icon={History} title={tr("No audit events match")} description={tr("Adjust the search, category, actor or date range.")} />) : (<div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{tr("Time")}</th>
                  <th>{tr("Actor")}</th>
                  <th>{tr("Event")}</th>
                  <th>{tr("Target")}</th>
                  {orgNames && <th>{tr("Organization")}</th>}
                  <th>{tr("Changes")}</th>
                  <th className="hidden xl:table-cell">{tr("IP address")}</th>
                  <th className="w-10"><span className="sr-only">{tr("Open")}</span></th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((l) => {
                  const sum = changeSummary(l.previousValue, l.newValue);
                  const href = qs({ event: l.id, all: undefined, view: undefined });
                  const isSel = selected?.log.id === l.id;
                  return (
                    <tr key={l.id} className={cn(isSel && "[&>td]:bg-brand-50/70")}>
                      <td className="tabular-nums">
                        <p className="text-slate-800">{formatDateTime(l.createdAt).split(" · ")[0]}</p>
                        <p className="text-xs text-slate-500">{tr("{0} UTC", l.createdAt.slice(11, 19))}</p>
                      </td>
                      <td>
                        <div className="flex items-center gap-2">
                          <Avatar name={l.userName} />
                          <span className="max-w-[150px] truncate">{l.userName ?? <span className="text-slate-400">{tr("System / public")}</span>}</span>
                        </div>
                      </td>
                      <td>
                        <Link href={href} className="inline-flex items-center gap-1.5">
                          <Badge tone={tone(l.action)}>{tr(AUDIT_ACTION_LABELS[l.action]) ?? l.action}</Badge>
                          {isSecurityEvent(l.action) && <Lock className="h-3 w-3 text-slate-400" aria-label={tr("Security-relevant")} />}
                        </Link>
                      </td>
                      <td>
                        <p className="max-w-[200px] truncate text-slate-800">{entityName(l)}</p>
                        <p className="text-xs text-slate-500 capitalize">{tr(l.entityType.replace(/_/g, " "))}</p>
                      </td>
                      {orgNames && <td className="max-w-[160px] truncate text-slate-600">{l.organizationId ? orgNames.get(l.organizationId) ?? "—" : tr("Platform")}</td>}
                      <td>
                        {sum.total > 0 ? (<Link href={href} className="group inline-flex items-center gap-2">
                            <span className="inline-flex overflow-hidden rounded-md ring-1 ring-line">
                              {sum.changed > 0 && <span className="bg-amber-50 px-1.5 text-[11px] font-semibold text-amber-800 tabular-nums">~{sum.changed}</span>}
                              {sum.added > 0 && <span className="bg-emerald-50 px-1.5 text-[11px] font-semibold text-emerald-700 tabular-nums">+{sum.added}</span>}
                              {sum.removed > 0 && <span className="bg-red-50 px-1.5 text-[11px] font-semibold text-red-700 tabular-nums">−{sum.removed}</span>}
                            </span>
                            <span className="max-w-[160px] truncate text-xs text-slate-500 group-hover:text-brand-700">{sum.fields.join(", ")}</span>
                          </Link>) : (<span className="text-xs text-slate-400">—</span>)}
                      </td>
                      <td className="mono hidden text-xs text-slate-500 xl:table-cell">{l.ipAddress ?? "—"}</td>
                      <td className="text-right">
                        <Link href={href} className="btn-icon h-7 w-7" aria-label={tr("Open event details")} title={tr("Open event details")}>
                          <ArrowUpRight className="h-4 w-4" />
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>)}
        <Pagination page={page.page} pages={page.pages} total={page.total} pageSize={PAGE_SIZE} makeHref={(p) => qs({ page: p, event: undefined })} />
      </div>

      {selected && <EventDrawer event={selected} sp={sp} qs={qs} scope={scope} orgNames={orgNames} ai={ai} />}
    </div>
  );
}

function EventDrawer({ event, sp, qs, scope, orgNames, ai }: {
  event: NonNullable<Awaited<ReturnType<typeof auditEvent>>>;
  sp: Record<string, string>;
  qs: (o: Record<string, string | number | undefined>) => string;
  scope: "org" | "admin";
  orgNames?: Map<string, string>;
  ai: boolean;
}) {
  const tr = useTr();
  const { log, newer, older, related } = event;
  const close = qs({ event: undefined, all: undefined, view: undefined });
  const view = sp.view === "json" ? "json" : "compare";
  const link = entityHref(log, scope);
  const meta: [string, React.ReactNode][] = [
    ["When", <span key="w">{formatDateTime(log.createdAt)} <span className="text-slate-400">· {tr.message(timeAgo(log.createdAt))}</span></span>],
    ["Actor", log.userName ?? tr("System / public")],
    ["Target", <span key="t" className="inline-flex items-center gap-1">{entityName(log)} <span className="text-slate-400 capitalize">({log.entityType.replace(/_/g, " ")})</span>{link && <Link href={link} className="link inline-flex items-center"><ExternalLink className="h-3.5 w-3.5" /></Link>}</span>],
    ...(orgNames ? [["Organization", log.organizationId ? orgNames.get(log.organizationId) ?? log.organizationId : "Platform"] as [string, React.ReactNode]] : []),
    ["IP address", <span key="ip" className="mono">{log.ipAddress ?? "—"}</span>],
    ["Client", <span key="ua" className="inline-flex items-center gap-1.5"><Monitor className="h-3.5 w-3.5 text-slate-400" />{parseUserAgent(log.userAgent)}</span>],
    ["Event ID", <span key="id" className="mono">{log.id}</span>],
  ];

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <Link href={close} aria-label={tr("Close event details")} className="absolute inset-0 bg-slate-900/30 backdrop-blur-[1px]" scroll={false} />
      <aside className="relative flex h-full w-full max-w-[760px] flex-col border-l border-line bg-white shadow-2xl" role="dialog" aria-label={tr("Audit event details")}>
        <header className="flex items-start gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={tone(log.action)}>{tr(AUDIT_ACTION_LABELS[log.action]) ?? log.action}</Badge>
              {isSecurityEvent(log.action) && <Badge tone="slate"><Lock className="h-3 w-3" />{tr("Security-relevant")}</Badge>}
              <code className="mono text-[11px] text-slate-400">{log.action}</code>
            </div>
            <h2 className="mt-1.5 truncate text-base font-semibold text-slate-900">{entityName(log)}</h2>
          </div>
          <div className="flex items-center gap-1">
            {newer && <Link href={qs({ event: newer, all: undefined, view: undefined })} className="btn-secondary btn-sm" scroll={false}>{tr("Newer")}</Link>}
            {older && <Link href={qs({ event: older, all: undefined, view: undefined })} className="btn-secondary btn-sm" scroll={false}>{tr("Older")}</Link>}
            <Link href={close} className="btn-icon" aria-label={tr("Close")} scroll={false}><X className="h-4 w-4" /></Link>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto">
          <dl className="grid gap-x-6 gap-y-3 border-b border-line px-5 py-4 sm:grid-cols-2">
            {meta.map(([k, v]) => (
              <div key={k} className="min-w-0">
                <dt className="text-[11.5px] font-medium text-slate-500">{tr(k)}</dt>
                <dd className="mt-0.5 truncate text-[13px] text-slate-900">{v}</dd>
              </div>
            ))}
          </dl>

          {ai && <AuditExplainButton key={log.id} eventId={log.id} scope={scope} />}

          <section className="px-5 py-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">{tr("Changes")}</h3>
              <div className="flex rounded-md bg-slate-100 p-0.5 text-xs font-medium">
                <Link href={qs({ view: undefined })} scroll={false} className={cn("rounded px-2.5 py-1", view === "compare" ? "bg-white text-slate-900 shadow-sm" : "text-slate-500")}>{tr("Compare")}</Link>
                <Link href={qs({ view: "json" })} scroll={false} className={cn("rounded px-2.5 py-1", view === "json" ? "bg-white text-slate-900 shadow-sm" : "text-slate-500")}>{tr("Raw JSON")}</Link>
              </div>
            </div>
            {view === "compare" ? (<ChangeComparison before={log.previousValue} after={log.newValue} showUnchanged={sp.all === "1"} toggleHref={qs({ all: sp.all === "1" ? undefined : "1" })} />) : (<div className="grid gap-3 md:grid-cols-2">
                {([["Before", log.previousValue], ["After", log.newValue]] as const).map(([k, v]) => (
                  <div key={k} className="min-w-0">
                    <p className="eyebrow mb-1">{tr(k)}</p>
                    <pre className="max-h-[420px] overflow-auto rounded-lg border border-line bg-slate-50 p-3 font-mono text-[11.5px] leading-relaxed text-slate-700">{v == null ? "null" : JSON.stringify(v, null, 2)}</pre>
                  </div>
                ))}
              </div>)}
          </section>

          {log.metadata && Object.keys(log.metadata).length > 0 && (<section className="border-t border-line px-5 py-4">
              <h3 className="mb-2 text-sm font-semibold text-slate-900">{tr("Context")}</h3>
              <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
                {Object.entries(log.metadata).map(([k, v]) => (
                  <div key={k} className="min-w-0">
                    <dt className="text-[11.5px] font-medium text-slate-500 capitalize">{k.replace(/([A-Z])/g, " $1")}</dt>
                    <dd className="mt-0.5 truncate text-[13px] text-slate-800">{typeof v === "object" ? JSON.stringify(v) : String(v)}</dd>
                  </div>
                ))}
              </dl>
            </section>)}

          {log.entityId && (<section className="border-t border-line px-5 py-4">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">{tr("History of this {0}", log.entityType.replace(/_/g, " "))}</h3>
                <Link href={qs({ entity: log.entityId, event: undefined, page: undefined, all: undefined, view: undefined })} className="link text-xs">{tr("View full history →")}</Link>
              </div>
              {related.length ? (<ol className="relative space-y-0 border-l border-line pl-4">
                  {related.map((r) => (
                    <li key={r.id} className="relative py-1.5">
                      <span className="absolute top-3 -left-[21px] h-2 w-2 rounded-full bg-slate-300 ring-4 ring-white" />
                      <Link href={qs({ event: r.id, all: undefined, view: undefined })} scroll={false} className="flex items-center gap-2 text-[13px] hover:text-brand-700">
                        <span className="font-medium">{tr(AUDIT_ACTION_LABELS[r.action]) ?? r.action}</span>
                        <span className="text-slate-400">·</span>
                        <span className="text-slate-500">{r.userName ?? tr("System")}</span>
                        <span className="ml-auto text-xs text-slate-400 tabular-nums">{formatDateTime(r.createdAt)}</span>
                      </Link>
                    </li>
                  ))}
                </ol>) : (<p className="text-[13px] text-slate-500">{tr("No other events recorded for this item.")}</p>)}
            </section>)}
        </div>
        <footer className="flex items-center gap-2 border-t border-line bg-slate-50/70 px-5 py-2.5 text-xs text-slate-500">
          <Lock className="h-3.5 w-3.5" />{" "}{tr("Audit records are append-only and cannot be edited or deleted.")}
        </footer>
      </aside>
    </div>
  );
}
