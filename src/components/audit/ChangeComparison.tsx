import { useTr } from "#tr";
import Link from "next/link";
import { ArrowRight, Minus, Plus } from "lucide-react";
import { describeValue, diffAudit, wordDiff, type DiffRow } from "@/lib/audit-diff";
import { cn } from "@/lib/utils";

const KIND_STYLE: Record<DiffRow["kind"], { bar: string; label: string; chip: string }> = {
  changed: { bar: "bg-amber-400", label: "Changed", chip: "bg-amber-50 text-amber-800 ring-amber-600/20" },
  added: { bar: "bg-emerald-500", label: "Added", chip: "bg-emerald-50 text-emerald-700 ring-emerald-600/20" },
  removed: { bar: "bg-red-500", label: "Removed", chip: "bg-red-50 text-red-700 ring-red-600/20" },
  unchanged: { bar: "bg-slate-200", label: "Unchanged", chip: "bg-slate-100 text-slate-500 ring-slate-500/10" },
};

function isLongText(v: unknown) {
  return typeof v === "string" && !v.startsWith("data:") && !v.startsWith("image:") && (v.length > 36 || /\n/.test(v));
}

function Plain({ value, muted }: { value: unknown; muted?: boolean }) {
  const tr = useTr();
  if (typeof value === "string" && value.startsWith("image:")) {
    const [, size, hash] = value.split(":");
    return <span className="text-slate-700">{tr("Image · {0} {1}", size, <span className="text-slate-400">#{hash}</span>)}</span>;
  }
  const d = describeValue(value);
  if (d.kind === "empty") return <span className="text-slate-400 italic">empty</span>;
  if (d.kind === "color")
    return (
      <span className="inline-flex items-center gap-1.5">
        <span className="h-3.5 w-3.5 rounded ring-1 ring-slate-900/15" style={{ background: d.text }} />
        <span className="mono">{d.text}</span>
      </span>
    );
  if (d.kind === "bool") return <span className={cn("font-medium", value ? "text-emerald-700" : "text-slate-500")}>{d.text}</span>;
  if (d.kind === "json") return <code className="mono text-[11.5px] break-all text-slate-600">{d.text}</code>;
  return <span className={cn("break-words whitespace-pre-wrap", muted && "text-slate-500")}>{d.text}</span>;
}

function ValueCell({ row, side }: { row: DiffRow; side: "before" | "after" }) {
  const value = side === "before" ? row.before : row.after;
  if (row.listAdded || row.listRemoved) {
    const kept = row.listKept ?? [];
    const delta = side === "before" ? row.listRemoved ?? [] : row.listAdded ?? [];
    if (!kept.length && !delta.length) return <span className="text-slate-400 italic">none</span>;
    return (
      <div className="flex flex-wrap gap-1">
        {kept.map((x) => <span key={`k${x}`} className="badge bg-slate-100 text-slate-600 ring-slate-500/10">{x}</span>)}
        {delta.map((x) =>
          side === "before" ? (
            <span key={`d${x}`} className="badge bg-red-50 text-red-700 line-through ring-red-600/20"><Minus className="h-3 w-3" />{x}</span>
          ) : (
            <span key={`a${x}`} className="badge bg-emerald-50 text-emerald-700 ring-emerald-600/20"><Plus className="h-3 w-3" />{x}</span>
          ),
        )}
      </div>
    );
  }
  if (row.kind === "changed" && isLongText(row.before) && isLongText(row.after)) {
    const parts = wordDiff(String(row.before), String(row.after));
    return (
      <p className="leading-relaxed break-words whitespace-pre-wrap">
        {parts.map((p, i) =>
          p.type === "same" ? (
            <span key={i}>{p.text}</span>
          ) : p.type === "del" && side === "before" ? (
            <del key={i} className="rounded-sm bg-red-100 text-red-800 decoration-red-400">{p.text}</del>
          ) : p.type === "add" && side === "after" ? (
            <ins key={i} className="rounded-sm bg-emerald-100 text-emerald-900 no-underline">{p.text}</ins>
          ) : null,
        )}
      </p>
    );
  }
  const highlight = row.kind === "changed" || (row.kind === "removed" && side === "before") || (row.kind === "added" && side === "after");
  return (
    <span className={cn("inline-block max-w-full rounded px-1 -mx-1", highlight && side === "before" && "bg-red-50", highlight && side === "after" && "bg-emerald-50")}>
      <Plain value={value} muted={row.kind === "unchanged"} />
    </span>
  );
}

/** Side-by-side Before / After comparison of an audit record. */
export function ChangeComparison({ before, after, showUnchanged, toggleHref }: { before: unknown; after: unknown; showUnchanged: boolean; toggleHref: string }) {
  const tr = useTr();
  const rows = diffAudit(before, after);
  const visible = showUnchanged ? rows : rows.filter((r) => r.kind !== "unchanged");
  const unchanged = rows.filter((r) => r.kind === "unchanged").length;
  const counts = { changed: 0, added: 0, removed: 0 } as Record<string, number>;
  for (const r of rows) if (r.kind !== "unchanged") counts[r.kind]++;

  if (!rows.length) return <p className="rounded-lg border border-dashed border-line px-4 py-6 text-center text-[13px] text-slate-500">{tr("This event did not modify any recorded fields.")}</p>;

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
        {counts.changed > 0 && <span className={cn("badge", KIND_STYLE.changed.chip)}>{tr("{0} changed", counts.changed)}</span>}
        {counts.added > 0 && <span className={cn("badge", KIND_STYLE.added.chip)}>{tr("{0} added", counts.added)}</span>}
        {counts.removed > 0 && <span className={cn("badge", KIND_STYLE.removed.chip)}>{tr("{0} removed", counts.removed)}</span>}
        {unchanged > 0 && (
          <Link href={toggleHref} className="ml-auto font-medium text-brand-700 hover:underline">
            {showUnchanged ? tr("Hide unchanged fields") : tr("Show {0} unchanged field{1}", unchanged, unchanged > 1 ? "s" : "")}
          </Link>
        )}
      </div>
      <div className="overflow-hidden rounded-lg border border-line">
        <table className="w-full table-fixed border-collapse text-[13px]">
          <colgroup>
            <col className="w-[30%]" />
            <col className="w-[35%]" />
            <col className="w-[35%]" />
          </colgroup>
          <thead>
            <tr className="bg-slate-50 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
              <th className="border-b border-line px-3 py-2 text-left">{tr("Field")}</th>
              <th className="border-b border-l border-line px-3 py-2 text-left">{tr("Before")}</th>
              <th className="border-b border-l border-line px-3 py-2 text-left">{tr("After")}</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r, i) => {
              const header = r.group !== (visible[i - 1]?.group ?? "") && r.group;
              return [
                header ? (
                  <tr key={`g-${r.key}`}>
                    <td colSpan={3} className="border-b border-line bg-slate-50/70 px-3 py-1.5 text-[11.5px] font-semibold text-slate-600">{r.group}</td>
                  </tr>
                ) : null,
                <tr key={r.key} className="align-top">
                  <td className="relative border-b border-slate-100 py-2 pr-3 pl-4">
                    <span className={cn("absolute inset-y-1 left-0 w-[3px] rounded-r", KIND_STYLE[r.kind].bar)} />
                    <p className="font-medium text-slate-800">{tr(r.label)}</p>
                    <p className="mt-0.5 text-[11px] text-slate-400">{tr(KIND_STYLE[r.kind].label)}</p>
                  </td>
                  <td className="border-b border-l border-slate-100 px-3 py-2 text-slate-700">
                    <ValueCell row={r} side="before" />
                  </td>
                  <td className="border-b border-l border-slate-100 px-3 py-2 text-slate-900">
                    <div className="flex items-start gap-1.5">
                      <ArrowRight className="mt-0.5 hidden h-3.5 w-3.5 shrink-0 text-slate-300 xl:block" />
                      <div className="min-w-0 flex-1"><ValueCell row={r} side="after" /></div>
                    </div>
                  </td>
                </tr>,
              ];
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function changeSummary(before: unknown, after: unknown) {
  const rows = diffAudit(before, after).filter((r) => r.kind !== "unchanged");
  return {
    total: rows.length,
    changed: rows.filter((r) => r.kind === "changed").length,
    added: rows.filter((r) => r.kind === "added").length,
    removed: rows.filter((r) => r.kind === "removed").length,
    fields: rows.slice(0, 3).map((r) => r.label),
  };
}
