-- =============================================================================================
-- AIVEERA database schema (PostgreSQL 13+)
--
-- One consolidated, authoritative schema. Apply with `npm run db:setup` (or db:reset in development).
--
-- Conventions
--   * Primary keys are application-generated text ids with a type prefix (org_, usr_, crt_ …).
--   * Columns are snake_case; nested value objects (branding, design, metadata, audit payloads) are JSONB
--     using the application's camelCase keys.
--   * Every foreign key is DEFERRABLE INITIALLY DEFERRED: the application saves a whole unit of work in one
--     transaction and integrity is checked at COMMIT, so statement order inside a transaction never matters.
--   * Issued certificates and audit logs are never deleted by the application.
-- =============================================================================================

BEGIN;

-- ---------------------------------------------------------------------------------------------
-- Migration ledger (written by scripts/db-migrate.mjs)
-- ---------------------------------------------------------------------------------------------
CREATE TABLE schema_migrations (
  filename   text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE schema_migrations IS 'SQL files applied by scripts/db-migrate.mjs. A row means the file is skipped next time.';

-- ---------------------------------------------------------------------------------------------
-- Platform configuration
-- ---------------------------------------------------------------------------------------------
CREATE TABLE platform_settings (
  id                            boolean PRIMARY KEY DEFAULT true CHECK (id),
  platform_name                 text    NOT NULL,
  support_email                 text    NOT NULL,
  allow_registration            boolean NOT NULL DEFAULT true,
  require_org_verification      boolean NOT NULL DEFAULT true,
  require_email_verification    boolean NOT NULL DEFAULT true,
  enforce_mfa_for_privileged    boolean NOT NULL DEFAULT false,
  session_hours                 integer NOT NULL DEFAULT 12  CHECK (session_hours BETWEEN 1 AND 720),
  password_min_length           integer NOT NULL DEFAULT 10  CHECK (password_min_length BETWEEN 8 AND 128),
  max_failed_logins             integer NOT NULL DEFAULT 5   CHECK (max_failed_logins BETWEEN 1 AND 100),
  verify_rate_limit_per_minute  integer NOT NULL DEFAULT 30  CHECK (verify_rate_limit_per_minute > 0),
  api_rate_limit_per_minute     integer NOT NULL DEFAULT 120 CHECK (api_rate_limit_per_minute > 0),
  not_found_threshold           integer NOT NULL DEFAULT 10  CHECK (not_found_threshold > 0),
  maintenance_banner            text    NOT NULL DEFAULT ''
);
COMMENT ON TABLE platform_settings IS 'Singleton row of platform-wide settings managed by super administrators.';

CREATE TABLE plans (
  id                text PRIMARY KEY CHECK (id IN ('free', 'professional', 'business', 'enterprise')),
  name              text NOT NULL,
  description       text NOT NULL,
  price_monthly     numeric(10, 2) CHECK (price_monthly >= 0),
  price_yearly      numeric(10, 2) CHECK (price_yearly >= 0),
  certificate_limit integer NOT NULL CHECK (certificate_limit >= -1),
  staff_limit       integer NOT NULL CHECK (staff_limit >= -1),
  features          text[]  NOT NULL DEFAULT '{}',
  highlight         boolean NOT NULL DEFAULT false,
  CONSTRAINT plans_features_chk CHECK (features <@ ARRAY[
    'custom_branding', 'bulk', 'email_delivery', 'analytics', 'advanced_analytics',
    'advanced_templates', 'api', 'webhooks', 'custom_domain', 'sso', 'priority_support'
  ]::text[])
);
COMMENT ON COLUMN plans.certificate_limit IS 'Certificates per month; -1 = unlimited.';
COMMENT ON COLUMN plans.staff_limit IS 'Team members; -1 = unlimited.';

CREATE TABLE categories (
  id          text PRIMARY KEY,
  name        text    NOT NULL,
  slug        text    NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  description text    NOT NULL DEFAULT '',
  active      boolean NOT NULL DEFAULT true
);
COMMENT ON TABLE categories IS 'Certificate types offered to every organization (Course Completion, Award, …).';

CREATE TABLE email_templates (
  key         text PRIMARY KEY,
  name        text   NOT NULL,
  description text   NOT NULL DEFAULT '',
  subject     text   NOT NULL,
  body        text   NOT NULL,
  subject_b   text,
  body_b      text,
  variables   text[] NOT NULL DEFAULT '{}',
  updated_at  timestamptz NOT NULL DEFAULT now()
);
COMMENT ON COLUMN email_templates.subject_b IS 'Optional A/B variant; used for half of sends when subject_b and body_b are both set.';

-- ---------------------------------------------------------------------------------------------
-- Tenants and identity
-- ---------------------------------------------------------------------------------------------
CREATE TABLE organizations (
  id                     text PRIMARY KEY,
  org_code               text NOT NULL UNIQUE,
  name                   text NOT NULL,
  slug                   text NOT NULL UNIQUE,
  logo                   text,
  website                text NOT NULL DEFAULT '',
  email                  text NOT NULL DEFAULT '',
  phone                  text NOT NULL DEFAULT '',
  address                text NOT NULL DEFAULT '',
  country                text NOT NULL DEFAULT '',
  description            text NOT NULL DEFAULT '',
  registration_number    text NOT NULL DEFAULT '',
  verification_status    text NOT NULL CHECK (verification_status IN ('pending', 'verified', 'suspended', 'rejected')),
  verification_note      text,
  plan_id                text NOT NULL REFERENCES plans (id) DEFERRABLE INITIALLY DEFERRED,
  billing_cycle          text NOT NULL DEFAULT 'yearly' CHECK (billing_cycle IN ('monthly', 'yearly')),
  branding               jsonb NOT NULL,
  custom_domain          text UNIQUE,
  custom_domain_verified boolean NOT NULL DEFAULT false,
  settings               jsonb NOT NULL,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);
COMMENT ON COLUMN organizations.branding IS 'primaryColor, accentColor, verifyHeadline, emailFooter, hidePoweredBy.';
COMMENT ON COLUMN organizations.settings IS 'sendIssueEmail, notifyOnRevoke, expiryReminders, reminderDays, publicRevocationReason.';
CREATE INDEX organizations_plan_id_idx ON organizations (plan_id);
CREATE INDEX organizations_verification_status_idx ON organizations (verification_status);

CREATE TABLE users (
  id                 text PRIMARY KEY,
  name               text NOT NULL,
  email              text NOT NULL,
  password_hash      text,
  role               text NOT NULL CHECK (role IN ('super_admin', 'org_admin', 'staff')),
  status             text NOT NULL CHECK (status IN ('active', 'suspended', 'invited')),
  organization_id    text REFERENCES organizations (id) DEFERRABLE INITIALLY DEFERRED,
  permissions        text[]  NOT NULL DEFAULT '{}',
  email_verified     boolean NOT NULL DEFAULT false,
  mfa_enabled        boolean NOT NULL DEFAULT false,
  mfa_secret         text,
  mfa_pending_secret text,
  session_version    integer NOT NULL DEFAULT 1 CHECK (session_version >= 1),
  failed_logins      integer NOT NULL DEFAULT 0 CHECK (failed_logins >= 0),
  locked_until       timestamptz,
  last_login_at      timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_permissions_chk CHECK (permissions <@ ARRAY[
    'certificates.view', 'certificates.create', 'certificates.edit_draft', 'certificates.issue',
    'certificates.download', 'certificates.revoke', 'templates.manage', 'recipients.manage', 'reports.view'
  ]::text[]),
  CONSTRAINT users_org_required_chk CHECK (
    (role = 'super_admin' AND organization_id IS NULL)
    OR (role IN ('org_admin', 'staff') AND organization_id IS NOT NULL)
  )
);
COMMENT ON COLUMN users.password_hash IS 'bcrypt hash. NULL for invited users who have not set a password yet.';
COMMENT ON COLUMN users.organization_id IS 'The organization the user is currently working in (their memberships list all organizations).';
COMMENT ON COLUMN users.role IS 'Platform role (super_admin) or the role inside the current organization.';
COMMENT ON COLUMN users.session_version IS 'Incremented to revoke every outstanding session token.';
CREATE UNIQUE INDEX users_email_lower_uidx ON users (lower(email));
CREATE INDEX users_organization_id_idx ON users (organization_id);

CREATE TABLE memberships (
  id              text PRIMARY KEY,
  user_id         text NOT NULL REFERENCES users (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  organization_id text NOT NULL REFERENCES organizations (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  role            text NOT NULL CHECK (role IN ('org_admin', 'staff')),
  status          text NOT NULL CHECK (status IN ('active', 'suspended', 'invited')),
  permissions     text[] NOT NULL DEFAULT '{}',
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, organization_id)
);
COMMENT ON TABLE memberships IS 'A user''s role in each organization they belong to (one person can work for several organizations).';
CREATE INDEX memberships_organization_id_idx ON memberships (organization_id);

CREATE TABLE auth_tokens (
  id         text PRIMARY KEY,
  type       text NOT NULL CHECK (type IN ('email_verify', 'password_reset', 'invite')),
  user_id    text NOT NULL REFERENCES users (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON COLUMN auth_tokens.token_hash IS 'SHA-256 of the one-time token; the token itself is only ever emailed.';
CREATE INDEX auth_tokens_user_id_idx ON auth_tokens (user_id);

-- ---------------------------------------------------------------------------------------------
-- Templates
-- ---------------------------------------------------------------------------------------------
CREATE TABLE platform_templates (
  id           text PRIMARY KEY,
  name         text    NOT NULL,
  description  text    NOT NULL DEFAULT '',
  category     text    NOT NULL,
  type         text    NOT NULL,
  status       text    NOT NULL CHECK (status IN ('draft', 'published', 'archived')),
  min_plan     text    NOT NULL REFERENCES plans (id) DEFERRABLE INITIALLY DEFERRED,
  featured     boolean NOT NULL DEFAULT false,
  sort_order   integer NOT NULL DEFAULT 0,
  canvas       jsonb   NOT NULL,
  builtin_key  text UNIQUE,
  version      integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by   text REFERENCES users (id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);
COMMENT ON TABLE platform_templates IS 'Template library curated by super administrators and offered to every organization.';
COMMENT ON COLUMN platform_templates.builtin_key IS 'Key of the default design this row was loaded from; NULL for designs created by administrators.';
CREATE INDEX platform_templates_gallery_idx ON platform_templates (status, featured DESC, sort_order);

CREATE TABLE certificate_templates (
  id              text PRIMARY KEY,
  organization_id text NOT NULL REFERENCES organizations (id) DEFERRABLE INITIALLY DEFERRED,
  name            text NOT NULL,
  type            text NOT NULL,
  description     text NOT NULL DEFAULT '',
  status          text NOT NULL CHECK (status IN ('active', 'archived')),
  design          jsonb NOT NULL,
  version         integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by      text NOT NULL REFERENCES users (id) DEFERRABLE INITIALLY DEFERRED,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE certificate_templates IS 'An organization''s own templates. Issued certificates keep a frozen copy of the design.';
CREATE INDEX certificate_templates_organization_idx ON certificate_templates (organization_id, status);

-- ---------------------------------------------------------------------------------------------
-- Recipients
-- ---------------------------------------------------------------------------------------------
CREATE TABLE recipients (
  id              text PRIMARY KEY,
  organization_id text NOT NULL REFERENCES organizations (id) DEFERRABLE INITIALLY DEFERRED,
  name            text NOT NULL,
  email           text,
  phone           text,
  external_id     text,
  department      text,
  program         text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX recipients_organization_idx ON recipients (organization_id);
CREATE INDEX recipients_email_idx ON recipients (organization_id, lower(email));

CREATE TABLE recipient_groups (
  id              text PRIMARY KEY,
  organization_id text NOT NULL REFERENCES organizations (id) DEFERRABLE INITIALLY DEFERRED,
  name            text NOT NULL,
  description     text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX recipient_groups_organization_idx ON recipient_groups (organization_id);

CREATE TABLE recipient_group_members (
  group_id     text NOT NULL REFERENCES recipient_groups (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  recipient_id text NOT NULL REFERENCES recipients (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  PRIMARY KEY (group_id, recipient_id)
);
CREATE INDEX recipient_group_members_recipient_idx ON recipient_group_members (recipient_id);

CREATE TABLE recipient_group_children (
  group_id       text NOT NULL REFERENCES recipient_groups (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  child_group_id text NOT NULL REFERENCES recipient_groups (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  PRIMARY KEY (group_id, child_group_id),
  CONSTRAINT recipient_group_children_no_self CHECK (group_id <> child_group_id)
);
CREATE INDEX recipient_group_children_child_idx ON recipient_group_children (child_group_id);

-- ---------------------------------------------------------------------------------------------
-- Certificates
-- ---------------------------------------------------------------------------------------------
CREATE TABLE bulk_jobs (
  id              text PRIMARY KEY,
  organization_id text NOT NULL REFERENCES organizations (id) DEFERRABLE INITIALLY DEFERRED,
  type            text NOT NULL DEFAULT 'bulk_issue' CHECK (type IN ('bulk_issue')),
  status          text NOT NULL CHECK (status IN ('queued', 'processing', 'completed', 'failed')),
  template_id     text NOT NULL REFERENCES certificate_templates (id) DEFERRABLE INITIALLY DEFERRED,
  total           integer NOT NULL DEFAULT 0 CHECK (total >= 0),
  processed       integer NOT NULL DEFAULT 0 CHECK (processed >= 0),
  succeeded       integer NOT NULL DEFAULT 0 CHECK (succeeded >= 0),
  failed          integer NOT NULL DEFAULT 0 CHECK (failed >= 0),
  errors          jsonb   NOT NULL DEFAULT '[]'::jsonb,
  certificate_ids text[]  NOT NULL DEFAULT '{}',
  options         jsonb   NOT NULL,
  created_by      text NOT NULL REFERENCES users (id) DEFERRABLE INITIALLY DEFERRED,
  created_at      timestamptz NOT NULL DEFAULT now(),
  completed_at    timestamptz
);
COMMENT ON COLUMN bulk_jobs.errors IS '[{row, message}] for rows that could not be issued.';
CREATE INDEX bulk_jobs_organization_idx ON bulk_jobs (organization_id, created_at DESC);

CREATE TABLE certificates (
  id                    text PRIMARY KEY,
  certificate_number    text NOT NULL UNIQUE CHECK (certificate_number ~ '^CERT-[0-9]{4}-[0-9A-Z]{8}$'),
  organization_id       text NOT NULL REFERENCES organizations (id) DEFERRABLE INITIALLY DEFERRED,
  template_id           text NOT NULL REFERENCES certificate_templates (id) DEFERRABLE INITIALLY DEFERRED,
  recipient_id          text NOT NULL REFERENCES recipients (id) DEFERRABLE INITIALLY DEFERRED,
  recipient_name        text NOT NULL,
  recipient_email       text,
  recipient_external_id text,
  title                 text NOT NULL,
  description           text NOT NULL DEFAULT '',
  type                  text NOT NULL,
  course_name           text,
  course_duration       text,
  grade                 text,
  credential_level      text,
  metadata              jsonb NOT NULL DEFAULT '{}'::jsonb,
  issuer_name           text NOT NULL,
  issuer_designation    text NOT NULL DEFAULT '',
  issued_at             date NOT NULL,
  expires_at            date CHECK (expires_at IS NULL OR expires_at >= issued_at),
  status                text NOT NULL CHECK (status IN ('draft', 'issued', 'revoked', 'suspended', 'replaced', 'invalid')),
  design                jsonb NOT NULL,
  certificate_hash      text,
  signature             text,
  verification_url      text NOT NULL,
  replaced_by_id        text REFERENCES certificates (id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  replaces_id           text REFERENCES certificates (id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  revoked_at            timestamptz,
  revoked_by            text,
  revocation_reason     text,
  revocation_public     boolean NOT NULL DEFAULT false,
  suspended_reason      text,
  verification_count    integer NOT NULL DEFAULT 0 CHECK (verification_count >= 0),
  last_verified_at      timestamptz,
  email_sent_at         timestamptz,
  reminders_sent        integer[] NOT NULL DEFAULT '{}',
  batch_id              text REFERENCES bulk_jobs (id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  created_by            text NOT NULL REFERENCES users (id) DEFERRABLE INITIALLY DEFERRED,
  issued_by             text REFERENCES users (id) DEFERRABLE INITIALLY DEFERRED,
  issued_timestamp      timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT certificates_issued_sealed_chk CHECK (status = 'draft' OR (certificate_hash IS NOT NULL AND signature IS NOT NULL)),
  CONSTRAINT certificates_revoked_chk CHECK (status <> 'revoked' OR revoked_at IS NOT NULL)
);
COMMENT ON TABLE certificates IS 'Issued certificates are immutable and never deleted; only drafts can be removed.';
COMMENT ON COLUMN certificates.design IS 'Frozen copy of the template design at issuance.';
COMMENT ON COLUMN certificates.certificate_hash IS 'SHA-256 fingerprint of the canonical certificate data.';
COMMENT ON COLUMN certificates.signature IS 'HMAC platform signature of the fingerprint.';
COMMENT ON COLUMN certificates.revoked_by IS 'User id, or "api" when revoked through an API key.';
COMMENT ON COLUMN certificates.recipient_name IS 'Recipient details are copied at issuance so later recipient edits never alter issued certificates.';
CREATE INDEX certificates_organization_idx ON certificates (organization_id, created_at DESC);
CREATE INDEX certificates_organization_status_idx ON certificates (organization_id, status);
CREATE INDEX certificates_recipient_idx ON certificates (recipient_id);
CREATE INDEX certificates_template_idx ON certificates (template_id);
CREATE INDEX certificates_batch_idx ON certificates (batch_id) WHERE batch_id IS NOT NULL;
CREATE INDEX certificates_expiry_idx ON certificates (expires_at) WHERE status = 'issued' AND expires_at IS NOT NULL;

CREATE TABLE retired_certificate_numbers (
  certificate_number text PRIMARY KEY,
  retired_at         timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE retired_certificate_numbers IS 'Numbers of deleted drafts. A certificate number is never reused.';

-- ---------------------------------------------------------------------------------------------
-- Verification, fraud and audit
-- ---------------------------------------------------------------------------------------------
CREATE TABLE verification_logs (
  id                 text PRIMARY KEY,
  certificate_id     text REFERENCES certificates (id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  certificate_number text NOT NULL,
  organization_id    text REFERENCES organizations (id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  method             text NOT NULL CHECK (method IN ('qr', 'id', 'url', 'api', 'pdf')),
  result             text NOT NULL CHECK (result IN ('valid', 'expired', 'revoked', 'replaced', 'suspended', 'invalid', 'not_found')),
  verified_at        timestamptz NOT NULL DEFAULT now(),
  ip_address         text NOT NULL,
  user_agent         text NOT NULL DEFAULT '',
  device             text NOT NULL CHECK (device IN ('desktop', 'mobile', 'tablet', 'bot', 'api')),
  country            text NOT NULL DEFAULT ''
);
COMMENT ON COLUMN verification_logs.ip_address IS 'Anonymised (last octet removed) before storage.';
CREATE INDEX verification_logs_certificate_idx ON verification_logs (certificate_id);
CREATE INDEX verification_logs_organization_idx ON verification_logs (organization_id, verified_at DESC);
CREATE INDEX verification_logs_verified_at_idx ON verification_logs (verified_at DESC);

CREATE TABLE fraud_reports (
  id                 text PRIMARY KEY,
  certificate_number text NOT NULL,
  reporter_name      text,
  reporter_email     text,
  reason             text NOT NULL,
  details            text NOT NULL DEFAULT '',
  status             text NOT NULL CHECK (status IN ('open', 'investigating', 'resolved', 'dismissed')),
  resolution         text,
  ip_address         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  resolved_at        timestamptz
);
COMMENT ON COLUMN fraud_reports.certificate_number IS 'As typed by the reporter; may not match an existing certificate.';
CREATE INDEX fraud_reports_status_idx ON fraud_reports (status, created_at DESC);

CREATE TABLE audit_logs (
  id                 text PRIMARY KEY,
  user_id            text REFERENCES users (id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  user_name          text,
  organization_id    text REFERENCES organizations (id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  action             text NOT NULL,
  entity_type        text NOT NULL,
  entity_id          text,
  certificate_number text,
  ip_address         text,
  user_agent         text,
  previous_value     jsonb,
  new_value          jsonb,
  metadata           jsonb,
  created_at         timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE audit_logs IS 'Append-only audit trail with before/after values. Never updated or deleted by the application.';
CREATE INDEX audit_logs_organization_idx ON audit_logs (organization_id, created_at DESC);
CREATE INDEX audit_logs_created_at_idx ON audit_logs (created_at DESC);
CREATE INDEX audit_logs_entity_idx ON audit_logs (entity_type, entity_id);
CREATE INDEX audit_logs_certificate_number_idx ON audit_logs (certificate_number) WHERE certificate_number IS NOT NULL;

-- ---------------------------------------------------------------------------------------------
-- Integrations and messaging
-- ---------------------------------------------------------------------------------------------
CREATE TABLE api_keys (
  id              text PRIMARY KEY,
  organization_id text NOT NULL REFERENCES organizations (id) DEFERRABLE INITIALLY DEFERRED,
  name            text NOT NULL,
  prefix          text NOT NULL,
  key_hash        text NOT NULL,
  scopes          text[] NOT NULL DEFAULT '{}',
  created_by      text NOT NULL REFERENCES users (id) DEFERRABLE INITIALLY DEFERRED,
  created_at      timestamptz NOT NULL DEFAULT now(),
  last_used_at    timestamptz,
  revoked_at      timestamptz,
  request_count   integer NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  CONSTRAINT api_keys_scopes_chk CHECK (scopes <@ ARRAY['verify:read', 'certificates:read', 'certificates:write']::text[])
);
COMMENT ON COLUMN api_keys.key_hash IS 'SHA-256 of the secret key; the key is shown once at creation.';
CREATE INDEX api_keys_organization_idx ON api_keys (organization_id);
CREATE INDEX api_keys_prefix_idx ON api_keys (prefix);

CREATE TABLE webhooks (
  id               text PRIMARY KEY,
  organization_id  text NOT NULL REFERENCES organizations (id) DEFERRABLE INITIALLY DEFERRED,
  url              text NOT NULL CHECK (url ~ '^https?://'),
  events           text[] NOT NULL DEFAULT '{}',
  secret           text NOT NULL,
  active           boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  last_delivery_at timestamptz,
  failure_count    integer NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
  CONSTRAINT webhooks_events_chk CHECK (events <@ ARRAY[
    'certificate.issued', 'certificate.revoked', 'certificate.replaced', 'certificate.verified', 'certificate.expiring'
  ]::text[])
);
CREATE INDEX webhooks_organization_idx ON webhooks (organization_id);

CREATE TABLE webhook_deliveries (
  id              text PRIMARY KEY,
  webhook_id      text NOT NULL REFERENCES webhooks (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  organization_id text NOT NULL REFERENCES organizations (id) DEFERRABLE INITIALLY DEFERRED,
  event           text NOT NULL CHECK (event IN (
    'certificate.issued', 'certificate.revoked', 'certificate.replaced', 'certificate.verified', 'certificate.expiring'
  )),
  status_code     integer,
  success         boolean NOT NULL,
  duration_ms     integer NOT NULL CHECK (duration_ms >= 0),
  error           text,
  payload         text NOT NULL DEFAULT '',
  attempt         integer NOT NULL DEFAULT 1 CHECK (attempt >= 1),
  next_retry_at   timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX webhook_deliveries_webhook_idx ON webhook_deliveries (webhook_id, created_at DESC);
CREATE INDEX webhook_deliveries_retry_idx ON webhook_deliveries (next_retry_at) WHERE next_retry_at IS NOT NULL;

CREATE TABLE emails (
  id              text PRIMARY KEY,
  to_address      text NOT NULL,
  subject         text NOT NULL,
  html            text NOT NULL,
  text_body       text NOT NULL,
  template        text NOT NULL,
  organization_id text REFERENCES organizations (id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  status          text NOT NULL CHECK (status IN ('sent', 'failed', 'captured', 'bounced')),
  transport       text NOT NULL CHECK (transport IN ('smtp', 'outbox')),
  variant         text CHECK (variant IN ('A', 'B')),
  error           text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE emails IS 'Outbound email log. With no SMTP configured, messages are captured here for the development mailbox.';
CREATE INDEX emails_created_at_idx ON emails (created_at DESC);
CREATE INDEX emails_organization_idx ON emails (organization_id, created_at DESC);

COMMIT;
