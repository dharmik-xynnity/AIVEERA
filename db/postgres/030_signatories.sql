-- Multiple signatories with e-signature capture (AV-77).
--   * signatories: the people who sign an organization's certificates (name, designation, saved signature image),
--     optionally linked to a team member, who then signs in the app; others sign through an emailed link.
--   * Studio templates get signature slots (canvas element type "signature" bound to a signatory; stored in the design).
--   * certificates.signatures: one entry per signatory of the certificate's design, with the captured signature and
--     the signing time. A certificate with signature slots waits in the new status pending_signatures (after any
--     approval, AV-75) and is sealed and issued when the last signatory signs.
--   * email templates signature_requested and signature_reminder.
-- Safe to run more than once.
BEGIN;

CREATE TABLE IF NOT EXISTS signatories (
  id                text PRIMARY KEY,
  organization_id   text NOT NULL REFERENCES organizations (id) DEFERRABLE INITIALLY DEFERRED,
  name              text NOT NULL,
  designation       text NOT NULL DEFAULT '',
  email             text CHECK (email IS NULL OR email = lower(email)),
  user_id           text REFERENCES users (id) DEFERRABLE INITIALLY DEFERRED,
  signature_image   text,
  active            boolean NOT NULL DEFAULT true,
  sign_links        jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by        text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  deleted_at        timestamptz,
  is_deleted        boolean NOT NULL DEFAULT false,
  CONSTRAINT signatories_contact_chk CHECK (user_id IS NOT NULL OR email IS NOT NULL)
);
COMMENT ON TABLE signatories IS 'People who sign an organization''s certificates (AV-77). Linked to a team member (user_id) or reached by email.';
COMMENT ON COLUMN signatories.signature_image IS 'Saved signature (PNG or JPEG data URL), drawn or uploaded. Offered when the signatory signs.';
COMMENT ON COLUMN signatories.sign_links IS 'Emailed signing links still valid: [{hash, expiresAt}] (SHA-256 of the token only).';
CREATE INDEX IF NOT EXISTS signatories_org_idx ON signatories (organization_id) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS signatories_org_user_uidx ON signatories (organization_id, user_id) WHERE deleted_at IS NULL AND user_id IS NOT NULL;

DROP TRIGGER IF EXISTS data_change ON signatories;
CREATE TRIGGER data_change AFTER INSERT OR UPDATE OR DELETE ON signatories
  FOR EACH ROW EXECUTE FUNCTION record_data_change('id');

-- New certificate status. Certificates waiting for signatures are not sealed yet.
ALTER TABLE certificates DROP CONSTRAINT IF EXISTS certificates_status_check;
ALTER TABLE certificates ADD CONSTRAINT certificates_status_check
  CHECK (status IN ('draft', 'pending_approval', 'pending_signatures', 'issued', 'revoked', 'suspended', 'replaced', 'invalid'));
ALTER TABLE certificates DROP CONSTRAINT IF EXISTS certificates_issued_sealed_chk;
ALTER TABLE certificates ADD CONSTRAINT certificates_issued_sealed_chk
  CHECK (status IN ('draft', 'pending_approval', 'pending_signatures') OR (certificate_hash IS NOT NULL AND signature IS NOT NULL));

-- [{id, slotIds, signatoryId, name, designation, status, requestedAt, notifiedAt, remindersSent, signedAt, signedBy, image, replaced}]
ALTER TABLE certificates ADD COLUMN IF NOT EXISTS signatures jsonb;
COMMENT ON COLUMN certificates.signatures IS 'Signatories of the certificate and their captured signatures (AV-77). Sealed into the fingerprint when issued.';
-- {requestedBy, requestedAt, sendEmail}: who sent the certificate for signing and whether to email the recipient once issued.
ALTER TABLE certificates ADD COLUMN IF NOT EXISTS signing jsonb;
COMMENT ON COLUMN certificates.signing IS 'Signing request (AV-77): requestedBy, requestedAt, sendEmail (email the recipient when the last signatory has signed).';
CREATE INDEX IF NOT EXISTS certificates_pending_signatures_idx ON certificates (organization_id) WHERE status = 'pending_signatures' AND deleted_at IS NULL;

INSERT INTO email_templates (key, name, description, subject, body, variables)
VALUES
  (
    'signature_requested',
    'Signature requested',
    'Sent to a signatory when certificates wait for their signature.',
    'Please sign {{count}} certificate(s) for {{organization}}',
    E'Hi {{name}},\n\n{{count}} certificate(s) for {{organization}} need your signature as {{designation}}: {{item}}.\n\nThey are issued once every signatory has signed.\n\n[[Review and sign|{{link}}]]',
    ARRAY['platformName', 'name', 'designation', 'count', 'item', 'organization', 'link']
  ),
  (
    'signature_reminder',
    'Signature reminder',
    'Sent to a signatory whose signature is still missing a few days after it was requested.',
    'Reminder: {{count}} certificate(s) wait for your signature',
    E'Hi {{name}},\n\n{{count}} certificate(s) for {{organization}} still wait for your signature as {{designation}}: {{item}}.\n\nThe recipients get their certificates once every signatory has signed.\n\n[[Review and sign|{{link}}]]',
    ARRAY['platformName', 'name', 'designation', 'count', 'item', 'organization', 'link']
  )
ON CONFLICT (key) DO NOTHING;

COMMIT;
