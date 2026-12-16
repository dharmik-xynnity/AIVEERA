-- =============================================================================================
-- AIVEERA · 011 · Security hardening, data retention, AI usage metering, credit packs,
--                 error monitoring and interface language
-- =============================================================================================

-- ---------------------------------------------------------------------------- platform settings
ALTER TABLE platform_settings
  ADD COLUMN IF NOT EXISTS require_mfa_for_platform_admins boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS retention_audit_days        integer NOT NULL DEFAULT 1095 CHECK (retention_audit_days >= 0),
  ADD COLUMN IF NOT EXISTS retention_verification_days integer NOT NULL DEFAULT 365  CHECK (retention_verification_days >= 0),
  ADD COLUMN IF NOT EXISTS retention_email_days        integer NOT NULL DEFAULT 180  CHECK (retention_email_days >= 0),
  ADD COLUMN IF NOT EXISTS retention_webhook_days      integer NOT NULL DEFAULT 90   CHECK (retention_webhook_days >= 0),
  ADD COLUMN IF NOT EXISTS retention_archive           boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS error_alerts_enabled        boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN platform_settings.require_mfa_for_platform_admins IS 'Super administrators must enrol MFA before using the admin console.';
COMMENT ON COLUMN platform_settings.retention_audit_days IS 'Days to keep audit records; 0 = keep forever. Older rows are archived (optional) and purged.';

-- ---------------------------------------------------------------------------- interface language
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS locale text CHECK (locale IS NULL OR locale IN ('en', 'es', 'fr', 'hi'));
COMMENT ON COLUMN users.locale IS 'Preferred interface language; NULL = follow the browser.';

-- ---------------------------------------------------------------------------- AI usage per organization (metering)
CREATE TABLE ai_org_usage (
  day              date          NOT NULL,
  organization_id  text          NOT NULL REFERENCES organizations (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  agent_key        text          NOT NULL,
  requests         integer       NOT NULL DEFAULT 0 CHECK (requests >= 0),
  credits          integer       NOT NULL DEFAULT 0 CHECK (credits >= 0),
  input_tokens     bigint        NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens    bigint        NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  cost_usd         numeric(14, 6) NOT NULL DEFAULT 0 CHECK (cost_usd >= 0),
  PRIMARY KEY (day, organization_id, agent_key)
);
CREATE INDEX ai_org_usage_org_day_idx ON ai_org_usage (organization_id, day);
COMMENT ON TABLE ai_org_usage IS 'Daily AI usage per organization and agent; source of truth for credit limits.';

-- backfill from the audit trail recorded so far
INSERT INTO ai_org_usage (day, organization_id, agent_key, requests, credits, input_tokens, output_tokens, cost_usd)
SELECT (created_at AT TIME ZONE 'UTC')::date,
       organization_id,
       coalesce(metadata ->> 'agent', entity_id, action),
       count(*),
       coalesce(sum((metadata ->> 'credits')::numeric), 0)::int,
       coalesce(sum((metadata ->> 'inputTokens')::numeric), 0)::bigint,
       coalesce(sum((metadata ->> 'outputTokens')::numeric), 0)::bigint,
       coalesce(sum((metadata ->> 'costUsd')::numeric), 0)
FROM audit_logs
WHERE organization_id IS NOT NULL
  AND action IN ('ai.design_assist', 'ai.design_import', 'ai.translate_design', 'ai.write_text', 'ai.bulk_mapping', 'ai.ask_data', 'ai.audit_explain')
  AND organization_id IN (SELECT id FROM organizations)
GROUP BY 1, 2, 3
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------- self-serve AI credit packs
CREATE TABLE ai_credit_packs (
  id          text PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  name        text          NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  credits     integer       NOT NULL CHECK (credits > 0),
  price_usd   numeric(10, 2) NOT NULL CHECK (price_usd >= 0),
  active      boolean       NOT NULL DEFAULT true,
  sort_order  integer       NOT NULL DEFAULT 100,
  updated_at  timestamptz   NOT NULL DEFAULT now()
);
COMMENT ON TABLE ai_credit_packs IS 'Extra AI credits organizations can buy; valid until the end of the calendar month.';

INSERT INTO ai_credit_packs (id, name, credits, price_usd, sort_order) VALUES
  ('starter', 'Starter top-up', 100,  5.00, 10),
  ('growth',  'Growth top-up',  500, 20.00, 20),
  ('scale',   'Scale top-up',  1500, 50.00, 30)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE ai_credit_purchases (
  id               text PRIMARY KEY,
  organization_id  text          NOT NULL REFERENCES organizations (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  pack_id          text          REFERENCES ai_credit_packs (id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  pack_name        text          NOT NULL,
  credits          integer       NOT NULL CHECK (credits > 0),
  price_usd        numeric(10, 2) NOT NULL CHECK (price_usd >= 0),
  purchased_by     text          REFERENCES users (id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  created_at       timestamptz   NOT NULL DEFAULT now(),
  expires_at       timestamptz   NOT NULL
);
CREATE INDEX ai_credit_purchases_org_idx ON ai_credit_purchases (organization_id, expires_at);

-- ---------------------------------------------------------------------------- cheaper models for simple AI tasks
UPDATE ai_agents SET model = 'claude-haiku-5-5', updated_at = now()
WHERE key IN ('certificate-writer', 'bulk-mapper', 'template-tagger')
  AND model IS NULL
  AND provider_id IN (SELECT id FROM ai_providers WHERE protocol = 'anthropic');

-- ---------------------------------------------------------------------------- low AI credit email
INSERT INTO email_templates (key, name, description, subject, body, variables, updated_at) VALUES (
  'ai_credits_low',
  'AI credits running low',
  'Sent to organization admins once a month when 80% of the monthly AI credits are used.',
  '{{organization}} has used {{percent}}% of this month''s AI credits',
  E'Hi {{name}},\n\n{{organization}} has used {{used}} of {{limit}} AI credits this month ({{percent}}%). When they run out, AI features pause until {{resetDate}}.\n\nYou can buy a top-up or upgrade your plan at any time.\n\n[[Manage AI credits|{{link}}]]',
  ARRAY['name', 'organization', 'used', 'limit', 'percent', 'resetDate', 'link'],
  now()
) ON CONFLICT (key) DO NOTHING;

INSERT INTO email_templates (key, name, description, subject, body, variables, updated_at) VALUES (
  'error_alert',
  'Error alert',
  'Sent to the platform support address when a new kind of application error appears (at most once an hour per error).',
  '[{{platformName}}] New error: {{message}}',
  E'A new error was recorded.

Message: {{message}}
Where: {{where}}
First seen: {{firstSeen}}
Occurrences so far: {{count}}

[[Open System health|{{link}}]]',
  ARRAY['platformName', 'message', 'where', 'firstSeen', 'count', 'link'],
  now()
) ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------------------- error monitoring
CREATE TABLE error_events (
  fingerprint   text PRIMARY KEY,
  kind          text        NOT NULL CHECK (kind IN ('server', 'client')),
  message       text        NOT NULL,
  stack         text,
  path          text,
  method        text,
  digest        text,
  count         integer     NOT NULL DEFAULT 1 CHECK (count > 0),
  first_seen    timestamptz NOT NULL DEFAULT now(),
  last_seen     timestamptz NOT NULL DEFAULT now(),
  resolved_at   timestamptz,
  notified_at   timestamptz
);
CREATE INDEX error_events_last_seen_idx ON error_events (last_seen DESC);
COMMENT ON TABLE error_events IS 'Grouped application errors (server and browser), with alert bookkeeping.';
