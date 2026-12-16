# AIVEERA — Certificate Issuance & Verification Platform

AIVEERA is an enterprise-grade Next.js application that lets organizations **create, issue, manage and revoke** tamper-evident digital certificates, and lets **anyone verify** them by QR code, certificate ID, verification URL, PDF upload or REST API.

> Create → Issue → Share → Scan → Verify

---

## Quick start

Requires Node.js 20.9+ and PostgreSQL 13+ (`psql` on PATH or in `C:\Program Files\PostgreSQL`).

```bash
npm install
cp .env.example .env.local      # set DATABASE_URL, AUTH_SECRET, APP_URL …
npm run db:migrate              # creates the database, schema, reference data, demo accounts, default templates
npm run dev                     # or: npm run build && npm start
# open http://localhost:3000
```

### Database

The schema and seed data live in `db/postgres/` and are applied in order by `npm run db:migrate` (each file runs once and is recorded in `schema_migrations`):

| File | Contents |
|---|---|
| `001_create_database.sql` | Creates the database (the runner does this automatically) |
| `002_schema.sql` | The complete schema — 24 application tables plus the migration ledger, with constraints, deferrable foreign keys and indexes |
| `003_reference_data.sql` | Platform settings, plans, certificate types, email templates |
| `004_demo_accounts.sql` | Demo organizations and users (skip with `npm run db:migrate -- --no-demo` or `AIVEERA_SEED_DEMO=false`) |
| `005_default_templates.sql` | The 163 default designs in the template library |
| `006_ai_configuration.sql` | AI settings, providers (Anthropic, OpenAI, Google Gemini) and the Studio agents — all off until configured |
| `007_ai_design_importer.sql` | Agent that rebuilds an uploaded certificate image/PDF as an editable design |
| `008_ai_feature_agents.sql` | Agents for the other AI features, and the public per-visitor hourly limit |
| `009_ai_plans_and_costs.sql` | Monthly AI credits per plan (and updated plan prices), credits per agent, organization top-ups, model prices, public AI usage |
| `010_countries.sql` | Countries list (ISO 3166, 249 entries) used by country dropdowns, maintained in **Admin → Countries**; organizations reference it by ISO code |
| `011_hardening_and_growth.sql` | MFA policy for platform admins, data-retention settings, `ai_org_usage` (daily AI usage per organization and agent), AI credit packs and purchases, cheaper models for simple agents, user interface language, `error_events` (built-in error monitoring) |
| `012_gujarati_language.sql` | Allows Gujarati as an interface language |
| `013_multi_server.sql` | Change feed (`data_changes`), shared rate limits and scheduled-job claims, so several servers can share one database |
| `014_billing_and_sso.sql` | Stripe billing accounts and processed events (its single sign-on tables are dropped again by `020`) |
| `015_payment_providers.sql` | Payment providers (Stripe, Razorpay), the one in use, and prepaid periods |
| `016_billing_ledger.sql` | GST and invoice settings, customer billing details, coupons and their uses, transactions with invoice numbers, waiting and scheduled plan changes, renewal-reminder and receipt emails |
| `017_soft_delete.sql` | Soft delete: a `deleted_at` column on every table the application deletes from, and unique values (slug, email, coupon code, …) enforced among live rows only |
| `018_email_ses_transport.sql` | Allows `ses` as an email transport in the email log |
| `019_more_default_templates.sql` | 100 more default designs for the template library, in every page size |
| `020_remove_sso.sql` | Removes single sign-on: drops its tables and the `sso` plan feature. Sign-in is email, password and MFA |
| `028_recipient_accounts.sql` | Recipient portal (AV-73): recipient accounts, their verified emails, one-time sign-in and claim links, certificates hidden from the public profile, and the two link emails |
| `029_issuance_approval.sql` | Approval before issuing (AV-75): certificate status `pending_approval`, the approval request on certificates and bulk batches, the `certificates.approve` staff permission, approval webhook events, in-app messages (`user_notifications`) and the three approval emails |
| `030_signatories.sql` | Multiple signatories (AV-77): `signatories` (name, designation, saved signature, linked team member or email, emailed signing links), certificate status `pending_signatures`, the signatures and signing request on certificates, and the `signature_requested` / `signature_reminder` emails |
| `031_scheduled_issuance.sql` | Scheduled and recurring issuance (AV-76): certificate status `scheduled` and its send time and timezone, scheduled and canceled bulk jobs, `issuance_schedules` (group + template, every N months or years), `issuance_schedule_runs` (one row per run, safe to retry and to run on two servers) and the scheduled-issuance webhook events |
| `032_lms_integrations.sql` | LMS integration (AV-79): `lms_integrations` (LTI 1.3 registration per LMS, the tool's RSA key, optional encrypted API token), `lms_courses` (course → template, minimum grade, where the completion check continues), `lms_issuances` (one row per learner and course: the duplicate guard, with failures and their reason), `lti_nonces` (replay protection) and the `lms_integration` plan feature (Business, Enterprise) |
| `033_legal_documents.sql` | Terms & Conditions and Privacy Policy: `legal_documents` (versioned drafts, the published version, archived ones; whether a version asks every user to accept it) and `legal_acceptances` (who accepted which version, when, from where — at registration, on an invitation or in the console's acceptance window), plus starter drafts to complete in **Admin → Legal documents** |
| `034_plan_lifecycle.sql` | Plan lifecycle: plans can be added (ids no longer limited to the four built-in plans), deactivated (`status` inactive: hidden from new customers) or removed (retired while organizations are still on them, otherwise soft deleted), with a display order (`sort_order`) that also places added plans among the built-in tiers for template access. `free` and `enterprise` always stay active. Organizations already on a plan keep it and can renew it |
| `035_plan_listing.sql` | `plans.listed`: hide a plan from customers (pricing page, Plan & billing) without deactivating it — how the system plans (e.g. Enterprise) are taken off the pricing page. Administrators still assign the plan and organizations on it still see it |

| Command | What it does |
|---|---|
| `npm run db:migrate` | Apply pending files (first-time setup and upgrades) |
| `npm run db:migrate-dry` | Check the migrations without changing the database: every file is listed in `db-migrate.mjs`, all files apply to an empty database (twice, to prove they are idempotent), and the pending files apply to a copy of `DATABASE_URL` made with `pg_dump`. Scratch databases are dropped afterwards. Options: `--schema-only` (copy the schema without data), `--skip-copy`, `--no-demo` |
| `npm run db:reset` | **Development only.** Remove every table and rebuild from the files above (refuses non-local databases and `NODE_ENV=production`) |
| `npm run db:generate-seed` | Regenerate `003`/`004` from `src/lib/defaults.ts` and the demo account list |
| `npm run admin:create -- --email <address> [--name "<name>"]` | Create a platform super administrator (the only way to get one in a database migrated with `--no-demo`). The password comes from `AIVEERA_ADMIN_PASSWORD` or a hidden prompt, never the command line. `--reset-password` gives an existing super admin a new password and signs out their sessions. Recorded in the audit log |
| `npm run lint` / `npm run lint:fix` | ESLint (Next.js core-web-vitals + TypeScript rules) |
| `npm test` / `npm run test:watch` | Vitest unit tests in `tests/` |

CI (`.github/workflows/ci.yml`) runs on every push and pull request: `npm audit`, type check, lint, tests, the migration dry run, migrations (twice, to prove they are idempotent) against a PostgreSQL 16 service, and a production build.

| Role | Email | Password |
|---|---|---|
| Super administrator | `admin@aivira.io` (seeded demo address) | `Admin@12345!` |
| Organization admin (ABC Training Institute) | `owner@abc-institute.com` | `Owner@12345!` |
| Staff (limited permissions) | `staff@abc-institute.com` | `Staff@12345!` |
| Org admin of a *pending* organization | `hello@quantumskills.io` | `Owner@12345!` |

The database starts with these accounts, the reference data and the template library only — no certificates, recipients or logs. Start by picking a design in **Templates → Template library**, then issue a certificate.

- Emails are captured in the dev mailbox at **`/mailbox`** unless SMTP is configured.
- Create an API key under **API & webhooks** to try the REST API.

Copy `.env.example` to `.env.local` to configure `APP_URL`, `AUTH_SECRET`, email delivery (AWS SES with `AIVEERA_MAIL_*`, or SMTP) and `CRON_SECRET`.

### Environment files

| File | Committed | Used by |
|---|---|---|
| `.env.development` | yes (no secrets) | `next dev`, and the scripts when `NODE_ENV` is unset |
| `.env.production` | yes (no secrets) | `next build` / `next start`, and the scripts with `NODE_ENV=production` |
| `.env.local`, `.env.development.local`, `.env.production.local` | no (`.env*.local` is gitignored) | Personal overrides and secrets (`AUTH_SECRET`, `DATABASE_URL`, `CRON_SECRET`, SES keys) |

Precedence, as in Next.js (the scripts in `scripts/` follow it too): real environment variables, then `.env.<mode>.local`, `.env.local`, `.env.<mode>`, `.env`. In production prefer the host's secret manager to files, and do not copy `.env.local` to the server: it would override `.env.production`.

### First production deploy

```bash
export NODE_ENV=production                      # loads .env.production (+ .env.production.local)
npm ci
npm run db:migrate-dry                          # against a copy of the database
npm run db:migrate -- --no-demo                 # no demo accounts
npm run admin:create -- --email <admin address> # asks for the password; MFA is set up at first sign-in
npm run build && npm start                      # health check: GET /api/health
```

---

## SRS coverage

| SRS § | Requirement | Where |
|---|---|---|
| 3 | Roles: Super Admin, Org Admin, Staff (granular permissions), Recipient (optional account with magic-link sign-in, AV-73), Public verifier | `lib/auth/rbac.ts`, `/app/team`, `/me` |
| 3 (AV-73) | **Recipient portal:** sign-in by emailed one-time link (no password); every certificate issued to the recipient's verified emails across organizations, with status and replacement links; PDF, copy link, LinkedIn, Open Badge; public profile `/u/<handle>` with per-certificate hiding; add and merge emails; data export and account deletion (audited) | `/me`, `/u/[handle]`, `services/recipient-accounts.ts` |
| 4 | Email registration, email verification, login/logout, forgot/reset password, **TOTP MFA**, account lockout | `app/(auth)`, `lib/auth/*`, `/app/account` |
| 5 | Organization profile, Org ID, verification status (pending/verified/suspended/rejected), issuance gate | `/app/settings`, `/admin/organizations` |
| 6 | **AIVEERA Studio** — free-form template editor: drag/resize/rotate, smart guides, marquee & multi-select, layers, undo/redo, 10 fonts (embedded in PDFs), shapes, frames, images, logo, seal, QR, dynamic fields, 11 starter designs, page sizes, verification-readiness checks, keyboard shortcuts | `/app/templates` |
| 7–9 | Certificate creation (required + optional fields + metadata), unguessable ID `CERT-YYYY-XXXXXXXX` (never reused), verification URL, QR code | `/app/certificates/new`, `lib/crypto.ts` |
| 10, 23, 33 | Public verification by QR (camera/BarcodeDetector), ID, URL, **PDF upload**; Valid / Expired / Revoked / Replaced / Suspended / Invalid / Not found screens | `/verify`, `/verify/[id]` |
| 11, 32 | Status lifecycle, automatic expiry, immutability after issuance | `lib/certificate/status.ts` |
| 11 (AV-75) | **Approval before issuing:** organization setting (all certificates, bulk batches only, or chosen templates); certificates wait in `pending_approval` and are sealed, emailed and sent to webhooks only after someone with `certificates.approve` other than the requester approves; rejected items go back to draft with the comment; approvers and requesters are told by email and in-app message; API issuing returns `pending_approval`; audit and webhook events `certificate.approval_requested`, `certificate.approved`, `certificate.rejected` | `/app/approvals`, `/app/settings/approvals`, `services/approvals.ts`, `services/approval-queue.ts` |
| 11 (AV-77) | **Multiple signatories with e-signature capture:** organization signatories (**Settings → Signatories**: name, designation, saved signature drawn or uploaded, optionally a team member); Studio signature slots bound to a signatory; a certificate with slots waits in `pending_signatures` (after any approval) and every signatory is asked by email and in the app (team members) or through an emailed signing link (others) to review and sign; it is sealed (signatures included in the fingerprint), issued and emailed when the last one signs; reminders every 2 days (at most 3); admins can remind or replace an unavailable signatory; the verification page and API list the signatories with signing time; audit events `certificate.signature_requested`, `certificate.signed`, `certificate.signatory_replaced`, `signatory.*` | `/app/signatures`, `/app/settings/signatories`, `/sign/[token]`, `services/signatures.ts` |
| 11 (AV-79) | **LMS integration (LTI 1.3, Moodle, Canvas):** per-organization LTI 1.3 tool registrations (**Settings → Integrations**: platform issuer, client id, deployment ids, OIDC and keyset URLs; the tool's own RSA key published per connection; Canvas JSON configuration URL); LMS courses (added by the first launch or by course id) mapped to a template, with an optional minimum grade; a learner who opens the completion-locked “Get your certificate” link is issued the certificate at once (A), and with a Moodle web-service or Canvas API token completion and grade are confirmed with the LMS and a check every 15 minutes issues certificates to learners who never opened the link (B); one certificate per learner and course; failures listed with their reason and retryable; approvals and signatories apply; audit events `lms.*`; setup guides for Moodle and Canvas | `/app/settings/integrations`, `/lti/[id]/login`, `/lti/[id]/launch`, `/lti/[id]/jwks.json`, `/lti/[id]/canvas.json`, `/docs/lms/moodle`, `/docs/lms/canvas`, `services/lms.ts`, `lib/lms/*` |
| 12 | Revocation with reason, public/private reason, optional notification; record retained | Revoke dialog, `services/certificates.ts` |
| 13 | Reissue / replacement linked to original (“This certificate has been replaced”) | `/app/certificates/new?replace=…` |
| 14 | Canonical data → SHA-256 fingerprint → HMAC platform signature; integrity re-checked on every verification | `lib/certificate/integrity.ts` |
| 15 | Server-side vector PDF (pdf-lib), branding, QR, signatures, watermark for revoked/replaced, fingerprint embedded in PDF metadata | `lib/certificate/pdf.ts` |
| 16 | Share via URL, QR download, email, copy link, LinkedIn “Add to profile”, X | `components/certificate/SharePanel.tsx`, `/c/[id]` |
| 17 | Recipient management + certificate history | `/app/recipients` |
| 18 | Bulk issuance: CSV/Excel upload, field mapping, validation, duplicate detection, preview, async background job, bulk PDF + CSV manifest, email delivery | `/app/bulk` |
| 19 | Emails: issued, revoked, expiring (30/7/custom days), verification, reset, invites — admin-editable templates | `services/mail.ts`, `services/reminders.ts`, `/admin/email-templates` |
| 20 | Provider dashboard (totals, active, expired, revoked, monthly, verifications, recent activity) | `/app/dashboard` |
| 21, 25 | Certificate listing with all columns, filters, search, actions, CSV export | `/app/certificates` |
| 22 | Verification analytics: daily/monthly, source, device, country, time of day, top certificates; anonymized IPs | `/app/analytics` |
| 24 | REST API v1 with API keys (hashed, scoped), rate limiting + headers, docs | `/api/v1/*`, `/docs/api`, `/app/developers` |
| 26 | Append-only audit log (user, action, timestamp, cert ID, IP, before/after) | `/app/audit`, `/admin/audit` |
| 27 | Admin panel: users, organizations, certificates, verification monitoring & anomaly detection, categories, plans, email templates, outbox, platform & security settings, fraud reports | `/admin/*` |
| 28 | Free / Professional / Business / Enterprise plans with limits & feature gating | `/pricing`, `/app/settings/billing`, `/admin/plans` |
| 29 | Custom branding (colors, email footer, verify headline, white-label) + **custom verification domain** with DNS TXT verification | `/app/settings/branding` |
| 30 | bcrypt hashing, RBAC, JWT sessions w/ server-side revocation, MFA, API auth, rate limiting, CSRF (Server Actions origin check + SameSite), CSP/HSTS/XFO headers, enumeration protection, no deletion of issued certs | `next.config.ts`, `lib/security.ts` |
| Ph. 3 | Webhooks (HMAC-signed), API keys, custom domains, subscription billing hooks | `/app/developers` |

---

## Architecture

```
src/
  app/
    (public)/        Landing, pricing, /verify, /verify/[id], /c/[id], /report, /docs/api, /mailbox
    (auth)/          Login, MFA, register, email verification, password reset, invitations
    app/             Provider console (dashboard, certificates, bulk, templates, recipients, analytics, audit, team, developers, settings)
    admin/           Super-admin console
    api/             REST API v1, PDF/QR, bulk jobs, PDF integrity check, cron, health
  lib/
    certificate/     Isomorphic layout engine → SVG (web) + PDF (pdf-lib); status, integrity, PDF
    services/        Certificates, verification, audit, mail, webhooks, bulk, analytics, plans, reminders, search
    auth/            Sessions (JWT/jose), RBAC, MFA (TOTP), tokens
    db/              PostgreSQL store (change-tracking persistence)
  components/        UI kit, charts (Recharts), shell, certificate renderer
```

**One layout engine, two renderers.** `lib/certificate/layout.ts` computes vector primitives once; `CertificateSvg` renders them in the browser and `pdf.ts` renders them with pdf-lib — the PDF always matches the preview.

**Persistence.** All data access goes through `getDb()` / `mutate()` in `lib/db/store.ts`, backed by PostgreSQL (`lib/db/postgres.ts`). Each server keeps a working copy of the operational tables and pulls the rows other servers changed (the `data_changes` feed, at most every `AIVEERA_SYNC_MS`, default 100 ms). `mutate()` takes a database-wide lock, applies the change and writes only the changed rows in one transaction, so servers never overwrite each other; a failed save rolls back and the copy is reloaded. Audit, verification, email and webhook logs are never held in memory (`lib/db/logs.ts`), and rate limits are counted in the database. Certificates, recipients, users and templates are still part of the working copy.

### Scheduled jobs

Expiry reminders, data retention, webhook retries and cleanup run on the app servers (`lib/services/scheduler.ts`); each run is claimed in `scheduled_jobs`, so it happens once however many servers there are. Status is shown in **Admin → System health**. To use an external scheduler instead, set `AIVEERA_SCHEDULER=off` and call:

```bash
curl -X POST http://localhost:3000/api/cron/expiry-reminders -H "x-cron-secret: $CRON_SECRET"   # daily
curl -X POST http://localhost:3000/api/cron/retention -H "x-cron-secret: $CRON_SECRET"          # daily
curl -X POST http://localhost:3000/api/cron/webhook-retries -H "x-cron-secret: $CRON_SECRET"    # every minute
curl -X POST http://localhost:3000/api/cron/plan-expiry -H "x-cron-secret: $CRON_SECRET"        # hourly: starts scheduled Razorpay periods, sends renewal reminders, ends expired plans
curl -X POST http://localhost:3000/api/cron/signing-certificates -H "x-cron-secret: $CRON_SECRET" # daily: PDF signing certificate expiry reminders
curl -X POST http://localhost:3000/api/cron/signature-reminders -H "x-cron-secret: $CRON_SECRET"  # daily: reminders to signatories who have not signed (AV-77)
curl -X POST http://localhost:3000/api/cron/lms-sync -H "x-cron-secret: $CRON_SECRET"             # every 15 minutes: LMS completion check, issues missing certificates (AV-79)
```

### Payments (Stripe or Razorpay)

Plans and AI credit packs are paid through the provider chosen in **Admin → Payments**. Plans and credits change only after the provider confirms the payment. Keys are stored encrypted (with a key derived from `AUTH_SECRET`, like the AI provider keys) and are never shown again.

1. In **Admin → Payments**, enter the provider's keys (use test keys first). Saving asks the provider whether they work. Choose the currency; prices are kept in US dollars and converted to rupees with a daily rate (frankfurter.app, refreshed every 6 hours, plus an optional margin set under **Tax, invoices and exchange rate**). The rate entered on the page is used when automatic rates are off or the last automatic rate is more than 72 hours old.
2. Add the webhook in the provider's dashboard, and save its signing secret on the same page:
   - Stripe: `https://<your domain>/api/stripe/webhook` with `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.*`, `invoice.paid`, `charge.refunded` and `charge.dispute.*`. Also turn on the customer portal so **Manage billing** works.
   - Razorpay: `https://<your domain>/api/razorpay/webhook` with `order.paid`, `payment.captured`, `refund.processed` and `payment.dispute.*`.

   **Test webhook** sends a signed sample event to your own endpoint and tells you whether the secret matches. Saved keys and the webhook secret can be removed on the same page (keys only while the provider is not in use and no plan runs through it).
3. Choose the provider to use.

| | Stripe | Razorpay |
| --- | --- | --- |
| Checkout | Stripe's page | Razorpay window on the billing page |
| Plans | Subscription, renews automatically | Paid in advance for a month or year; the customer renews (banner from 7 days before the end) |
| Changing plan or billing cycle | Prorated by Stripe; when the bank wants approval (usual for Indian cards) the change waits, the billing page shows it with **Approve payment**, and it applies once paid | The unused part of the current period is deducted; when that covers the whole new price (a downgrade), the new plan is scheduled to start when the current period ends |
| Renewal reminders | Stripe's own emails | Emails to the organization admins 7 days and 1 day before the end, and when it ends |
| End | When the subscription is cancelled | Back to the free plan 3 days after the period ended (`plan-expiry` job) |

Payments are also confirmed when the customer returns from checkout, so they work without webhooks, but a customer who closes the browser is only served by the webhook. Switching the provider affects new payments only: running Stripe subscriptions stay managed by Stripe, and a running Razorpay period has to end before the plan can be bought through Stripe.

`STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` still work while nothing is saved for Stripe. Without a provider, development runs in sandbox mode (changes apply instantly and nothing is charged, and transactions are marked as sandbox); in production billing is off unless `BILLING_SANDBOX=true`. A plan set by hand in **Admin → Organizations** is refused while a Stripe subscription for another plan is running, so Stripe cannot overwrite it.

**GST and invoices.** Under **Admin → Payments → Tax, invoices and exchange rate**, set the seller's legal name, GSTIN, address and state and the invoice number prefix. With GST on, 18% (configurable) is added on top of the price for customers in India: CGST and SGST when the customer is in the seller's state, IGST otherwise. Customers add their legal name, GSTIN and state under **Plan & billing → Invoice details**; the price, discount and tax are shown before every payment. Every payment gets an invoice number per financial year (`PREFIX/2026-27/00001`) and refunds get credit notes (`PREFIX-CN/…`). Invoices and credit notes are PDFs, listed with a CSV export under **Settings → Transactions** for the organization and **Admin → Transactions** for all; a receipt email is sent after each payment.

**Coupons.** Created in **Admin → Coupons**: a percentage or a US-dollar amount, for plans, credits or both, limited to some plans or billing cycles, for the first payment, some months or every payment, with start and end dates and limits in total and per organization. Customers enter the code before paying; it works with both providers (Stripe's own promotion-code box is not used). Codes that have been used cannot be deleted, only turned off.

**Refunds and disputes.** **Admin → Transactions → Refund** refunds all or part of a payment through the provider and issues a credit note. A full refund of AI credits (or a lost dispute) removes the unused credits; a refund of a plan can also end the plan. Refunds made in the provider's dashboard and disputes (chargebacks) are recorded through the webhook.

**Yearly discount.** In **Admin → Plans**, typing a yearly discount fills in the yearly price; plan cards show the saving.

### Security and operations

- **MFA for platform admins.** With *Require MFA for platform administrators* on (default, **Admin → Platform & security**), a super admin without MFA can only open **My account** until they enrol; the policy also blocks turning MFA off.
- **Sign-in throttling** per IP (20/min, 100/hour) and per email (8/min), plus per-IP limits on MFA codes.
- **Content Security Policy** with a per-request nonce (`src/proxy.ts`): no inline scripts are allowed except Next.js's own, which carry the nonce. Every page is therefore rendered per request.
- **Data retention.** Audit, verification, email and webhook logs older than the configured days (**Admin → Platform & security → Data retention**) are archived to `data/archives/*.jsonl.gz` (optional) and deleted by the retention job or the *Run now* button.
- **Error monitoring.** Server errors (`src/instrumentation.ts`) and browser errors (error boundaries → `/api/errors`) are grouped by fingerprint in `error_events` and shown in **Admin → System health**; platform admins get at most one alert email per error per hour. To use Sentry instead, add `@sentry/nextjs` and call it from the same two places.
- **Organization offboarding.** Organizations can download a JSON export of their data (**Settings**). Platform admins can delete an organization (**Admin → Organizations → organization → Delete**): certificates, templates, recipients, keys and members only in that organization are removed, certificate numbers are retired so they can never be reused, and verification/audit history is kept anonymized.

### Languages

The interface is available in English, Gujarati, Hindi, Spanish and French (switcher in the console header, the user menu on phones, the public header and the sign-in pages). The choice is saved in a cookie and on the user's profile; first-time visitors get their browser's language when it is supported.

- `src/lib/i18n/messages/*.ts` – console chrome, sign-in and public verification pages (`t("key")`).
- `src/lib/i18n/text/*.json` – every other screen and the server messages, keyed by the English text: `tr("Showing {0} of {1}", a, b)`, or `tr.message(error)` for a finished sentence. Text without a translation stays English.
- `src/lib/i18n/emails.ts` – account emails in the reader's language. A template edited in **Admin → Email templates** is sent as edited.

To add a language: add its files there, then its code to `dictionaries.ts` and `Locale`. Not translated: API docs and API responses, certificate emails to recipients, editor icon names and text presets, and date formats.

Certificates themselves can be in any of these scripts: the PDF renderer falls back to Noto fonts for Devanagari, Bengali, Tamil, Telugu, Gujarati, Arabic, Hebrew, Thai, Cyrillic, Greek, Vietnamese, Chinese, Japanese and Korean. Scripts that need shaping (Indic, Arabic, Hebrew, Thai) are drawn exactly as shaped, and their text can be selected, searched and copied.

### API example
```bash
# create a key under API & webhooks first
curl -H "Authorization: Bearer $AIVEERA_API_KEY" http://localhost:3000/api/v1/certificates/CERT-2026-XXXXXXXX/verify
curl -H "Authorization: Bearer $AIVEERA_API_KEY" http://localhost:3000/api/v1/certificates
```

## Brand

The official AIVEERA logo artwork lives in `assets/brand/aiveera-logo-source.png`.
`node scripts/process-logo.mjs` cuts that transparent artwork and generates every asset in `public/brand/`:
symbol, wordmark, tagline, horizontal lockups (with and without tagline), stacked logo, dark-background variants and the
app icon, plus the favicon (`src/app/icon.png`) and Apple touch icon. Re-run it whenever the source artwork changes.

## AI configuration

AI features are provider-agnostic and configured entirely in **Admin → AI configuration** (stored in `ai_settings`, `ai_providers`, `ai_agents`):

- **Providers** — any AI platform. `anthropic` protocol uses the Anthropic SDK; `openai` protocol uses the OpenAI SDK and also covers Google Gemini, Azure OpenAI, Groq, Mistral, OpenRouter, DeepSeek, xAI and Ollama through their base URL. API keys are encrypted with AES-256-GCM (derived from `AUTH_SECRET`), shown only as their last four characters and never written to audit logs. *Load models* lists the models a key can use.
- **Agents** — each AI feature runs a named agent that sets its provider, model, instructions, max tokens and optional reasoning effort / temperature. Changes apply immediately; nothing about models or prompts is hard-coded.
- **Platform switch** — turns every AI entry point on or off, with a per-organization daily request limit and a per-visitor hourly limit for the public features.

The Studio **AI design assistant** uses two agents: `studio-template-picker` (chooses a library design) and `studio-designer` (edits colours, fonts, wording and layout; follow-ups refine the current design, and each result is one undoable step). Every request is audited as `ai.design_assist` with token usage.

To turn it on: add the key to a provider, enable it, point the two agents at it (and pick a model), then enable the platform switch.

### AI features

| Where | Feature | Agent |
|---|---|---|
| Studio | Design assistant (describe → library design → edits), Import a design (image/PDF → editable), Translate design | `studio-template-picker`, `studio-designer`, `studio-design-importer`, `design-translator` |
| Issue certificate, Bulk issuance | Write with AI for title and description | `certificate-writer` |
| Bulk issuance | Suggest column mapping (headers + masked samples); smart data checks run in the browser without AI | `bulk-mapper` |
| Analytics | Ask your data (answers from aggregated statistics only) | `data-analyst` |
| Audit log (org & admin) | Explain an event, summarize activity | `audit-explainer` |
| Admin · Template library | Suggest name, description, category and type | `template-tagger` |
| Admin · Fraud reports | Analyze a report (credibility, signals, next step) | `fraud-triage` |
| Admin · Organizations | Approval review of a pending organization | `org-reviewer` |
| Admin · Email templates | Write or rewrite the main or A/B version (unknown variables are removed) | `email-writer` |
| Public verify | Check a document (photo/scan read and compared with the record), verification assistant | `document-reader`, `verification-assistant` |

Guardrails: AI only suggests — nothing is saved, issued or decided until a person confirms; issued certificates are never changed. Each feature sends the minimum data it needs (no recipient emails; reporter emails masked; analytics as aggregates). Organization runs are audited (`ai.*` actions, filter **AI** in the audit log) and count toward the daily limit; public runs are rate-limited per visitor.

### AI credits and cost

Plans include monthly AI credits (Free 20 · Professional 300 · Business 1,000 · Enterprise unlimited), and each agent costs credits per use (`ai_agents.credit_cost`). A run is refused when the organization's allowance (plan + `organizations.ai_extra_credits`) for the calendar month would be exceeded; the per-day request limit remains as a safety cap. Every run records its tokens, credits and USD cost (from `ai_model_prices`) in the audit log; public runs are totalled per day in `ai_public_usage`. **Admin → AI configuration** shows this month's cost by feature and organization against plan revenue; organizations see their meter on **Settings → Plan & billing**.

Usage is recorded per day, organization and agent in `ai_org_usage`, so limits are checked without scanning the audit log. Organization admins see a banner at 80% of the month's credits (and get one email per month), and can buy top-up packs (**Settings → Plan & billing**; packs are managed in **Admin → Plans**, paid through the chosen provider, or applied instantly in sandbox mode; purchased credits expire at the end of the month). Simple agents (wording, field mapping, tagging) default to a cheaper model, and the Studio's template catalog is sent as a cached prompt prefix, so repeated design requests cost less. Long Studio requests stream their progress and can be cancelled; cancelled runs use no credits.
