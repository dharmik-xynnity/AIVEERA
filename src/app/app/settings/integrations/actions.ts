"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { assertOrgPermission } from "@/lib/auth/session";
import { getDb, mutate } from "@/lib/db/store";
import { actorContext } from "@/lib/services/audit";
import {
  checkIntegrationHosts, createIntegrationTx, deleteCourseTx, deleteIntegrationTx, retryIssuance, saveCourseTx, testIntegration, updateIntegrationTx,
} from "@/lib/services/lms";
import type { ActionState } from "@/components/ui/client";
import type { LmsPlatform } from "@/lib/types";

const str = (form: FormData, k: string, max = 500) => String(form.get(k) ?? "").trim().slice(0, max);
const BASE = "/app/settings/integrations";

function failure(e: unknown): ActionState {
  if (e instanceof ZodError) return { error: e.issues[0]?.message ?? "Check the form." };
  return { error: (e as Error).message };
}

/** Adds an LMS connection (AV-79) and opens it. */
export async function createIntegrationAction(_: ActionState, form: FormData): Promise<ActionState> {
  let id: string;
  try {
    const s = await assertOrgPermission("org.manage");
    const ctx = await actorContext(s.user);
    id = (await mutate((db) => createIntegrationTx(db, ctx, s.org, { name: str(form, "name", 80), platform: str(form, "platform", 10) as LmsPlatform }))).id;
  } catch (e) {
    return failure(e);
  }
  revalidatePath(BASE);
  redirect(`${BASE}/${id}`);
}

export async function updateIntegrationAction(_: ActionState, form: FormData): Promise<ActionState> {
  const id = str(form, "id", 40);
  try {
    const s = await assertOrgPermission("org.manage");
    const ctx = await actorContext(s.user);
    const token = str(form, "apiToken");
    // DNS lookups happen here, never inside mutate()
    await checkIntegrationHosts({ jwksUrl: str(form, "jwksUrl"), apiBaseUrl: str(form, "apiBaseUrl") || null });
    await mutate((db) => updateIntegrationTx(db, ctx, s.org.id, id, {
      name: str(form, "name", 80),
      issuer: str(form, "issuer"),
      clientId: str(form, "clientId", 200),
      deploymentIds: str(form, "deploymentIds", 5000).split(/[\s,]+/).map((d) => d.trim()).filter(Boolean),
      authLoginUrl: str(form, "authLoginUrl"),
      authTokenUrl: str(form, "authTokenUrl"),
      jwksUrl: str(form, "jwksUrl"),
      apiBaseUrl: str(form, "apiBaseUrl") || null,
      apiToken: form.get("removeToken") === "on" ? "" : token || undefined,
      syncEnabled: form.get("syncEnabled") === "on",
      active: form.get("active") === "on",
    }));
  } catch (e) {
    return failure(e);
  }
  revalidatePath(`${BASE}/${id}`);
  return { ok: true, message: "Connection saved." };
}

export async function deleteIntegrationAction(id: string): Promise<ActionState> {
  try {
    const s = await assertOrgPermission("org.manage");
    const ctx = await actorContext(s.user);
    await mutate((db) => deleteIntegrationTx(db, ctx, s.org.id, id));
  } catch (e) {
    return failure(e);
  }
  revalidatePath(BASE);
  redirect(BASE);
}

export async function testIntegrationAction(id: string): Promise<ActionState> {
  try {
    const s = await assertOrgPermission("org.manage");
    const integration = (await getDb()).lmsIntegrations.find((i) => i.id === id && i.organizationId === s.org.id);
    if (!integration) return { error: "Integration not found." };
    const r = await testIntegration(integration);
    return { ok: true, message: [r.lti, r.api].filter(Boolean).join(" ") };
  } catch (e) {
    return failure(e);
  }
}

export async function saveCourseAction(_: ActionState, form: FormData): Promise<ActionState> {
  const integrationId = str(form, "integrationId", 40);
  try {
    const s = await assertOrgPermission("org.manage");
    const ctx = await actorContext(s.user);
    const minGrade = str(form, "minGrade", 10);
    const grade = minGrade === "" ? null : Number(minGrade.replace(",", "."));
    if (grade !== null && !Number.isFinite(grade)) return { error: "The minimum grade is a percentage from 0 to 100." };
    await mutate((db) => saveCourseTx(db, ctx, s.org.id, integrationId, {
      id: str(form, "id", 40) || null,
      title: str(form, "title", 160),
      lmsCourseId: str(form, "lmsCourseId", 100) || null,
      templateId: str(form, "templateId", 40) || null,
      certificateTitle: str(form, "certificateTitle", 160) || null,
      minGrade: grade,
      sendEmail: form.get("sendEmail") === "on",
      active: form.get("active") === "on",
    }));
  } catch (e) {
    return failure(e);
  }
  revalidatePath(`${BASE}/${integrationId}`);
  return { ok: true, message: "Course saved." };
}

export async function deleteCourseAction(integrationId: string, courseId: string): Promise<ActionState> {
  try {
    const s = await assertOrgPermission("org.manage");
    const ctx = await actorContext(s.user);
    await mutate((db) => deleteCourseTx(db, ctx, s.org.id, integrationId, courseId));
  } catch (e) {
    return failure(e);
  }
  revalidatePath(`${BASE}/${integrationId}`);
  return { ok: true, message: "Course removed." };
}

export async function retryIssuanceAction(integrationId: string, issuanceId: string): Promise<ActionState> {
  try {
    const s = await assertOrgPermission("org.manage");
    const ctx = await actorContext(s.user);
    const outcome = await retryIssuance(ctx, s.org.id, issuanceId);
    revalidatePath(`${BASE}/${integrationId}`);
    if (outcome.kind === "issued") return { ok: true, message: "Certificate issued." };
    if (outcome.kind === "existing") return { ok: true, message: "This learner already has the certificate." };
    return { error: outcome.reason };
  } catch (e) {
    return failure(e);
  }
}
