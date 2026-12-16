-- Recipient portal (AV-73): recipients sign in with a magic link sent to their email, see every certificate issued
-- to their verified addresses across all organizations, and choose what their public profile (/u/<handle>) shows.
-- Recipient accounts are separate from organization users. Rows are soft deleted (deleted_at), like the rest.

CREATE TABLE IF NOT EXISTS recipient_accounts (
  id               text PRIMARY KEY,
  display_name     text NOT NULL DEFAULT '',
  primary_email    text NOT NULL CHECK (primary_email = lower(primary_email)),
  handle           text CHECK (handle IS NULL OR handle ~ '^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$'),
  profile_public   boolean NOT NULL DEFAULT false,
  session_version  integer NOT NULL DEFAULT 1,
  locale           text,
  last_login_at    timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  deleted_at       timestamptz
);
COMMENT ON TABLE recipient_accounts IS 'Certificate recipients who signed in to the recipient portal (/me). Not organization users.';
CREATE UNIQUE INDEX IF NOT EXISTS recipient_accounts_handle_uidx ON recipient_accounts (handle) WHERE deleted_at IS NULL AND handle IS NOT NULL;

-- Every verified email address of an account. An address belongs to at most one live account.
CREATE TABLE IF NOT EXISTS recipient_account_emails (
  id           text PRIMARY KEY,
  account_id   text NOT NULL REFERENCES recipient_accounts (id) DEFERRABLE INITIALLY DEFERRED,
  email        text NOT NULL CHECK (email = lower(email)),
  verified_at  timestamptz NOT NULL DEFAULT now(),
  created_at   timestamptz NOT NULL DEFAULT now(),
  deleted_at   timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS recipient_account_emails_email_uidx ON recipient_account_emails (email) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS recipient_account_emails_account_idx ON recipient_account_emails (account_id) WHERE deleted_at IS NULL;

-- One-time links: sign_in (any email) and claim (adds an email to account_id). Only the SHA-256 of the token is stored.
CREATE TABLE IF NOT EXISTS recipient_login_tokens (
  id          text PRIMARY KEY,
  purpose     text NOT NULL CHECK (purpose IN ('sign_in', 'claim')),
  email       text NOT NULL CHECK (email = lower(email)),
  account_id  text REFERENCES recipient_accounts (id) DEFERRABLE INITIALLY DEFERRED,
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS recipient_login_tokens_email_idx ON recipient_login_tokens (email, purpose) WHERE used_at IS NULL;

-- Certificates the recipient chose not to show on their public profile.
CREATE TABLE IF NOT EXISTS recipient_hidden_certificates (
  account_id      text NOT NULL REFERENCES recipient_accounts (id) DEFERRABLE INITIALLY DEFERRED,
  certificate_id  text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, certificate_id)
);

INSERT INTO email_templates (key, name, description, subject, body, variables)
VALUES
  (
    'recipient_magic_link',
    'Recipient sign-in link',
    'Sent when a certificate recipient asks to sign in to the recipient portal.',
    'Your {{platformName}} sign-in link',
    'Hello,

Use the button below to sign in and see every certificate issued to {{email}}.

[[Sign in|{{link}}]]

This link works once and expires in {{minutes}} minutes. If you did not ask for it, you can ignore this email.',
    ARRAY['platformName', 'email', 'link', 'minutes']
  ),
  (
    'recipient_email_claim',
    'Recipient email confirmation',
    'Sent when a recipient adds another email address to their account.',
    'Confirm {{email}} for your {{platformName}} certificates',
    'Hello,

The {{platformName}} account {{accountEmail}} asked to add {{email}}, so that certificates issued to this address appear in that account. If this address already has its own account, the two can be merged.

[[Review request|{{link}}]]

Only {{accountEmail}} can confirm it, while signed in. This link works once and expires in {{minutes}} minutes. If you did not ask for this, ignore this email: nothing changes.',
    ARRAY['platformName', 'accountEmail', 'email', 'link', 'minutes']
  )
ON CONFLICT (key) DO NOTHING;
