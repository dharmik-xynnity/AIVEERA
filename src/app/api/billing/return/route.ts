import { NextResponse, type NextRequest } from "next/server";
import { assertOrgPermission } from "@/lib/auth/session";
import { applyReturn } from "@/lib/services/billing";
import { appUrl } from "@/lib/utils";

/** Where Stripe Checkout sends the customer after paying. */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("session_id") ?? "";
  let received = /^cs_\w+$/.test(id);
  try {
    const s = await assertOrgPermission("billing.manage");
    if (received) received = await applyReturn(id, s.org.id);
  } catch (error) {
    if ((error as { code?: string }).code === "resource_missing") received = false;
    else console.error("[billing] return", error); // the webhook applies the payment
  }
  return NextResponse.redirect(`${appUrl()}/app/settings/billing${received ? "?checkout=success" : ""}`);
}
