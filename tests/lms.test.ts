import crypto from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createLocalJWKSet, exportJWK, SignJWT, type JWK } from "jose";
import { DEFAULT_DESIGN, DEFAULT_EMAIL_TEMPLATES } from "@/lib/defaults";
import type { Database, EmailTemplate, LmsIntegration, Organization } from "@/lib/types";
import { makeDb, makeOrg, makeUser } from "./fixtures";

process.env.AUTH_SECRET ??= "test-secret-for-lms-integration-0123456789abcdef";

// the service reads and writes through the store; tests give it an in-memory database
let mockDb: Database;
vi.mock("@/lib/db/store", () => ({
  getDb: async () => mockDb,
  mutate: async <T,>(fn: (db: Database) => T) => fn(mockDb),
}));
vi.mock("@/lib/db/postgres", () => ({ sqlQuery: vi.fn(async () => ({ rowCount: 0, rows: [] })) }));
vi.mock("@/lib/services/webhooks", () => ({ dispatchWebhook: vi.fn() }));

const { canvasApi, moodleApi } = await import("@/lib/lms/adapters");
const { assertPublicUrl, BlockedHostError, isPrivateAddress, isPrivateHostname } = await import("@/lib/net/public-host");
const { LTI_CLAIMS, launchFromClaims, loginRedirect, readState, roleOf, verifyLaunch, toolJwks, canvasConfig } = await import("@/lib/lms/lti");
const lms = await import("@/lib/services/lms");
const { decryptSecret } = await import("@/lib/ai/secret-box");

const now = new Date().toISOString();
const emailTemplate = (key: string): EmailTemplate => ({ key, name: key, description: "", subject: `${key} {{item}}`, body: "Hi {{name}}", variables: [], updatedAt: now });
const admin = { user: { id: "admin", name: "Ada Admin" }, organizationId: "o", client: null };

function setup(orgExtra: Partial<Organization> = {}) {
  const org = makeOrg("o", { planId: "business", ...orgExtra });
  mockDb = makeDb({
    organizations: [org],
    users: [makeUser("admin", "o"), makeUser("approver", "o")],
    templates: [
      { id: "t1", organizationId: "o", name: "Course certificate", type: "course", description: "", status: "active", design: structuredClone(DEFAULT_DESIGN), version: 1, createdBy: "admin", createdAt: now, updatedAt: now },
      { id: "t-old", organizationId: "o", name: "Archived", type: "course", description: "", status: "archived", design: structuredClone(DEFAULT_DESIGN), version: 1, createdBy: "admin", createdAt: now, updatedAt: now },
    ],
    emailTemplates: [...DEFAULT_EMAIL_TEMPLATES.map((t) => ({ ...t, updatedAt: now })), emailTemplate("approval_requested")],
  });
  mockDb.memberships = mockDb.users.map((u) => ({ id: `m-${u.id}`, userId: u.id, organizationId: "o", role: "org_admin", status: "active", permissions: [], createdAt: now, updatedAt: now }));
  const integration = lms.createIntegrationTx(mockDb, admin, org, { name: "Moodle – Academy", platform: "moodle" });
  lms.updateIntegrationTx(mockDb, admin, "o", integration.id, {
    name: "Moodle – Academy", issuer: "https://moodle.example.edu", clientId: "client-1", deploymentIds: ["1"],
    authLoginUrl: "https://moodle.example.edu/mod/lti/auth.php", authTokenUrl: "https://moodle.example.edu/mod/lti/token.php", jwksUrl: "https://moodle.example.edu/mod/lti/certs.php",
    apiBaseUrl: null, syncEnabled: false, active: true,
  });
  const course = lms.registerLaunchCourseTx(mockDb, integration, { contextId: "42", contextTitle: "Fire Safety", lmsCourseId: "42" })!;
  lms.saveCourseTx(mockDb, admin, "o", integration.id, { id: course.id, title: "Fire Safety", lmsCourseId: "42", templateId: "t1", certificateTitle: null, minGrade: null, sendEmail: true, active: true });
  mockDb.newAuditLogs = [];
  return { org, integration, course };
}

const learner = (extra: Partial<{ lmsUserId: string; name: string; email: string | null; grade: number | null; gradeText: string | null }> = {}) =>
  ({ lmsUserId: "7", name: "Lena Learner", email: "lena@example.com", grade: null, gradeText: null, ...extra });
const actions = () => mockDb.newAuditLogs.map((a) => a.action);

describe("LTI claims", () => {
  const base = (extra: Record<string, unknown> = {}) => ({
    sub: "7", name: "Lena Learner", email: "Lena@Example.com",
    [LTI_CLAIMS.version]: "1.3.0", [LTI_CLAIMS.messageType]: "LtiResourceLinkRequest", [LTI_CLAIMS.deploymentId]: "1",
    [LTI_CLAIMS.roles]: ["http://purl.imsglobal.org/vocab/lis/v2/membership#Learner"],
    [LTI_CLAIMS.context]: { id: "42", title: "Fire Safety" },
    ...extra,
  });

  it("reads roles: staff roles win over learner roles", () => {
    expect(roleOf(["http://purl.imsglobal.org/vocab/lis/v2/membership#Learner"])).toBe("learner");
    expect(roleOf(["http://purl.imsglobal.org/vocab/lis/v2/membership#Learner", "http://purl.imsglobal.org/vocab/lis/v2/membership#Instructor"])).toBe("instructor");
    expect(roleOf(["http://purl.imsglobal.org/vocab/lis/v2/membership/Instructor#TeachingAssistant"])).toBe("instructor");
    expect(roleOf(["http://purl.imsglobal.org/vocab/lis/v2/institution/person#Student"])).toBe("learner");
    expect(roleOf(["http://purl.imsglobal.org/vocab/lis/v2/system/person#User"])).toBe("other");
  });

  it("takes Moodle ids from sub and context, Canvas ids from the custom fields", () => {
    const moodle = launchFromClaims({ platform: "moodle", deploymentIds: ["1"] }, base());
    expect(moodle).toMatchObject({ lmsUserId: "7", lmsCourseId: "42", contextId: "42", email: "lena@example.com", role: "learner", contextTitle: "Fire Safety" });
    const canvas = launchFromClaims({ platform: "canvas", deploymentIds: [] }, base({ sub: "opaque-uuid", [LTI_CLAIMS.custom]: { canvas_user_id: "1001", canvas_course_id: "$Canvas.course.id" } }));
    expect(canvas.lmsUserId).toBe("1001");
    expect(canvas.lmsCourseId).toBeNull(); // the literal placeholder means Canvas did not substitute it
  });

  it("rejects unknown deployments, other message types and anonymous launches", () => {
    expect(() => launchFromClaims({ platform: "moodle", deploymentIds: ["9"] }, base())).toThrow(/Deployment 1 is not registered/);
    expect(() => launchFromClaims({ platform: "moodle", deploymentIds: [] }, base({ [LTI_CLAIMS.messageType]: "LtiDeepLinkingRequest" }))).toThrow(/not supported/);
    expect(() => launchFromClaims({ platform: "moodle", deploymentIds: [] }, base({ [LTI_CLAIMS.version]: "1.1" }))).toThrow(/LTI 1.3/);
    expect(() => launchFromClaims({ platform: "moodle", deploymentIds: [] }, base({ sub: "" }))).toThrow(/anonymous/);
  });
});

describe("LTI login and launch", () => {
  let platformKey: crypto.KeyObject;
  let jwk: JWK;
  beforeEach(async () => {
    const pair = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    platformKey = pair.privateKey;
    jwk = { ...(await exportJWK(pair.publicKey)), kid: "platform-1", alg: "RS256" };
  });
  const keys = () => createLocalJWKSet({ keys: [jwk] });
  const idToken = (claims: Record<string, unknown>, aud: string | string[] = "client-1") => new SignJWT({
    name: "Lena Learner", email: "lena@example.com",
    [LTI_CLAIMS.version]: "1.3.0", [LTI_CLAIMS.messageType]: "LtiResourceLinkRequest", [LTI_CLAIMS.deploymentId]: "1",
    [LTI_CLAIMS.roles]: ["http://purl.imsglobal.org/vocab/lis/v2/membership#Learner"], [LTI_CLAIMS.context]: { id: "42", title: "Fire Safety" },
    ...claims,
  }).setProtectedHeader({ alg: "RS256", kid: "platform-1" }).setIssuer("https://moodle.example.edu").setAudience(aud).setSubject("7").setIssuedAt().setExpirationTime("5m").sign(platformKey);

  async function login(integration: LmsIntegration) {
    const url = new URL(await loginRedirect(integration, { iss: "https://moodle.example.edu", login_hint: "7", target_link_uri: "x", client_id: "client-1", lti_message_hint: "hint" }, "https://aiveera.test"));
    return { url, state: url.searchParams.get("state")!, nonce: url.searchParams.get("nonce")! };
  }

  it("sends the browser to the platform with a signed state that carries the nonce", async () => {
    const { integration } = setup();
    const { url, state, nonce } = await login(integration);
    expect(url.origin + url.pathname).toBe("https://moodle.example.edu/mod/lti/auth.php");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      scope: "openid", response_type: "id_token", response_mode: "form_post", prompt: "none", client_id: "client-1",
      redirect_uri: `https://aiveera.test/lti/${integration.id}/launch`, login_hint: "7", lti_message_hint: "hint",
    });
    expect(await readState(integration, state)).toBe(nonce);
    await expect(readState({ id: "lms_other" }, state)).rejects.toThrow(/another connection/);
    await expect(loginRedirect(integration, { iss: "https://evil.example", login_hint: "7", target_link_uri: "x" })).rejects.toThrow(/does not know/);
  });

  it("verifies the id_token and uses every nonce once", async () => {
    const { integration } = setup();
    const { state, nonce } = await login(integration);
    const used = new Set<string>();
    const consumeNonce = async (n: string) => (used.has(n) ? false : (used.add(n), true));
    const token = await idToken({ nonce });
    const launch = await verifyLaunch(integration, token, state, { consumeNonce, keys: keys() });
    expect(launch).toMatchObject({ sub: "7", lmsUserId: "7", lmsCourseId: "42", role: "learner" });
    await expect(verifyLaunch(integration, token, state, { consumeNonce, keys: keys() })).rejects.toThrow(/already used/);
  });

  it("rejects a token for another tool, with the wrong nonce or signed by another key", async () => {
    const { integration } = setup();
    const { state, nonce } = await login(integration);
    const consumeNonce = async () => true;
    await expect(verifyLaunch(integration, await idToken({ nonce }, "client-2"), state, { consumeNonce, keys: keys() })).rejects.toThrow(/could not be verified/);
    await expect(verifyLaunch(integration, await idToken({ nonce, azp: "client-2" }, ["client-1", "client-2"]), state, { consumeNonce, keys: keys() })).rejects.toThrow(/another tool/);
    await expect(verifyLaunch(integration, await idToken({ nonce: "other" }), state, { consumeNonce, keys: keys() })).rejects.toThrow(/does not match/);
    const stranger = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const forged = await new SignJWT({ nonce }).setProtectedHeader({ alg: "RS256", kid: "platform-1" }).setIssuer("https://moodle.example.edu").setAudience("client-1").setSubject("7").setIssuedAt().setExpirationTime("5m").sign(stranger.privateKey);
    await expect(verifyLaunch(integration, forged, state, { consumeNonce, keys: keys() })).rejects.toThrow(/could not be verified/);
  });

  it("publishes the tool key and a Canvas configuration", () => {
    const { integration } = setup();
    const set = toolJwks(integration);
    expect(set.keys[0]).toMatchObject({ kty: "RSA", kid: integration.toolKeyId, alg: "RS256", use: "sig" });
    expect(JSON.stringify(set)).not.toContain("\"d\"");
    expect(decryptSecret(integration.toolPrivateKey)).toContain("BEGIN PRIVATE KEY");
    const cfg = canvasConfig(integration, "https://aiveera.test");
    expect(cfg.oidc_initiation_url).toBe(`https://aiveera.test/lti/${integration.id}/login`);
    expect(cfg.custom_fields).toEqual({ canvas_user_id: "$Canvas.user.id", canvas_course_id: "$Canvas.course.id" });
  });
});

describe("issuing for a completion", () => {
  it("issues one certificate per learner and course, with the course details", () => {
    const { integration, course } = setup();
    const first = lms.issueCompletionTx(mockDb, integration.id, course.id, learner({ gradeText: "91 %" }), "launch");
    expect(first.kind).toBe("issued");
    if (first.kind !== "issued") return;
    expect(first.certificate).toMatchObject({ status: "issued", recipientName: "Lena Learner", recipientEmail: "lena@example.com", courseName: "Fire Safety", title: "Fire Safety", grade: "91 %", issuerName: "Org o" });
    expect(first.certificate.createdBy).toBe("admin");
    expect(actions()).toEqual(expect.arrayContaining(["certificate.created", "certificate.issued", "lms.certificate_issued"]));
    expect(mockDb.newAuditLogs.find((a) => a.action === "lms.certificate_issued")?.userName).toBe("LMS integration Moodle – Academy");
    expect(mockDb.newEmails.some((e) => e.to === "lena@example.com")).toBe(true);

    // the same learner again (link opened twice, or found by the scheduled check)
    const again = lms.issueCompletionTx(mockDb, integration.id, course.id, learner(), "sync");
    expect(again.kind).toBe("existing");
    // another LMS account with the same email in the same course
    expect(lms.issueCompletionTx(mockDb, integration.id, course.id, learner({ lmsUserId: "8" }), "sync").kind).toBe("existing");
    expect(mockDb.certificates).toHaveLength(1);
    expect(mockDb.lmsIssuances).toHaveLength(1);
  });

  it("records why it failed, and issues on a later attempt in the same row", () => {
    const { integration, course } = setup();
    course.templateId = null;
    const failed = lms.issueCompletionTx(mockDb, integration.id, course.id, learner(), "launch");
    expect(failed).toMatchObject({ kind: "failed", reason: expect.stringMatching(/not mapped/) });
    expect(mockDb.certificates).toHaveLength(0);
    expect(mockDb.lmsIssuances[0]).toMatchObject({ status: "failed", attempts: 1, certificateId: null });
    expect(actions()).toContain("lms.issue_failed");

    course.templateId = "t-old";
    expect(lms.issueCompletionTx(mockDb, integration.id, course.id, learner(), "sync")).toMatchObject({ kind: "failed", reason: expect.stringMatching(/archived/) });
    course.templateId = "t1";
    const ok = lms.issueCompletionTx(mockDb, integration.id, course.id, learner(), "sync");
    expect(ok.kind).toBe("issued");
    expect(mockDb.lmsIssuances).toHaveLength(1);
    expect(mockDb.lmsIssuances[0]).toMatchObject({ status: "issued", attempts: 3, error: null, source: "sync" });
  });

  it("needs the plan feature, an active connection and quota", () => {
    const { integration, course } = setup();
    mockDb.organizations[0]!.planId = "professional";
    expect(lms.issueCompletionTx(mockDb, integration.id, course.id, learner(), "launch")).toMatchObject({ kind: "failed", reason: expect.stringMatching(/plan/) });
    mockDb.organizations[0]!.planId = "business";
    integration.active = false;
    expect(lms.issueCompletionTx(mockDb, integration.id, course.id, learner(), "launch")).toMatchObject({ kind: "failed", reason: expect.stringMatching(/turned off/) });
    integration.active = true;
    mockDb.plans.find((p) => p.id === "business")!.certificateLimit = 0;
    expect(lms.issueCompletionTx(mockDb, integration.id, course.id, learner(), "launch")).toMatchObject({ kind: "failed", reason: expect.stringMatching(/Monthly certificate limit/) });
    expect(mockDb.lmsIssuances[0]).toMatchObject({ status: "failed", attempts: 3 });
  });

  it("checks the minimum grade", () => {
    const { integration, course } = setup();
    course.minGrade = 75;
    expect(lms.issueCompletionTx(mockDb, integration.id, course.id, learner({ grade: 60 }), "sync")).toMatchObject({ kind: "not_eligible" });
    expect(mockDb.lmsIssuances).toHaveLength(0);
    expect(lms.issueCompletionTx(mockDb, integration.id, course.id, learner({ grade: null }), "launch")).toMatchObject({ kind: "failed", reason: expect.stringMatching(/API token/) });
    const ok = lms.issueCompletionTx(mockDb, integration.id, course.id, learner({ grade: 80 }), "sync");
    expect(ok.kind).toBe("issued");
    if (ok.kind === "issued") expect(ok.certificate.grade).toBe("80%");
  });

  it("goes through approval when the organization requires it", () => {
    const { integration, course } = setup({ settings: { ...makeOrg("o").settings, approval: { mode: "all", templateIds: [] } } });
    const r = lms.issueCompletionTx(mockDb, integration.id, course.id, learner(), "launch");
    expect(r.kind).toBe("issued");
    if (r.kind === "issued") expect(r.certificate.status).toBe("pending_approval");
    expect(lms.issueCompletionTx(mockDb, integration.id, course.id, learner(), "sync").kind).toBe("existing");
  });

  it("asks for the learner's name when the LMS did not share it", () => {
    const { integration, course } = setup();
    expect(lms.issueCompletionTx(mockDb, integration.id, course.id, learner({ name: "" }), "launch")).toMatchObject({ kind: "failed", reason: expect.stringMatching(/name/) });
  });
});

describe("connections and courses", () => {
  it("encrypts the API token, never audits it, and needs it for the automatic check", () => {
    const { integration } = setup();
    const input = {
      name: "Moodle – Academy", issuer: integration.issuer, clientId: "client-1", deploymentIds: ["1", "1", "2"], authLoginUrl: integration.authLoginUrl,
      authTokenUrl: integration.authTokenUrl, jwksUrl: integration.jwksUrl, apiBaseUrl: "https://moodle.example.edu", syncEnabled: true, active: true,
    };
    expect(() => lms.updateIntegrationTx(mockDb, admin, "o", integration.id, input)).toThrow(/API token/);
    lms.updateIntegrationTx(mockDb, admin, "o", integration.id, { ...input, apiToken: "moodle-token-abcdef123456" });
    expect(integration.apiToken).not.toContain("moodle-token");
    expect(decryptSecret(integration.apiToken!)).toBe("moodle-token-abcdef123456");
    expect(integration.deploymentIds).toEqual(["1", "2"]);
    expect(JSON.stringify(mockDb.newAuditLogs)).not.toContain("moodle-token");
    expect(() => lms.updateIntegrationTx(mockDb, admin, "o", integration.id, { ...input, jwksUrl: "javascript:alert(1)" })).toThrow();
  });

  it("adds a course by id, rejects duplicates and fills ids from a later launch", () => {
    const { integration } = setup();
    const base = { id: null, title: "Forklift", lmsCourseId: "77", templateId: "t1", certificateTitle: null, minGrade: null, sendEmail: true, active: true };
    const c = lms.saveCourseTx(mockDb, admin, "o", integration.id, base);
    expect(() => lms.saveCourseTx(mockDb, admin, "o", integration.id, { ...base, title: "Again" })).toThrow(/already listed/);
    expect(() => lms.saveCourseTx(mockDb, admin, "o", integration.id, { ...base, lmsCourseId: null })).toThrow(/course id/);
    expect(() => lms.saveCourseTx(mockDb, admin, "o", integration.id, { ...base, id: c.id, templateId: "t-old" })).toThrow(/active templates/);
    const launched = lms.registerLaunchCourseTx(mockDb, integration, { contextId: "ctx-77", contextTitle: "Forklift", lmsCourseId: "77" });
    expect(launched?.id).toBe(c.id);
    expect(launched?.contextId).toBe("ctx-77");
  });
});

describe("LMS APIs", () => {
  const json = (data: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(data), { status: 200, headers: { "content-type": "application/json", ...headers } });

  it("reads Moodle completions and the course total as a percentage", async () => {
    const calls: string[] = [];
    const fake = (async (_url: string, init: RequestInit) => {
      const p = new URLSearchParams(init.body as URLSearchParams);
      const fn = p.get("wsfunction")!;
      calls.push(`${fn}:${p.get("userid") ?? ""}`);
      if (fn === "core_enrol_get_enrolled_users") return json([
        { id: 7, fullname: "Lena Learner", email: "LENA@example.com", roles: [{ shortname: "student" }] },
        { id: 8, fullname: "Tom Teacher", email: "tom@example.com", roles: [{ shortname: "editingteacher" }] },
        { id: 9, fullname: "Not Done", email: "nd@example.com", roles: [{ shortname: "student" }] },
        { id: 10, fullname: "Already Issued", email: "ai@example.com", roles: [{ shortname: "student" }] },
      ]);
      if (fn === "core_completion_get_course_completion_status") return json({ completionstatus: { completed: p.get("userid") === "7" } });
      if (fn === "gradereport_user_get_grade_items") return json({ usergrades: [{ gradeitems: [{ itemtype: "mod" }, { itemtype: "course", graderaw: 45, grademin: 0, grademax: 50, gradeformatted: "45.00" }] }] });
      return json({ exception: "x", message: "unexpected" });
    }) as unknown as typeof fetch;
    const api = moodleApi("https://moodle.example.edu/", "tok", fake);
    const { learners: done, cursor } = await api.completions("42", { skip: (id) => id === "10", limit: 10 });
    expect(cursor).toBeNull();
    expect(done).toEqual([{ lmsUserId: "7", name: "Lena Learner", email: "lena@example.com", completed: true, grade: 90, gradeText: "45.00" }]);
    expect(calls).not.toContain("core_completion_get_course_completion_status:8");
    expect(calls).not.toContain("core_completion_get_course_completion_status:10");
    expect(await api.learnerStatus("42", "9")).toEqual({ completed: false, grade: null, gradeText: null });
  });

  it("reports Moodle errors", async () => {
    const fake = (async () => json({ exception: "webservice_access_exception", errorcode: "accessexception", message: "Access control exception" })) as unknown as typeof fetch;
    await expect(moodleApi("https://m.example", "tok", fake).test()).rejects.toThrow(/Access control exception/);
  });

  it("reads Canvas progress across pages and the current score", async () => {
    const fake = (async (url: string) => {
      if (url.includes("bulk_user_progress") && !url.includes("page=2")) return json([{ id: 1001, progress: { completed_at: "2026-12-01T10:00:00Z" } }, { id: 1002, progress: { completed_at: null } }], { link: '<https://school.instructure.com/api/v1/courses/5/bulk_user_progress?page=2>; rel="next"' });
      if (url.includes("bulk_user_progress")) return json([{ id: 1003, progress: { completed_at: "2026-12-02T10:00:00Z" } }]);
      if (url.includes("/users?")) return json([
        { id: 1001, name: "Lena Learner", email: "lena@example.com", enrollments: [{ type: "StudentEnrollment", grades: { current_score: 88.456, current_grade: "B+" } }] },
        { id: 1002, name: "Not Done" },
        { id: 1003, name: "Sam Student", login_id: "sam@example.com", enrollments: [{ type: "StudentEnrollment", grades: { current_score: 70 } }] },
      ]);
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;
    const { learners: done } = await canvasApi("https://school.instructure.com", "tok", fake).completions("5", { skip: () => false, limit: 10 });
    expect(done).toEqual([
      { lmsUserId: "1001", name: "Lena Learner", email: "lena@example.com", completed: true, grade: 88.46, gradeText: "B+" },
      { lmsUserId: "1003", name: "Sam Student", email: "sam@example.com", completed: true, grade: 70, gradeText: "70%" },
    ]);
  });

  it("does not follow Canvas pagination to another host", async () => {
    const seen: string[] = [];
    const fake = (async (url: string) => {
      seen.push(url);
      return json([], { link: '<https://evil.example/steal>; rel="next"' });
    }) as unknown as typeof fetch;
    await canvasApi("https://school.instructure.com", "tok", fake).completions("5", { skip: () => false, limit: 10 });
    expect(seen.every((u) => u.startsWith("https://school.instructure.com/"))).toBe(true);
  });

  it("takes Moodle learners in turn, so learners who are not done cannot starve the rest of a large course", async () => {
    const checked: string[] = [];
    const fake = (async (_url: string, init: RequestInit) => {
      const p = new URLSearchParams(init.body as URLSearchParams);
      const fn = p.get("wsfunction")!;
      if (fn === "core_enrol_get_enrolled_users") return json(Array.from({ length: 12 }, (_, i) => ({ id: 12 - i, fullname: `L${12 - i}`, roles: [{ shortname: "student" }] })));
      if (fn === "core_completion_get_course_completion_status") {
        checked.push(p.get("userid")!);
        return json({ completionstatus: { completed: p.get("userid") === "11" } });
      }
      return json({ usergrades: [] });
    }) as unknown as typeof fetch;
    const api = moodleApi("https://moodle.example.edu", "tok", fake);
    // limit 1 looks at 4 learners a run, in id order
    const first = await api.completions("42", { skip: () => false, limit: 1 });
    expect(first).toEqual({ learners: [], cursor: "4" });
    const second = await api.completions("42", { skip: () => false, limit: 1, after: first.cursor });
    expect(second.cursor).toBe("8");
    const third = await api.completions("42", { skip: () => false, limit: 1, after: second.cursor });
    expect(third.learners.map((l) => l.lmsUserId)).toEqual(["11"]);
    expect(third.cursor).toBe("11");
    // every learner was looked at once in three runs
    expect(new Set(checked).size).toBe(12);
    // then it wraps around: 12, 1, 2, 3
    const fourth = await api.completions("42", { skip: () => false, limit: 1, after: third.cursor });
    expect(fourth).toEqual({ learners: [], cursor: "3" });
    // a run that reaches the end of a small course starts from the beginning next time
    expect((await api.completions("42", { skip: (id) => Number(id) < 10, limit: 1 })).cursor).toBe("11");
    expect((await api.completions("42", { skip: (id) => id !== "12", limit: 1 })).cursor).toBeNull();
  });

  it("takes Canvas completions in turn after the last run's", async () => {
    const fake = (async (url: string) => {
      if (url.includes("bulk_user_progress")) return json([3, 1, 2].map((id) => ({ id, progress: { completed_at: "2026-12-01T10:00:00Z" } })));
      if (url.includes("/users?")) return json([1, 2, 3].map((id) => ({ id, name: `U${id}` })));
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;
    const api = canvasApi("https://school.instructure.com", "tok", fake);
    const first = await api.completions("5", { skip: () => false, limit: 2 });
    expect(first.learners.map((l) => l.lmsUserId)).toEqual(["1", "2"]);
    expect(first.cursor).toBe("2");
    const second = await api.completions("5", { skip: () => false, limit: 2, after: first.cursor });
    expect(second.learners.map((l) => l.lmsUserId)).toEqual(["3", "1"]);
  });
});

describe("private network addresses", () => {
  it("knows which addresses are private", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "::", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:a9fe:a9fe", "[::1]"]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    for (const ip of ["8.8.8.8", "172.32.0.1", "100.128.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) expect(isPrivateAddress(ip), ip).toBe(false);
    for (const host of ["localhost", "moodle.localhost", "metadata.google.internal", "intranet", "10.0.0.5", "[::1]"]) expect(isPrivateHostname(host), host).toBe(true);
    expect(isPrivateHostname("moodle.example.edu")).toBe(false);
  });

  it("refuses private hosts in production, when saving and before fetching", async () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      const form = { name: "Moodle", issuer: "https://moodle.example.edu", clientId: "c", deploymentIds: [], authLoginUrl: "https://moodle.example.edu/a", authTokenUrl: "https://moodle.example.edu/t", syncEnabled: false, active: true };
      expect(lms.integrationInputSchema.safeParse({ ...form, jwksUrl: "https://169.254.169.254/latest", apiBaseUrl: null }).success).toBe(false);
      expect(lms.integrationInputSchema.safeParse({ ...form, jwksUrl: "https://moodle.example.edu/k", apiBaseUrl: "https://10.0.0.5" }).success).toBe(false);
      expect(lms.integrationInputSchema.safeParse({ ...form, jwksUrl: "https://moodle.example.edu/k", apiBaseUrl: "https://moodle.example.edu" }).success).toBe(true);
      await expect(lms.checkIntegrationHosts({ jwksUrl: "https://127.0.0.1/keys" })).rejects.toThrow(/public internet address/);
      await expect(assertPublicUrl("https://localhost/keys")).rejects.toBeInstanceOf(BlockedHostError);
      const fetched = vi.fn();
      await expect(moodleApi("https://192.168.0.10", "tok", fetched as unknown as typeof fetch).test()).rejects.toThrow(/private network/);
      expect(fetched).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("launch and scheduled check", () => {
  const launch = (extra: Partial<import("@/lib/lms/lti").LtiLaunch> = {}) => ({
    sub: "7", name: "Lena Learner", email: "lena@example.com", role: "learner" as const, deploymentId: "1", contextId: "42", contextTitle: "Fire Safety",
    lmsUserId: "7", lmsCourseId: "42", locale: null, returnUrl: null, ...extra,
  });
  const fakeApi = (status: { completed: boolean; grade: number | null }, completions: { lmsUserId: string; name: string; email: string | null; grade: number | null }[] = []) => ({
    test: async () => "Academy",
    learnerStatus: vi.fn(async () => ({ ...status, gradeText: status.grade == null ? null : `${status.grade}%` })),
    completions: vi.fn(async (_c: string, opts: { skip: (id: string) => boolean; limit: number; after?: string | null }) => ({
      learners: completions.filter((l) => !opts.skip(l.lmsUserId)).slice(0, opts.limit).map((l) => ({ ...l, completed: true, gradeText: l.grade == null ? null : `${l.grade}%` })),
      cursor: opts.after === "1" ? null : "1",
    })),
  });

  it("issues to a learner, shows staff the course status, and registers unknown courses", async () => {
    const { integration } = setup();
    const r = await lms.handleLaunch(integration.id, launch(), () => null);
    expect(r.kind).toBe("issued");
    expect((await lms.handleLaunch(integration.id, launch(), () => null)).kind).toBe("existing");
    const staff = await lms.handleLaunch(integration.id, launch({ role: "instructor" }), () => null);
    expect(staff).toMatchObject({ kind: "instructor", templateName: "Course certificate", issued: 1, failed: 0 });
    const unknown = await lms.handleLaunch(integration.id, launch({ contextId: "99", lmsCourseId: "99", contextTitle: "New course", lmsUserId: "8", sub: "8" }), () => null);
    expect(unknown.kind).toBe("not_mapped");
    expect(mockDb.lmsCourses.find((c) => c.lmsCourseId === "99")).toMatchObject({ title: "New course", templateId: null });
  });

  it("with API access, waits for the LMS to record completion and reads the grade", async () => {
    const { integration } = setup();
    integration.syncEnabled = true;
    const notYet = await lms.handleLaunch(integration.id, launch(), () => fakeApi({ completed: false, grade: null }) as never);
    expect(notYet).toMatchObject({ kind: "not_complete", automatic: true });
    const done = await lms.handleLaunch(integration.id, launch(), () => fakeApi({ completed: true, grade: 93 }) as never);
    expect(done.kind).toBe("issued");
    if (done.kind === "issued") expect(done.certificate?.grade).toBe("93%");
  });

  it("issues what the scheduled check finds, skipping learners already done or below the minimum", async () => {
    const { integration, course } = setup();
    integration.syncEnabled = true;
    integration.apiBaseUrl = "https://moodle.example.edu";
    integration.apiToken = "x";
    lms.issueCompletionTx(mockDb, integration.id, course.id, learner({ lmsUserId: "1", name: "Already Done", email: "done@example.com" }), "launch");
    course.minGrade = 50;
    const api = fakeApi({ completed: true, grade: 90 }, [
      { lmsUserId: "1", name: "Already Done", email: "done@example.com", grade: 90 },
      { lmsUserId: "2", name: "Bea Passing", email: "bea@example.com", grade: 75 },
      { lmsUserId: "3", name: "Cal Failing", email: "cal@example.com", grade: 20 },
    ]);
    const r = await lms.runLmsSync({ apiFor: () => api as never });
    expect(r).toMatchObject({ issued: 1, failed: 0, courses: 1, errors: 0 });
    expect(mockDb.certificates.map((c) => c.recipientName).sort()).toEqual(["Already Done", "Bea Passing"]);
    expect(integration.lastSyncAt).not.toBeNull();
    expect(course.lastSyncAt).not.toBeNull();
    expect(course.syncCursor).toBe("1");
    // a second run continues after the first run's cursor and issues nothing new
    expect((await lms.runLmsSync({ apiFor: () => api as never })).issued).toBe(0);
    expect(api.completions).toHaveBeenLastCalledWith("42", expect.objectContaining({ after: "1" }));
    expect(course.syncCursor).toBeNull();
  });

  it("keeps the API error on the connection and leaves other organizations alone", async () => {
    const { integration } = setup();
    integration.syncEnabled = true;
    const broken = { ...fakeApi({ completed: true, grade: null }), completions: vi.fn(async () => { throw new Error("HTTP 403"); }) };
    const r = await lms.runLmsSync({ apiFor: () => broken as never });
    expect(r.errors).toBe(1);
    expect(integration.lastSyncError).toMatch(/Fire Safety: HTTP 403/);
    mockDb.organizations[0]!.planId = "professional";
    expect((await lms.runLmsSync({ apiFor: () => broken as never })).courses).toBe(0);
  });
});
