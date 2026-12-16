import { getTr } from "@/lib/i18n/server";
import { PageHeader } from "@/components/ui";
import { requireSuperAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { listCoupons } from "@/lib/services/ledger";
import { CouponForm, CouponList } from "./CouponForms";

export async function generateMetadata() {
  return { title: (await getTr())("Coupons") };
}

export default async function CouponsPage() {
  const tr = await getTr();
  await requireSuperAdmin();
  const [coupons, db] = await Promise.all([listCoupons(), getDb()]);
  const plans = db.plans.filter((p) => p.priceMonthly || p.priceYearly).map((p) => ({ id: p.id, name: p.status === "active" ? p.name : `${p.name} (not offered)` }));
  return (
    <div>
      <PageHeader title={tr("Coupons")} description={tr("Discount codes customers enter when they pay, with Stripe or Razorpay. Each code is checked and counted here.")} />
      <CouponList coupons={coupons} plans={plans} />
      <CouponForm plans={plans} />
    </div>
  );
}
