-- Digitally signed certificate PDFs (PAdES, AV-70).
--   * pdf_signing_certificates: X.509 certificates that sign certificate PDFs. An organization (Business and
--     Enterprise) may upload its own (.p12); otherwise the platform's certificate signs. organization_id NULL is the
--     platform certificate: uploaded by a platform administrator, or generated (self-signed) when none is uploaded.
--     The private key is stored encrypted with the platform secret; the .p12 password is not stored.
--   * platform_settings.pdf_signing_enabled / pdf_tsa_url: signing on or off, and the RFC 3161 time-stamp authority
--     (empty = no time-stamps). Set in Admin > Platform & security.
--   * new plan feature 'pdf_signing' (own signing certificate; Business and Enterprise).
--   * email template 'signing_certificate_expiring' (sent to organization admins 30 days before expiry).
-- Safe to run more than once.
BEGIN;

CREATE TABLE IF NOT EXISTS pdf_signing_certificates (
  id                text PRIMARY KEY,
  organization_id   text REFERENCES organizations (id) DEFERRABLE INITIALLY DEFERRED,
  subject           text NOT NULL,
  issuer            text NOT NULL,
  serial_number     text NOT NULL,
  fingerprint       text NOT NULL,
  certificate_chain text[] NOT NULL,
  private_key       text NOT NULL,
  not_before        timestamptz NOT NULL,
  not_after         timestamptz NOT NULL,
  source            text NOT NULL CHECK (source IN ('uploaded', 'generated')),
  status            text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'replaced', 'removed')),
  uploaded_by       text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  ended_at          timestamptz,
  reminder_sent_at  timestamptz,
  deleted_at        timestamptz,
  is_deleted        boolean NOT NULL DEFAULT false
);
COMMENT ON TABLE pdf_signing_certificates IS 'X.509 certificates that sign certificate PDFs (PAdES). organization_id NULL = platform default.';
COMMENT ON COLUMN pdf_signing_certificates.certificate_chain IS 'Base64 DER certificates, signing certificate first.';
COMMENT ON COLUMN pdf_signing_certificates.private_key IS 'PKCS#8 private key, AES-256-GCM encrypted with a key derived from the platform secret.';
CREATE INDEX IF NOT EXISTS pdf_signing_certificates_org_idx ON pdf_signing_certificates (organization_id) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS pdf_signing_certificates_one_active ON pdf_signing_certificates (COALESCE(organization_id, ''))
  WHERE status = 'active' AND deleted_at IS NULL;

DROP TRIGGER IF EXISTS data_change ON pdf_signing_certificates;
CREATE TRIGGER data_change AFTER INSERT OR UPDATE OR DELETE ON pdf_signing_certificates
  FOR EACH ROW EXECUTE FUNCTION record_data_change('id');

ALTER TABLE platform_settings
  ADD COLUMN IF NOT EXISTS pdf_signing_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS pdf_tsa_url text NOT NULL DEFAULT 'http://timestamp.digicert.com';

-- the allowed list must include the new feature before any plan can carry it
ALTER TABLE plans DROP CONSTRAINT IF EXISTS plans_features_chk;
ALTER TABLE plans ADD CONSTRAINT plans_features_chk CHECK (features <@ ARRAY[
  'custom_branding', 'bulk', 'email_delivery', 'analytics', 'advanced_analytics',
  'advanced_templates', 'api', 'webhooks', 'custom_domain', 'priority_support', 'open_badges', 'pdf_signing'
]::text[]);

UPDATE plans SET features = array_append(features, 'pdf_signing')
  WHERE id IN ('business', 'enterprise') AND NOT ('pdf_signing' = ANY (features));

INSERT INTO email_templates (key, name, description, subject, body, variables, updated_at) VALUES (
  'signing_certificate_expiring',
  'PDF signing certificate expiring',
  'Sent to organization admins 30 days before the certificate that signs their certificate PDFs expires.',
  'The PDF signing certificate of {{organization}} expires on {{expiresAt}}',
  E'Hi {{name}},\n\nThe certificate that signs the certificate PDFs of {{organization}} ({{subject}}) expires on {{expiresAt}}, in {{days}} days.\n\nPDFs signed before then stay valid. After that date, new PDFs are signed with the {{platformName}} certificate until you upload a renewed one.\n\n[[Upload a new certificate|{{link}}]]',
  ARRAY['name', 'organization', 'subject', 'expiresAt', 'days', 'link'],
  now()
) ON CONFLICT (key) DO NOTHING;

COMMIT;
