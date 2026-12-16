-- =============================================================================================
-- AIVEERA · 014 · Stripe billing and enterprise single sign-on
--   * billing_accounts  the Stripe customer and subscription of an organization
--   * billing_events    Stripe events already applied, so a repeated delivery changes nothing
--   * sso_connections   an organization's OpenID Connect identity provider
--   * sso_domains       email domains an organization has proved it owns
-- These tables are read when needed and are not part of the servers' working copy.
-- =============================================================================================

CREATE TABLE billing_accounts (
  organization_id      text        PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  customer_id          text        UNIQUE,
  subscription_id      text        UNIQUE,
  subscription_status  text,
  plan_id              text,
  billing_cycle        text        CHECK (billing_cycle IN ('monthly', 'yearly')),
  current_period_end   timestamptz,
  cancel_at_period_end boolean     NOT NULL DEFAULT false,
  updated_at           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE billing_events (
  id          text        PRIMARY KEY,
  type        text        NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX billing_events_received_idx ON billing_events (received_at);

CREATE TABLE sso_connections (
  organization_id text        PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  issuer          text        NOT NULL,
  client_id       text        NOT NULL,
  client_secret   text        NOT NULL,          -- AES-256-GCM, see src/lib/ai/secret-box.ts
  secret_hint     text        NOT NULL,
  enabled         boolean     NOT NULL DEFAULT false,
  enforced        boolean     NOT NULL DEFAULT false,
  auto_provision  boolean     NOT NULL DEFAULT true,
  default_role    text        NOT NULL DEFAULT 'staff' CHECK (default_role IN ('staff', 'org_admin')),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sso_domains (
  organization_id text        NOT NULL REFERENCES organizations(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  domain          text        NOT NULL CHECK (domain = lower(domain)),
  token           text        NOT NULL,
  verified_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, domain)
);
-- anyone may claim a domain, but only one organization can have it verified
CREATE UNIQUE INDEX sso_domains_verified_idx ON sso_domains (domain) WHERE verified_at IS NOT NULL;

-- links an account to the identity provider's subject, so a reassigned email address can't take over an account
CREATE TABLE sso_identities (
  issuer     text        NOT NULL,
  subject    text        NOT NULL,
  user_id    text        NOT NULL REFERENCES users(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (issuer, subject)
);
