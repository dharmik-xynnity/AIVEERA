import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { Archive, CircleCheck, CircleSlash, Info } from "lucide-react";
import { Alert, Badge, PageHeader } from "@/components/ui";
import { ActionButton } from "@/components/ActionButton";
import { requireSuperAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { isSystemPlan, sortPlans } from "@/lib/services/plans";
import type { Plan, PlanStatus } from "@/lib/types";
import { PlanForm } from "../SystemForms";
import { removePlanAction, setPlanListedAction, setPlanStatusAction } from "../actions";
import { CreditPackForm } from "./CreditPackForms";
import { AddPlanButton } from "./PlanAdmin";

export async function generateMetadata() {
  return { title: (await getTr())("Subscription plans") };
}

const GROUPS: { status: PlanStatus; title: string; description: string; icon: typeof Archive }[] = [
  { status: "active", title: "Offered", description: "Shown on the pricing page and in Plan & billing.", icon: CircleCheck },
  { status: "inactive", title: "Not offered", description: "Hidden from new customers. Organizations already on these plans keep them and can renew.", icon: CircleSlash },
  { status: "retired", title: "Removed — kept for current subscribers", description: "Removed while organizations were still on them. They keep the plan until they choose another; nobody else can choose it.", icon: Archive },
];

export default async function PlansPage() {
  const tr = await getTr();
  await requireSuperAdmin();
  const db = await getDb();
  const subscribers = (p: Plan) => db.organizations.filter((o) => o.planId === p.id).length;
  const plans = sortPlans(db.plans);

  const header = (p: Plan) => {
    const on = subscribers(p);
    const system = isSystemPlan(p.id);
    return (
      <div className="-mx-4 -mt-4 mb-1 flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-2.5">
        <Badge tone={p.status === "active" ? "green" : p.status === "inactive" ? "amber" : "slate"} dot>{p.status === "active" ? "Offered" : p.status === "inactive" ? "Not offered" : "Removed"}</Badge>
        {system && <Badge tone="blue">{tr("System plan")}</Badge>}
        {p.status === "active" && !p.listed && <Badge tone="slate">{tr("Hidden from customers")}</Badge>}
        <span className="text-xs text-slate-500">{tr("{0} organizations", on)}</span>
        {/* system plans cannot be deactivated, but can be taken off the pricing page */}
        {system && (
          <span className="ml-auto">
            {p.listed ? (
              <ActionButton action={setPlanListedAction.bind(null, p.id, false)} confirmText={`Hide ${p.name} from the pricing page and Plan & billing? It stays active: you can still assign it to organizations, and organizations on it keep it.`}>{tr("Hide from customers")}</ActionButton>
            ) : (
              <ActionButton action={setPlanListedAction.bind(null, p.id, true)} confirmText={`Show ${p.name} on the pricing page and in Plan & billing again?`}>{tr("Show to customers")}</ActionButton>
            )}
          </span>
        )}
        {!system && (
          <span className="ml-auto flex gap-1.5">
            {p.status === "active" ? (
              <ActionButton action={setPlanStatusAction.bind(null, p.id, "inactive")} confirmText={`Stop offering ${p.name} to new customers? Organizations already on it keep it.`}>{tr("Deactivate")}</ActionButton>
            ) : (
              <ActionButton action={setPlanStatusAction.bind(null, p.id, "active")} confirmText={`Offer ${p.name} to new customers again?`}>{p.status === "retired" ? tr("Restore") : tr("Activate")}</ActionButton>
            )}
            {p.status !== "retired" && (
              <ActionButton
                action={removePlanAction.bind(null, p.id)}
                className="btn-ghost btn-sm text-red-600"
                confirmText={on ? `Remove ${p.name}? ${on} organization${on === 1 ? " is" : "s are"} on it and will keep it; new customers will no longer see it.` : `Delete the ${p.name} plan? Nobody is on it. You can restore it from Deleted items.`}
              >
                {tr("Remove")}
              </ActionButton>
            )}
          </span>
        )}
      </div>
    );
  };

  return (
    <div>
      <PageHeader
        title={tr("Subscription plans")}
        description={tr("Add, deactivate or remove plans, and set their pricing, limits and features. Deactivating or removing a plan only affects new customers: organizations already on it keep it, with its limits and features, and can renew it.")}
        actions={<AddPlanButton />}
      />
      <Alert tone="blue" icon={Info} className="mb-6">
        {tr("Editing a plan's limits or features applies to every organization on it right away. Price changes apply to new purchases; a period already paid for keeps its price. To change an offer only for new customers, add a new plan and deactivate the old one.")}
      </Alert>

      <div className="space-y-8">
        {GROUPS.map((g) => {
          const list = plans.filter((p) => p.status === g.status);
          if (!list.length && g.status !== "active") return null;
          return (
            <section key={g.status}>
              <div className="mb-3 flex items-center gap-2">
                <g.icon className="h-4 w-4 text-slate-400" />
                <h2 className="text-sm font-semibold text-slate-900">{tr(g.title)}</h2>
                <span className="rounded bg-slate-100 px-1.5 text-[11px] text-slate-600 tabular-nums">{list.length}</span>
                <p className="ml-2 hidden text-xs text-slate-500 md:block">{tr(g.description)}</p>
              </div>
              {list.length === 0 ? (
                <p className="card px-5 py-8 text-center text-sm text-slate-500">{tr("No plan is offered. New customers start on Free and cannot upgrade until you activate a plan.")}</p>
              ) : (
                <div className="grid gap-6 lg:grid-cols-2">
                  {list.map((p) => <PlanForm key={`${p.id}:${p.status}`} plan={p} header={header(p)} />)}
                </div>
              )}
            </section>
          );
        })}
      </div>

      <div className="card mt-8">
        <div className="card-header">
          <div>
            <h2 className="card-title">{tr("AI credit top-ups")}</h2>
            <p className="text-xs text-slate-500">{tr("Packs organizations can buy from Plan & billing when they need more AI this month. Top-ups expire at the end of the calendar month. Choose the payment provider under Payments.")}</p>
          </div>
        </div>
        {db.aiCreditPacks.map((p) => (
          <CreditPackForm key={`${p.id}:${p.updatedAt}`} pack={{ id: p.id, name: p.name, credits: p.credits, priceUsd: p.priceUsd, active: p.active, sold: db.aiCreditPurchases.filter((x) => x.packId === p.id).length }} />
        ))}
        <CreditPackForm pack={null} />
      </div>
      <p className="mt-4 text-xs text-slate-500">{tr("Deleted plans can be restored from {0}.", <Link key="d" href="/admin/deleted?type=plans" className="link">{tr("Deleted items")}</Link>)}</p>
    </div>
  );
}
