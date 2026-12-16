import type { NextRequest } from "next/server";
import { getDb } from "@/lib/db/store";
import { sqlQuery } from "@/lib/db/postgres";
import { rateLimit } from "@/lib/security";
import { LtiError, verifyLaunch } from "@/lib/lms/lti";
import { handleLaunch, LmsError } from "@/lib/services/lms";
import { errorPage, launchResultPage, launchTr } from "@/lib/lms/launch-page";

/** Marks a nonce as used; false when it was used before (a replayed launch). */
async function consumeNonce(nonce: string, expiresAt: Date) {
  const r = await sqlQuery("INSERT INTO lti_nonces (nonce, expires_at) VALUES ($1, $2) ON CONFLICT (nonce) DO NOTHING", [nonce, expiresAt.toISOString()]);
  return r.rowCount === 1;
}

/**
 * LTI 1.3 launch (AV-79): the LMS posts the signed id_token here. Learners of a mapped course get their certificate;
 * teachers see whether the course is set up. The answer is a small page the LMS can show in its frame.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ integrationId: string }> }) {
  const { integrationId } = await params;
  let tr = await launchTr(null, req.headers.get("accept-language"));
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  // a whole classroom can share one address, so the limit is generous
  if (!(await rateLimit(`lti-launch:${ip}`, 600)).allowed) return errorPage(tr, "Too many launches. Wait a minute and try again.", 429);
  const form = await req.formData().catch(() => null);
  const idToken = form?.get("id_token");
  const state = form?.get("state");
  if (typeof idToken !== "string" || typeof state !== "string") {
    const error = form?.get("error_description") ?? form?.get("error");
    return errorPage(tr, typeof error === "string" && error ? `The LMS refused the launch: ${error}` : "The launch is missing its token. Open the link in your course again.");
  }
  const db = await getDb();
  const integration = (db.lmsIntegrations ?? []).find((i) => i.id === integrationId);
  if (!integration) return errorPage(tr, "This LMS connection does not exist. Check the launch URL in your LMS.", 404);
  try {
    const launch = await verifyLaunch(integration, idToken, state, { consumeNonce });
    tr = await launchTr(launch.locale, req.headers.get("accept-language"));
    return launchResultPage(tr, await handleLaunch(integration.id, launch));
  } catch (e) {
    if (e instanceof LtiError || e instanceof LmsError) return errorPage(tr, e.message);
    console.error("[lti] launch failed:", (e as Error).message);
    return errorPage(tr, "Something went wrong while issuing your certificate. Please try again later.", 500);
  }
}
