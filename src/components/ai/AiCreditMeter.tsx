import { useTr } from "#tr";
import { Sparkles } from "lucide-react";
import type { AiAllowance } from "@/lib/ai/credits";
import { cn } from "@/lib/utils";

/** Monthly AI credit usage for an organization (billing page and admin organization page). */
export function AiCreditMeter({ allowance, prices = [], className, title = "AI credits this month" }: {
  allowance: AiAllowance;
  /** credits per action, from the agents' configuration */
  prices?: { label: string; credits: number }[];
  className?: string;
  title?: string;
}) {
  const tr = useTr();
  const { limit, used, planCredits, extraCredits, resetsAt } = allowance;
  const unlimited = limit < 0;
  const pct = unlimited || limit === 0 ? 0 : Math.min(100, Math.round((used / limit) * 100));
  const resets = new Date(resetsAt).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
  return (
    <div className={cn("card mb-6 p-5", className)}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-sm font-semibold text-slate-900"><Sparkles className="h-4 w-4 text-violet-600" /> {tr(title)}</p>
          <p className="mt-0.5 text-xs text-slate-500">
            {unlimited ? tr("Unlimited on your plan (fair use).") : limit === 0 ? tr("AI features aren't included in this plan.") : tr("{0} included in the plan{1}{2} · resets on {3}", planCredits.toLocaleString("en-US"), extraCredits ? tr(" + {0} extra", extraCredits.toLocaleString("en-US")) : "", allowance.purchasedCredits ? tr(" + {0} from top-ups", allowance.purchasedCredits.toLocaleString("en-US")) : "", resets)}
          </p>
        </div>
        <p className="text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
          {used.toLocaleString("en-US")}<span className="text-base font-normal text-slate-400"> / {unlimited ? "∞" : limit.toLocaleString("en-US")}</span>
        </p>
      </div>
      {!unlimited && limit > 0 && (
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={tr("AI credits used")}>
          <div className={cn("h-full rounded-full transition-all", pct >= 90 ? "bg-red-500" : pct >= 70 ? "bg-amber-500" : "bg-violet-500")} style={{ width: `${pct}%` }} />
        </div>
      )}
      {prices.length > 0 && (
        <p className="mt-3 text-[11px] text-slate-500">{tr("Credits per action: {0}", prices.map((p) => `${p.label} ${p.credits}`).join(" · "))}</p>
      )}
    </div>
  );
}
