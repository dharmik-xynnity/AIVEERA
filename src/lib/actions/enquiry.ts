"use server";

import { revalidatePath } from "next/cache";
import { getSession } from "@/lib/auth/session";
import { getClientInfo, rateLimit } from "@/lib/security";
import { createEnquiry, enquirySchema } from "@/lib/services/enquiries";
import type { ActionState } from "@/components/ui/client";

export async function submitEnterpriseEnquiryAction(_: ActionState, form: FormData): Promise<ActionState> {
  const client = await getClientInfo();
  if (!(await rateLimit(`enquiry:${client.ip}`, 3, 10 * 60_000)).allowed) {
    return { error: "Too many enquiries from your network. Please try again later." };
  }

  const parsed = enquirySchema.safeParse({
    name: form.get("name"),
    workEmail: form.get("workEmail"),
    organizationName: form.get("organizationName"),
    expectedCertsPerMonth: form.get("expectedCertsPerMonth") || 0,
    seats: form.get("seats") || 1,
    message: form.get("message") ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form fields." };

  const session = await getSession();
  await createEnquiry(parsed.data, {
    organizationId: session?.org?.id ?? null,
    userId: session?.user?.id ?? null,
  });

  revalidatePath("/admin/enquiries");
  revalidatePath("/admin", "layout");
  return { ok: true, message: "Thank you! Your Enterprise enquiry has been sent to our sales team." };
}
