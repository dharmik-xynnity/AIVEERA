"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertSuperAdmin } from "@/lib/auth/session";
import { mutate } from "@/lib/db/store";
import { actorContext, recordAudit } from "@/lib/services/audit";
import type { ActionState } from "@/components/ui/client";

async function admin() {
  const s = await assertSuperAdmin();
  return { ...(await actorContext(s.user)), organizationId: null };
}

function refresh() {
  revalidatePath("/admin/countries");
  revalidatePath("/register");
  revalidatePath("/app/settings");
}

const countrySchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "Use the two-letter ISO code, e.g. US"),
  name: z.string().trim().min(2, "Enter the country name").max(80),
});

/** Adds a country, or renames an existing one (the code never changes, so organizations keep their country). */
export async function saveCountryAction(existingCode: string | null, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const ctx = await admin();
    const parsed = countrySchema.safeParse({ code: existingCode ?? fd.get("code"), name: fd.get("name") });
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid country." };
    const { code, name } = parsed.data;
    return await mutate((db): ActionState => {
      const current = db.countries.find((c) => c.code === code);
      if (!existingCode && current) return { error: `${code} already exists (${current.name}).` };
      if (existingCode && !current) return { error: "Country not found." };
      const clash = db.countries.find((c) => c.code !== code && c.name.toLowerCase() === name.toLowerCase());
      if (clash) return { error: `"${name}" is already used by ${clash.code}.` };
      const now = new Date().toISOString();
      if (current) {
        const previous = { name: current.name };
        current.name = name;
        current.updatedAt = now;
        recordAudit(db, ctx, { action: "country.updated", entityType: "country", entityId: code, previousValue: previous, newValue: { name } });
      } else {
        db.countries.push({ code, name, active: true, updatedAt: now });
        recordAudit(db, ctx, { action: "country.created", entityType: "country", entityId: code, newValue: { code, name } });
      }
      return { ok: true, message: current ? "Country renamed." : `${name} added.` };
    }).finally(refresh);
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** Shows or hides a country in the dropdowns. Organizations already using a hidden country keep it. */
export async function setCountryActiveAction(code: string, active: boolean): Promise<ActionState> {
  try {
    const ctx = await admin();
    const result = await mutate((db): ActionState => {
      const c = db.countries.find((x) => x.code === code);
      if (!c) return { error: "Country not found." };
      c.active = active;
      c.updatedAt = new Date().toISOString();
      recordAudit(db, ctx, { action: active ? "country.shown" : "country.hidden", entityType: "country", entityId: code, previousValue: { active: !active }, newValue: { active } });
      return { ok: true, message: active ? `${c.name} is shown in the dropdowns.` : `${c.name} is hidden from the dropdowns.` };
    });
    refresh();
    return result;
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** Deletes a country that no organization uses (otherwise hide it). */
export async function deleteCountryAction(code: string): Promise<ActionState> {
  try {
    const ctx = await admin();
    const result = await mutate((db): ActionState => {
      const c = db.countries.find((x) => x.code === code);
      if (!c) return { error: "Country not found." };
      const used = db.organizations.filter((o) => o.country === code).length;
      if (used) return { error: `${c.name} is used by ${used} organization${used === 1 ? "" : "s"}. Hide it instead.` };
      db.countries = db.countries.filter((x) => x.code !== code);
      recordAudit(db, ctx, { action: "country.deleted", entityType: "country", entityId: code, previousValue: { code, name: c.name } });
      return { ok: true, message: `${c.name} deleted.` };
    });
    refresh();
    return result;
  } catch (e) {
    return { error: (e as Error).message };
  }
}
