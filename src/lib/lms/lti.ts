import crypto from "node:crypto";
import { createRemoteJWKSet, jwtVerify, SignJWT, type JWTPayload, type JWTVerifyGetKey } from "jose";
import { getAppSecret, newId, randomToken } from "@/lib/crypto";
import { encryptSecret } from "@/lib/ai/secret-box";
import { appUrl } from "@/lib/utils";
import type { LmsIntegration } from "@/lib/types";
import { assertPublicUrl, publicAgent } from "@/lib/net/public-host";

export { platformDefaults } from "./platforms";

/**
 * LTI 1.3 tool side (AV-79): OIDC third-party login, id_token validation and the claims AIVEERA uses.
 * Spec: https://www.imsglobal.org/spec/lti/v1p3 and https://www.imsglobal.org/spec/security/v1p0.
 *
 * The launch runs in the LMS's iframe or a new window, where third-party cookies are often blocked, so nothing is kept
 * in a cookie: `state` is a short-lived token signed with the platform secret that carries the nonce, and every nonce
 * can be used once (lti_nonces).
 */

const CLAIM = "https://purl.imsglobal.org/spec/lti/claim/";
export const LTI_CLAIMS = {
  messageType: `${CLAIM}message_type`,
  version: `${CLAIM}version`,
  deploymentId: `${CLAIM}deployment_id`,
  targetLinkUri: `${CLAIM}target_link_uri`,
  resourceLink: `${CLAIM}resource_link`,
  context: `${CLAIM}context`,
  roles: `${CLAIM}roles`,
  custom: `${CLAIM}custom`,
  launchPresentation: `${CLAIM}launch_presentation`,
} as const;

/** How long a login may take between our redirect and the platform's form post. */
export const STATE_TTL_SECONDS = 600;

export class LtiError extends Error {}

export function toolUrls(integrationId: string, base = appUrl()) {
  const root = `${base}/lti/${integrationId}`;
  return {
    login: `${root}/login`,
    launch: `${root}/launch`,
    jwks: `${root}/jwks.json`,
    canvasConfig: `${root}/canvas.json`,
    domain: new URL(base).host,
  };
}

/** A new RSA key pair for the tool (LTI 1.3 requires RS256). The private key is stored encrypted. */
export function generateToolKey(): Pick<LmsIntegration, "toolKeyId" | "toolPublicJwk" | "toolPrivateKey"> {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = publicKey.export({ format: "jwk" }) as { n: string; e: string };
  return {
    toolKeyId: newId("ltikey"),
    toolPublicJwk: { kty: "RSA", n: jwk.n, e: jwk.e },
    toolPrivateKey: encryptSecret(privateKey.export({ format: "pem", type: "pkcs8" }).toString()),
  };
}

export function toolJwks(integration: Pick<LmsIntegration, "toolKeyId" | "toolPublicJwk">) {
  return { keys: [{ ...integration.toolPublicJwk, kid: integration.toolKeyId, alg: "RS256", use: "sig" }] };
}

/** Canvas "Paste JSON" developer key configuration (LTI 1.3). The custom fields give us the Canvas API ids. */
export function canvasConfig(integration: Pick<LmsIntegration, "id" | "name">, base = appUrl()) {
  const urls = toolUrls(integration.id, base);
  return {
    title: integration.name,
    description: "Issues an AIVEERA certificate when a learner completes the course.",
    oidc_initiation_url: urls.login,
    target_link_uri: urls.launch,
    public_jwk_url: urls.jwks,
    scopes: [],
    extensions: [
      {
        domain: urls.domain,
        tool_id: "aiveera-certificates",
        platform: "canvas.instructure.com",
        privacy_level: "public",
        settings: {
          text: integration.name,
          placements: [
            { placement: "link_selection", message_type: "LtiResourceLinkRequest", target_link_uri: urls.launch, text: "Get your certificate" },
            { placement: "course_navigation", message_type: "LtiResourceLinkRequest", target_link_uri: urls.launch, text: "Certificate", default: "disabled" },
          ],
        },
      },
    ],
    custom_fields: { canvas_user_id: "$Canvas.user.id", canvas_course_id: "$Canvas.course.id" },
  };
}

function stateKey() {
  return crypto.createHash("sha256").update(`aiveera:lti-state:${getAppSecret()}`).digest();
}

/** Login initiation parameters sent by the platform (GET query or POST form). */
export interface LoginRequest {
  iss: string;
  login_hint: string;
  target_link_uri: string;
  lti_message_hint?: string;
  client_id?: string;
  lti_deployment_id?: string;
}

/** Step 1 of the launch: checks the login request and returns where to send the browser (the platform's auth URL). */
export async function loginRedirect(integration: LmsIntegration, req: LoginRequest, base = appUrl()): Promise<string> {
  if (!integration.active) throw new LtiError("This LMS connection is turned off.");
  if (!integration.issuer || !integration.clientId || !integration.authLoginUrl) throw new LtiError("This LMS connection is not set up yet.");
  if (req.iss !== integration.issuer) throw new LtiError("The launch came from a platform this connection does not know.");
  if (req.client_id && req.client_id !== integration.clientId) throw new LtiError("The launch is for a different client id.");
  if (!req.login_hint) throw new LtiError("The launch is missing its login hint.");
  const urls = toolUrls(integration.id, base);
  const nonce = randomToken(16);
  const state = await new SignJWT({ iid: integration.id, nonce })
    .setProtectedHeader({ alg: "HS256" })
    .setAudience("aiveera:lti-state")
    .setIssuedAt()
    .setExpirationTime(`${STATE_TTL_SECONDS}s`)
    .sign(stateKey());
  const url = new URL(integration.authLoginUrl);
  const params: Record<string, string | undefined> = {
    scope: "openid",
    response_type: "id_token",
    response_mode: "form_post",
    prompt: "none",
    client_id: integration.clientId,
    redirect_uri: urls.launch,
    login_hint: req.login_hint,
    lti_message_hint: req.lti_message_hint,
    state,
    nonce,
  };
  for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
  return url.toString();
}

/** Reads the signed state back; returns the nonce the id_token must carry. */
export async function readState(integration: Pick<LmsIntegration, "id">, state: string): Promise<string> {
  try {
    const { payload } = await jwtVerify(state, stateKey(), { audience: "aiveera:lti-state", algorithms: ["HS256"] });
    if (payload.iid !== integration.id || typeof payload.nonce !== "string") throw new LtiError("The launch state is for another connection.");
    return payload.nonce;
  } catch (e) {
    if (e instanceof LtiError) throw e;
    throw new LtiError("The launch expired or was not started here. Open the link in your course again.");
  }
}

const remoteKeySets = new Map<string, JWTVerifyGetKey>();

/** The platform's signing keys (cached; refreshed by jose when an unknown kid shows up). */
export function platformKeys(jwksUrl: string): JWTVerifyGetKey {
  let set = remoteKeySets.get(jwksUrl);
  if (!set) {
    const url = new URL(jwksUrl);
    // the agent's DNS lookup refuses private addresses at connect time (production)
    set = createRemoteJWKSet(url, { timeoutDuration: 10_000, cooldownDuration: 30_000, agent: publicAgent(url) });
    if (remoteKeySets.size > 200) remoteKeySets.clear();
    remoteKeySets.set(jwksUrl, set);
  }
  return set;
}

export type LtiRole = "learner" | "instructor" | "other";

/** What AIVEERA takes from a verified launch. */
export interface LtiLaunch {
  sub: string;
  name: string;
  email: string | null;
  role: LtiRole;
  deploymentId: string;
  contextId: string | null;
  contextTitle: string | null;
  /** id of the user in the LMS API (Moodle: sub; Canvas: custom canvas_user_id) */
  lmsUserId: string;
  /** id of the course in the LMS API (Moodle: context id; Canvas: custom canvas_course_id) */
  lmsCourseId: string | null;
  locale: string | null;
  returnUrl: string | null;
}

const INSTRUCTOR_ROLES = ["Instructor", "Administrator", "ContentDeveloper", "Mentor", "TeachingAssistant"];
const LEARNER_ROLES = ["Learner", "Student"];

/** Role name without its vocabulary ("http://purl.imsglobal.org/vocab/lis/v2/membership#Learner" → "Learner"; sub-roles "Instructor#TeachingAssistant" → "TeachingAssistant"). */
const roleName = (r: string) => r.slice(r.lastIndexOf("#") + 1);

/** Staff roles win over learner roles: a teacher who is also enrolled sees the course status, not a certificate. */
export function roleOf(roles: unknown): LtiRole {
  const names = (Array.isArray(roles) ? roles.map(String) : []).map(roleName);
  if (names.some((n) => INSTRUCTOR_ROLES.includes(n))) return "instructor";
  if (names.some((n) => LEARNER_ROLES.includes(n))) return "learner";
  return "other";
}

/** A custom value the platform substituted (Canvas sends the literal "$Canvas.user.id" when it could not). */
function customValue(custom: unknown, key: string): string | null {
  if (!custom || typeof custom !== "object") return null;
  const v = (custom as Record<string, unknown>)[key];
  if (v == null) return null;
  const s = String(v).trim();
  return s && !s.startsWith("$") ? s : null;
}

/** Turns verified id_token claims into an LtiLaunch, checking the LTI-specific rules. */
export function launchFromClaims(integration: Pick<LmsIntegration, "platform" | "deploymentIds">, claims: JWTPayload & Record<string, unknown>): LtiLaunch {
  if (claims[LTI_CLAIMS.version] !== "1.3.0") throw new LtiError("Only LTI 1.3 launches are supported.");
  if (claims[LTI_CLAIMS.messageType] !== "LtiResourceLinkRequest") throw new LtiError("This kind of LTI message is not supported. Add the tool as a link in your course.");
  const deploymentId = String(claims[LTI_CLAIMS.deploymentId] ?? "");
  if (!deploymentId) throw new LtiError("The launch is missing its deployment id.");
  if (integration.deploymentIds.length && !integration.deploymentIds.includes(deploymentId)) {
    throw new LtiError(`Deployment ${deploymentId} is not registered for this connection. Add it under Settings → Integrations.`);
  }
  const sub = String(claims.sub ?? "");
  if (!sub) throw new LtiError("The launch does not say who the user is (anonymous launches are not supported).");
  const context = (claims[LTI_CLAIMS.context] ?? null) as { id?: unknown; title?: unknown; label?: unknown } | null;
  const contextId = context?.id != null ? String(context.id) : null;
  const custom = claims[LTI_CLAIMS.custom];
  const given = typeof claims.given_name === "string" ? claims.given_name : "";
  const family = typeof claims.family_name === "string" ? claims.family_name : "";
  const name = (typeof claims.name === "string" && claims.name.trim()) || `${given} ${family}`.trim();
  const email = typeof claims.email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(claims.email.trim()) ? claims.email.trim().toLowerCase() : null;
  const presentation = (claims[LTI_CLAIMS.launchPresentation] ?? null) as { return_url?: unknown; locale?: unknown } | null;
  let lmsUserId = sub;
  let lmsCourseId: string | null = null;
  if (integration.platform === "canvas") {
    lmsUserId = customValue(custom, "canvas_user_id") ?? sub;
    lmsCourseId = customValue(custom, "canvas_course_id");
  } else if (integration.platform === "moodle") {
    lmsCourseId = contextId;
  }
  return {
    sub,
    name,
    email,
    role: roleOf(claims[LTI_CLAIMS.roles]),
    deploymentId,
    contextId,
    contextTitle: context?.title != null ? String(context.title) : context?.label != null ? String(context.label) : null,
    lmsUserId,
    lmsCourseId,
    locale: typeof claims.locale === "string" ? claims.locale : typeof presentation?.locale === "string" ? presentation.locale : null,
    returnUrl: typeof presentation?.return_url === "string" && /^https?:\/\//.test(presentation.return_url) ? presentation.return_url : null,
  };
}

/**
 * Step 2 of the launch: verifies the id_token the platform posted (signature with the platform's keys, issuer,
 * audience, expiry, nonce and deployment) and reads the launch. `consumeNonce` must return false for a nonce seen before.
 */
export async function verifyLaunch(
  integration: LmsIntegration,
  idToken: string,
  state: string,
  opts: { consumeNonce: (nonce: string, expiresAt: Date) => Promise<boolean>; keys?: JWTVerifyGetKey },
): Promise<LtiLaunch> {
  if (!integration.active) throw new LtiError("This LMS connection is turned off.");
  if (!integration.jwksUrl) throw new LtiError("This LMS connection is not set up yet.");
  if (!opts.keys) {
    try {
      await assertPublicUrl(integration.jwksUrl);
    } catch {
      throw new LtiError("The LMS connection's public keyset URL is not allowed. An AIVEERA administrator needs to correct it.");
    }
  }
  const expectedNonce = await readState(integration, state);
  let claims: JWTPayload & Record<string, unknown>;
  try {
    const verified = await jwtVerify(idToken, opts.keys ?? platformKeys(integration.jwksUrl), {
      issuer: integration.issuer,
      audience: integration.clientId,
      algorithms: ["RS256", "RS384", "RS512", "ES256", "ES384"],
      clockTolerance: 60,
      maxTokenAge: "10m",
    });
    claims = verified.payload as JWTPayload & Record<string, unknown>;
  } catch (e) {
    throw new LtiError(`The launch could not be verified: ${(e as Error).message}`);
  }
  // with several audiences, the authorized party must be us
  if (Array.isArray(claims.aud) && claims.aud.length > 1 && claims.azp !== integration.clientId) throw new LtiError("The launch was issued for another tool.");
  if (claims.nonce !== expectedNonce) throw new LtiError("The launch does not match the login that started it.");
  const expiresAt = new Date(((claims.exp ?? Math.floor(Date.now() / 1000) + STATE_TTL_SECONDS) + 60) * 1000);
  if (!(await opts.consumeNonce(expectedNonce, expiresAt))) throw new LtiError("This launch was already used. Open the link in your course again.");
  return launchFromClaims(integration, claims);
}
