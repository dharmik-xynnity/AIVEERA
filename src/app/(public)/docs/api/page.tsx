import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";

export const metadata = {
  title: "API reference",
  robots: { index: false, follow: false },
};

function Code({ children }: { children: string }) {
  return <pre className="overflow-x-auto rounded-lg bg-ink p-4 font-mono text-xs leading-relaxed text-slate-200">{children}</pre>;
}

function Endpoint({ method, path, scope, children }: { method: string; path: string; scope: string; children: React.ReactNode }) {
  const color = method === "GET" ? "bg-emerald-100 text-emerald-800" : "bg-blue-100 text-blue-800";
  return (
    <section className="scroll-mt-24 border-t border-slate-200 py-10" id={path.replace(/[^a-z]/gi, "-")}>
      <div className="flex flex-wrap items-center gap-3">
        <span className={`rounded px-2 py-0.5 font-mono text-xs font-bold ${color}`}>{method}</span>
        <code className="font-mono text-base font-semibold">{path}</code>
        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{scope}</span>
      </div>
      <div className="mt-4 space-y-4 text-sm text-slate-600">{children}</div>
    </section>
  );
}

export default async function ApiDocs() {
  const session = await getSession();
  if (!session) redirect("/login?next=/docs/api");

  return (
    <div className="mx-auto grid max-w-7xl gap-10 px-4 py-12 sm:px-6 lg:grid-cols-[220px_1fr]">
      <aside className="hidden lg:block">
        <nav className="sticky top-24 space-y-2 text-sm">
          <p className="font-semibold text-slate-900">API reference</p>
          {[["#overview", "Overview"], ["#auth", "Authentication"], ["#limits", "Rate limits"], ["#-api-v-certificates--certificateId--verify", "Verify certificate"], ["#-api-v-certificates", "List / issue"], ["#-api-v-certificates--certificateId-", "Get certificate"], ["#-api-v-certificates--certificateId--revoke", "Revoke"], ["#-api-v-certificates--certificateId--credential", "Open Badge credential"], ["#open-badges", "Open Badges keys and status"], ["#directory", "Directory"], ["#webhooks", "Webhooks"], ["#errors", "Errors"]].map(([h, l]) => (
            <a key={h} href={h} className="block text-slate-500 hover:text-slate-900">{l}</a>
          ))}
        </nav>
      </aside>
      <article className="min-w-0">
        <h1 className="text-4xl font-semibold tracking-tight" id="overview">REST API</h1>
        <p className="mt-3 max-w-3xl text-slate-600">This reference is only available to signed-in users. Call the API on this same host. Responses are JSON.</p>
        <div className="mt-4"><Code>{`/api/v1`}</Code></div>

        <h2 className="mt-12 text-xl font-semibold" id="auth">Authentication</h2>
        <p className="mt-2 text-sm text-slate-600">Create a key in the console under API &amp; webhooks, then send it as a bearer token. The key is shown only once. Scopes are <code className="mono">verify:read</code>, <code className="mono">certificates:read</code>, and <code className="mono">certificates:write</code>.</p>
        <div className="mt-3"><Code>{`curl /api/v1/certificates \\\n  -H "Authorization: Bearer YOUR_API_KEY"`}</Code></div>

        <h2 className="mt-12 text-xl font-semibold" id="limits">Rate limits</h2>
        <p className="mt-2 text-sm text-slate-600">Responses include <code className="mono">x-ratelimit-limit</code>, <code className="mono">x-ratelimit-remaining</code>, and <code className="mono">x-ratelimit-reset</code>. A limit returns HTTP 429 and <code className="mono">retry-after</code>.</p>

        <Endpoint method="GET" path="/api/v1/certificates/{certificateId}/verify" scope="public · verify:read optional">
          <p>Returns the public verification status. Statuses: <code className="mono">valid</code>, <code className="mono">expired</code>, <code className="mono">revoked</code>, <code className="mono">replaced</code>, <code className="mono">suspended</code>, <code className="mono">invalid</code>, <code className="mono">not_found</code> (HTTP 404).</p>
          <Code>{`curl /api/v1/certificates/CERT-EXAMPLE/verify`}</Code>
          <Code>{`{
  "certificateId": "CERT-EXAMPLE",
  "status": "valid",
  "recipient": "Recipient name",
  "certificateName": "Certificate title",
  "certificateType": "course-completion",
  "issuer": "Issuer name",
  "issuerVerified": true,
  "issuedAt": "2026-01-01",
  "expiresAt": null,
  "revokedAt": null,
  "revocationReason": null,
  "replacedBy": null,
  "replaces": null,
  "signatories": [{ "name": "Signatory name", "designation": "Director", "signedAt": "2026-01-01T09:30:00.000Z" }],
  "integrity": true,
  "verifiedAt": "2026-01-01T00:00:00.000Z"
}`}</Code>
        </Endpoint>

        <Endpoint method="GET" path="/api/v1/certificates" scope="certificates:read">
          <p>Lists certificates for your organization. Query: <code className="mono">status</code>, <code className="mono">type</code>, <code className="mono">q</code>, <code className="mono">page</code>, <code className="mono">limit</code> (max 100).</p>
        </Endpoint>

        <Endpoint method="POST" path="/api/v1/certificates" scope="certificates:write">
          <p>Issues a certificate. The platform assigns the certificate ID, QR code, verification URL, and integrity value. Set <code className="mono">&quot;issue&quot;: false</code> to create a draft. If the organization requires approval before issuing, the response has <code className="mono">&quot;status&quot;: &quot;pending_approval&quot;</code>: the certificate is issued, emailed, and verifiable only after someone approves it in the console. Listen for <code className="mono">certificate.approved</code> or <code className="mono">certificate.rejected</code>, or poll the certificate. If the template has signature slots, the response has <code className="mono">&quot;status&quot;: &quot;pending_signatures&quot;</code>: the certificate is issued once every signatory has signed, and <code className="mono">certificate.issued</code> is sent then.</p>
          <Code>{`curl -X POST /api/v1/certificates \\
  -H "Authorization: Bearer YOUR_API_KEY" -H "content-type: application/json" \\
  -d '{
    "recipientName": "Recipient name",
    "recipientEmail": "recipient@example.com",
    "title": "Certificate title",
    "description": "Short description.",
    "type": "course-completion",
    "issuerName": "Issuer name",
    "issuerDesignation": "Issuer title",
    "issuedAt": "2026-01-01",
    "expiresAt": null,
    "sendEmail": false
  }'`}</Code>
        </Endpoint>

        <Endpoint method="GET" path="/api/v1/certificates/{certificateId}" scope="certificates:read">
          <p>Returns a certificate owned by your organization, including recipient contact details and metadata.</p>
        </Endpoint>

        <Endpoint method="POST" path="/api/v1/certificates/{certificateId}/revoke" scope="certificates:write">
          <p>Revokes a certificate. The record is kept, and later verification reports <code className="mono">revoked</code>.</p>
          <Code>{`{ "reason": "Reason for revocation", "publicReason": false, "notify": false }`}</Code>
        </Endpoint>

        <Endpoint method="GET" path="/api/v1/certificates/{certificateId}/credential" scope="certificates:read">
          <p>Returns the certificate as an <a className="text-brand-700 underline" href="https://www.imsglobal.org/spec/ob/v3p0/">Open Badges 3.0</a> credential (a W3C Verifiable Credential), signed as a VC-JWT (EdDSA, Ed25519) with your organization&apos;s key. Requires the <code className="mono">open_badges</code> plan feature (Business and Enterprise). Drafts return <code className="mono">not_issued</code> (409).</p>
          <p>Query <code className="mono">format=jwt</code> returns only the compact VC-JWT (<code className="mono">application/jwt</code>); <code className="mono">format=credential</code> returns only the credential JSON.</p>
          <Code>{`{
  "certificateId": "CERT-2026-8F7A91C4",
  "status": "valid",
  "credential": {
    "@context": ["https://www.w3.org/ns/credentials/v2", "https://purl.imsglobal.org/spec/ob/v3p0/context-3.0.3.json"],
    "id": "https://app.example.com/api/credentials/CERT-2026-8F7A91C4",
    "type": ["VerifiableCredential", "OpenBadgeCredential"],
    "issuer": { "id": "did:web:app.example.com:issuers:org_…", "type": ["Profile"], "name": "Acme Academy" },
    "validFrom": "2026-08-10T00:00:00Z",
    "credentialSubject": { "type": ["AchievementSubject"], "identifier": [{ "type": "IdentityObject", "identityType": "emailAddress", "hashed": true, "identityHash": "sha256$…", "salt": "…" }], "achievement": { … } },
    "credentialStatus": { "type": "BitstringStatusListEntry", "statusPurpose": "revocation", "statusListIndex": "42", "statusListCredential": "https://app.example.com/api/v1/status-lists/org_…" }
  },
  "jwt": "eyJhbGciOiJFZERTQSIs…",
  "keyId": "key_…",
  "signedAt": "2026-08-10T09:12:44.000Z"
}`}</Code>
        </Endpoint>

        <section className="border-t border-slate-200 py-10" id="open-badges">
          <h2 className="text-xl font-semibold">Open Badges keys and revocation status</h2>
          <div className="mt-2 space-y-3 text-sm text-slate-600">
            <p>These endpoints are public and need no API key, so verifiers can check credentials without calling AIVEERA&apos;s verify API.</p>
            <ul className="list-disc space-y-1 pl-5">
              <li><code className="mono">GET /issuers/{"{organizationId}"}/did.json</code> resolves the issuer DID <code className="mono">did:web:&lt;app host&gt;:issuers:&lt;organizationId&gt;</code>. It lists every signing key, including retired keys, so older credentials keep verifying after a key rotation.</li>
              <li><code className="mono">GET /issuers/{"{organizationId}"}/jwks.json</code> and <code className="mono">GET /.well-known/jwks.json</code> return the same public keys as a JWK Set. Each <code className="mono">kid</code> matches the <code className="mono">kid</code> in the VC-JWT header. On a verified custom domain, <code className="mono">/.well-known/did.json</code> also resolves <code className="mono">did:web:&lt;your domain&gt;</code>.</li>
              <li><code className="mono">GET /api/v1/status-lists/{"{organizationId}"}</code> returns a signed W3C Bitstring Status List (VC-JWT) with the revocation purpose. A set bit at a credential&apos;s <code className="mono">statusListIndex</code> means the certificate was revoked or replaced. Add <code className="mono">?format=json</code> for the unsigned list.</li>
              <li><code className="mono">GET /api/credentials/{"{certificateId}"}</code> returns the public credential JSON, or the VC-JWT with <code className="mono">?format=jwt</code>. This URL is also the credential&apos;s <code className="mono">id</code>.</li>
            </ul>
          </div>
        </section>

        <section className="border-t border-slate-200 py-10" id="directory">
          <h2 className="text-xl font-semibold">Directory and templates</h2>
          <p className="mt-2 text-sm text-slate-600">The same certificate scopes cover recipients, groups, and templates. Read uses <code className="mono">certificates:read</code>. Create, update, delete, and merge use <code className="mono">certificates:write</code>.</p>
        </section>
        <Endpoint method="GET" path="/api/v1/recipients" scope="certificates:read">
          <p>Lists people in the organization. Optional query <code className="mono">q</code> matches name, email, or external id.</p>
        </Endpoint>
        <Endpoint method="POST" path="/api/v1/recipients" scope="certificates:write">
          <p>Creates a recipient. <code className="mono">GET</code>, <code className="mono">PATCH</code>, and <code className="mono">DELETE</code> <code className="mono">/api/v1/recipients/{"{id}"}</code> read, replace, or remove one person. Issued certificates stay on record after a delete.</p>
        </Endpoint>
        <Endpoint method="POST" path="/api/v1/recipients/merge" scope="certificates:write">
          <Code>{`{ "primaryId": "rcp_keep", "duplicateIds": ["rcp_dup"] }`}</Code>
        </Endpoint>
        <Endpoint method="GET" path="/api/v1/groups" scope="certificates:read">
          <p>Lists groups, including <code className="mono">recipientIds</code> and nested <code className="mono">childGroupIds</code>. <code className="mono">POST</code> creates one. <code className="mono">PATCH</code> and <code className="mono">DELETE</code> <code className="mono">/api/v1/groups/{"{id}"}</code> update or remove one.</p>
        </Endpoint>
        <Endpoint method="GET" path="/api/v1/templates" scope="certificates:read">
          <p>Lists the organization&apos;s certificate templates.</p>
        </Endpoint>
        <Endpoint method="POST" path="/api/v1/email/bounces" scope="certificates:write">
          <p>Marks delivery as bounced by <code className="mono">messageId</code> or recipient <code className="mono">email</code>.</p>
        </Endpoint>

        <section className="border-t border-slate-200 py-10" id="webhooks">
          <h2 className="text-xl font-semibold">Webhooks</h2>
          <p className="mt-2 text-sm text-slate-600">Events: <code className="mono">certificate.issued</code>, <code className="mono">certificate.revoked</code>, <code className="mono">certificate.replaced</code>, <code className="mono">certificate.verified</code>, <code className="mono">certificate.expiring</code>, <code className="mono">certificate.approval_requested</code>, <code className="mono">certificate.approved</code>, <code className="mono">certificate.rejected</code>. Approval events for a bulk batch carry <code className="mono">batchId</code> and <code className="mono">certificates</code> (a count) instead of one certificate. Each delivery includes <code className="mono">x-aiveera-event</code> and <code className="mono">x-aiveera-signature: t=&lt;unix&gt;,v1=&lt;hmac&gt;</code>. Verify with the signing secret shown when that webhook was created. That secret is not an application environment variable. A failed delivery is retried after 1 minute, 5 minutes, 30 minutes, and 2 hours. Run <code className="mono">POST /api/cron/webhook-retries</code> with the cron secret to process the queue.</p>
          <div className="mt-3"><Code>{`import crypto from "node:crypto";
const signingSecret = "the secret from this webhook";
const [t, v1] = header.split(",").map((p) => p.split("=")[1]);
const expected = crypto.createHmac("sha256", signingSecret)
  .update(\`\${t}.\${rawBody}\`).digest("hex");
const valid = crypto.timingSafeEqual(Buffer.from(v1), Buffer.from(expected))
  && Date.now() / 1000 - Number(t) < 300;`}</Code></div>
        </section>

        <section className="border-t border-slate-200 py-10" id="errors">
          <h2 className="text-xl font-semibold">Errors</h2>
          <Code>{`{ "error": { "code": "insufficient_scope", "message": "This key cannot perform that action." } }`}</Code>
          <p className="mt-3 text-sm text-slate-600">Codes: <code className="mono">invalid_api_key</code> (401), <code className="mono">unauthorized</code> (401), <code className="mono">insufficient_scope</code> / <code className="mono">plan_required</code> (403), <code className="mono">not_found</code> (404), <code className="mono">issue_failed</code> / <code className="mono">revoke_failed</code> (409), <code className="mono">validation_error</code> (422), <code className="mono">rate_limited</code> (429).</p>
        </section>
      </article>
    </div>
  );
}
