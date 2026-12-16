-- Open Badges 3.0 / W3C Verifiable Credential export (AV-69).
--   * credential_signing_keys: one active Ed25519 key pair per organization (private key encrypted with the platform
--     secret). Retired keys are kept and stay published, so credentials signed earlier keep verifying.
--   * certificates.status_list_index: the certificate's position in its organization's revocation status list
--     (W3C Bitstring Status List), assigned when its credential is first signed.
--   * certificate_credentials: the signed OpenBadgeCredential (JSON and VC-JWT) stored with the certificate.
--   * new plan feature 'open_badges' (Business and Enterprise).
-- Safe to run more than once.
BEGIN;

CREATE TABLE IF NOT EXISTS credential_signing_keys (
  id              text PRIMARY KEY,
  organization_id text NOT NULL REFERENCES organizations (id) DEFERRABLE INITIALLY DEFERRED,
  algorithm       text NOT NULL DEFAULT 'Ed25519' CHECK (algorithm IN ('Ed25519')),
  public_jwk      jsonb NOT NULL,
  private_key     text NOT NULL,
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retired')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  retired_at      timestamptz,
  deleted_at      timestamptz,
  is_deleted      boolean NOT NULL DEFAULT false
);
-- saves reset is_deleted on every soft-deletable table (see 021_retention_deleted_days.sql); databases that created
-- this table before the column was added get it here
ALTER TABLE credential_signing_keys ADD COLUMN IF NOT EXISTS is_deleted boolean NOT NULL DEFAULT false;
COMMENT ON TABLE credential_signing_keys IS 'Ed25519 keys that sign Open Badges 3.0 credentials; public keys are published at /issuers/{org}/did.json and /.well-known/jwks.json.';
COMMENT ON COLUMN credential_signing_keys.private_key IS 'PKCS#8 private key, AES-256-GCM encrypted with a key derived from the platform secret.';
CREATE INDEX IF NOT EXISTS credential_signing_keys_org_idx ON credential_signing_keys (organization_id) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS credential_signing_keys_one_active ON credential_signing_keys (organization_id)
  WHERE status = 'active' AND deleted_at IS NULL;

DROP TRIGGER IF EXISTS data_change ON credential_signing_keys;
CREATE TRIGGER data_change AFTER INSERT OR UPDATE OR DELETE ON credential_signing_keys
  FOR EACH ROW EXECUTE FUNCTION record_data_change('id');

ALTER TABLE certificates ADD COLUMN IF NOT EXISTS status_list_index integer CHECK (status_list_index >= 0);
CREATE UNIQUE INDEX IF NOT EXISTS certificates_status_list_index ON certificates (organization_id, status_list_index)
  WHERE status_list_index IS NOT NULL;

CREATE TABLE IF NOT EXISTS certificate_credentials (
  certificate_id  text PRIMARY KEY REFERENCES certificates (id) DEFERRABLE INITIALLY DEFERRED,
  organization_id text NOT NULL REFERENCES organizations (id) DEFERRABLE INITIALLY DEFERRED,
  key_id          text NOT NULL REFERENCES credential_signing_keys (id) DEFERRABLE INITIALLY DEFERRED,
  credential      jsonb NOT NULL,
  jwt             text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz
);
COMMENT ON TABLE certificate_credentials IS 'Open Badges 3.0 credential signed when the certificate was issued (VC-JWT, EdDSA).';

-- the allowed list must include the new feature before any plan can carry it
ALTER TABLE plans DROP CONSTRAINT IF EXISTS plans_features_chk;
ALTER TABLE plans ADD CONSTRAINT plans_features_chk CHECK (features <@ ARRAY[
  'custom_branding', 'bulk', 'email_delivery', 'analytics', 'advanced_analytics',
  'advanced_templates', 'api', 'webhooks', 'custom_domain', 'priority_support', 'open_badges'
]::text[]);

UPDATE plans SET features = array_append(features, 'open_badges')
  WHERE id IN ('business', 'enterprise') AND NOT ('open_badges' = ANY (features));

COMMIT;
