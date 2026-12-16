import Link from "next/link";
import { ActionButton } from "@/components/ActionButton";
import { Badge, PageHeader } from "@/components/ui";
import { requireSuperAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { getTr } from "@/lib/i18n/server";
import { listEnquiries } from "@/lib/services/enquiries";
import { formatDateTime } from "@/lib/utils";
import { setEnquiryStatusAction, upgradeFromEnquiryAction } from "../actions";

export async function generateMetadata() {
    return { title: (await getTr())("Enterprise enquiries") };
}

const TONE = { new: "amber", contacted: "blue", converted: "green", closed: "slate" } as const;

export default async function AdminEnquiriesPage() {
    const tr = await getTr();
    await requireSuperAdmin();
    const [enquiries, db] = await Promise.all([listEnquiries(), getDb()]);
    const orgById = new Map(db.organizations.map((o) => [o.id, o]));

    return (
        <div>
            <PageHeader
                title={tr("Enterprise enquiries")}
                description={tr("Sales requests submitted from the pricing page and organization billing console.")}
            />
            <div className="card overflow-hidden">
                <table className="table">
                    <thead>
                        <tr>
                            <th>{tr("Contact")}</th>
                            <th>{tr("Organization")}</th>
                            <th>{tr("Volume")}</th>
                            <th>{tr("Message")}</th>
                            <th>{tr("Status")}</th>
                            <th>{tr("Submitted")}</th>
                            <th />
                        </tr>
                    </thead>
                    <tbody>
                        {enquiries.map((e) => {
                            const org = e.organizationId ? orgById.get(e.organizationId) : null;
                            const canUpgrade = org && org.planId !== "enterprise";
                            return (
                                <tr key={e.id}>
                                    <td>
                                        <p className="font-medium text-slate-900">{e.name}</p>
                                        <p className="text-xs text-slate-500">{e.workEmail}</p>
                                    </td>
                                    <td>
                                        {org ? (
                                            <Link href={`/admin/organizations/${org.id}`} className="link font-medium">
                                                {org.name}
                                            </Link>
                                        ) : (
                                            <span>{e.organizationName}</span>
                                        )}
                                        {org && <p className="text-xs text-slate-500">{tr("Plan: {0}", org.planId)}</p>}
                                    </td>
                                    <td className="text-xs text-slate-600 tabular-nums">
                                        <p>{tr("{0} certs/mo", e.expectedCertsPerMonth.toLocaleString("en-US"))}</p>
                                        <p>{tr("{0} seats", e.seats.toLocaleString("en-US"))}</p>
                                    </td>
                                    <td className="wrap max-w-[260px] text-xs text-slate-600">{e.message || "—"}</td>
                                    <td><Badge tone={TONE[e.status]}>{tr(e.status)}</Badge></td>
                                    <td className="text-xs text-slate-500">{formatDateTime(e.createdAt)}</td>
                                    <td className="text-right">
                                        <div className="flex justify-end gap-1.5">
                                            {canUpgrade && (
                                                <ActionButton
                                                    className="btn-primary btn-sm"
                                                    action={upgradeFromEnquiryAction.bind(null, e.id, org.id)}
                                                    confirmText={`Upgrade ${org.name} to Enterprise?`}
                                                >
                                                    {tr("Upgrade to Enterprise")}
                                                </ActionButton>
                                            )}
                                            {e.status === "new" && (
                                                <ActionButton className="btn-secondary btn-sm" action={setEnquiryStatusAction.bind(null, e.id, "contacted")}>
                                                    {tr("Mark contacted")}
                                                </ActionButton>
                                            )}
                                            {e.status !== "closed" && e.status !== "converted" && (
                                                <ActionButton className="btn-ghost btn-sm" action={setEnquiryStatusAction.bind(null, e.id, "closed")}>
                                                    {tr("Close")}
                                                </ActionButton>
                                            )}
                                        </div>
                                    </td>
                                </tr>
                            );
                        })}
                        {!enquiries.length && (
                            <tr>
                                <td colSpan={7} className="py-10 text-center text-slate-500">
                                    {tr("No Enterprise enquiries yet.")}
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
}