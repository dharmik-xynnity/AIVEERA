import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db/store";
import { rateLimit } from "@/lib/security";
import { loginRedirect, LtiError, type LoginRequest } from "@/lib/lms/lti";
import { errorPage, launchTr } from "@/lib/lms/launch-page";

/**
 * LTI 1.3 login initiation (AV-79): the LMS sends the browser here (GET or POST) and we send it on to the LMS's
 * authorization endpoint with a signed state and a nonce.
 */
async function handle(req: NextRequest, params: Promise<{ integrationId: string }>) {
  const { integrationId } = await params;
  const tr = await launchTr(null, req.headers.get("accept-language"));
  // public endpoint: generous, since a whole class may start the link at once from one school network
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!(await rateLimit(`lti-login:${ip}`, 600)).allowed) return errorPage(tr, "Too many launches. Wait a minute and try again.", 429);
  const source = req.method === "POST" ? await req.formData().catch(() => null) : req.nextUrl.searchParams;
  const get = (k: string) => {
    const v = source?.get(k);
    return typeof v === "string" ? v : undefined;
  };
  const login: LoginRequest = {
    iss: get("iss") ?? "",
    login_hint: get("login_hint") ?? "",
    target_link_uri: get("target_link_uri") ?? "",
    lti_message_hint: get("lti_message_hint"),
    client_id: get("client_id"),
    lti_deployment_id: get("lti_deployment_id"),
  };
  const db = await getDb();
  const integration = (db.lmsIntegrations ?? []).find((i) => i.id === integrationId);
  if (!integration) return errorPage(tr, "This LMS connection does not exist. Check the login URL in your LMS.", 404);
  try {
    return NextResponse.redirect(await loginRedirect(integration, login), 302);
  } catch (e) {
    if (e instanceof LtiError) return errorPage(tr, e.message);
    throw e;
  }
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ integrationId: string }> }) {
  return handle(req, params);
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ integrationId: string }> }) {
  return handle(req, params);
}
