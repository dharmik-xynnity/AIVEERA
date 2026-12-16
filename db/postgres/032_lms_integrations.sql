-- LMS integration through LTI 1.3 (AV-79): Moodle, Canvas and other LTI 1.3 platforms.
--   * lms_integrations: one LTI 1.3 tool registration per platform an organization connects (issuer, client id,
--     deployment ids, OIDC and key-set URLs), the tool's own RSA key pair, and optionally an LMS API token used by the
--     scheduled completion check.
--   * lms_courses: LMS courses seen in a launch or added by hand, each mapped to a certificate template.
--   * lms_issuances: one row per learner and course (UNIQUE: the duplicate guard), with the certificate issued or the
--     reason it failed.
--   * lti_nonces: id_token nonces already used (replay protection; rows expire after a few minutes).
--   * new plan feature 'lms_integration' (Business and Enterprise).
-- Safe to run more than once.
BEGIN;

CREATE TABLE IF NOT EXISTS lms_integrations (
  id                text PRIMARY KEY,
  organization_id   text NOT NULL REFERENCES organizations (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  name              text NOT NULL,
  platform          text NOT NULL CHECK (platform IN ('moodle', 'canvas', 'lti')),
  issuer            text NOT NULL DEFAULT '',
  client_id         text NOT NULL DEFAULT '',
  deployment_ids    text[] NOT NULL DEFAULT '{}',
  auth_login_url    text NOT NULL DEFAULT '',
  auth_token_url    text NOT NULL DEFAULT '',
  jwks_url          text NOT NULL DEFAULT '',
  tool_key_id       text NOT NULL,
  tool_public_jwk   jsonb NOT NULL,
  tool_private_key  text NOT NULL,
  api_base_url      text,
  api_token         text,
  api_token_hint    text,
  sync_enabled      boolean NOT NULL DEFAULT false,
  last_sync_at      timestamptz,
  last_sync_error   text,
  active            boolean NOT NULL DEFAULT true,
  created_by        text REFERENCES users (id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  deleted_at        timestamptz,
  is_deleted        boolean NOT NULL DEFAULT false
);
COMMENT ON TABLE lms_integrations IS 'LTI 1.3 tool registrations of an organization (AV-79), one per connected LMS.';
COMMENT ON COLUMN lms_integrations.tool_private_key IS 'The tool''s RSA private key (PKCS#8 PEM), encrypted with the platform secret.';
COMMENT ON COLUMN lms_integrations.api_token IS 'Moodle web-service token or Canvas access token for the scheduled completion check, encrypted with the platform secret.';
CREATE INDEX IF NOT EXISTS lms_integrations_org_idx ON lms_integrations (organization_id) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS lms_courses (
  id                text PRIMARY KEY,
  organization_id   text NOT NULL REFERENCES organizations (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  integration_id    text NOT NULL REFERENCES lms_integrations (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  context_id        text,
  lms_course_id     text,
  title             text NOT NULL,
  template_id       text REFERENCES certificate_templates (id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  certificate_title text,
  min_grade         numeric(6, 2) CHECK (min_grade IS NULL OR (min_grade >= 0 AND min_grade <= 100)),
  send_email        boolean NOT NULL DEFAULT true,
  active            boolean NOT NULL DEFAULT true,
  last_launch_at    timestamptz,
  last_sync_at      timestamptz,
  sync_cursor       text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  deleted_at        timestamptz,
  is_deleted        boolean NOT NULL DEFAULT false,
  CONSTRAINT lms_courses_identity_chk CHECK (context_id IS NOT NULL OR lms_course_id IS NOT NULL)
);
COMMENT ON TABLE lms_courses IS 'LMS courses of an integration and the template their certificates use (AV-79).';
COMMENT ON COLUMN lms_courses.context_id IS 'LTI context id (from launches).';
COMMENT ON COLUMN lms_courses.lms_course_id IS 'Course id in the LMS API (Moodle course id, Canvas course id); needed by the scheduled completion check.';
ALTER TABLE lms_courses ADD COLUMN IF NOT EXISTS sync_cursor text;
COMMENT ON COLUMN lms_courses.sync_cursor IS 'LMS user id the last completion check stopped after; the next run continues there (NULL = from the start).';
COMMENT ON COLUMN lms_courses.min_grade IS 'Minimum course grade in percent; NULL = completion alone is enough.';
CREATE UNIQUE INDEX IF NOT EXISTS lms_courses_context_uidx ON lms_courses (integration_id, context_id) WHERE deleted_at IS NULL AND context_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS lms_courses_course_uidx ON lms_courses (integration_id, lms_course_id) WHERE deleted_at IS NULL AND lms_course_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS lms_issuances (
  id                text PRIMARY KEY,
  organization_id   text NOT NULL REFERENCES organizations (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  integration_id    text NOT NULL REFERENCES lms_integrations (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  course_id         text NOT NULL REFERENCES lms_courses (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  lms_user_id       text NOT NULL,
  recipient_name    text NOT NULL,
  recipient_email   text CHECK (recipient_email IS NULL OR recipient_email = lower(recipient_email)),
  grade             text,
  source            text NOT NULL CHECK (source IN ('launch', 'sync')),
  status            text NOT NULL CHECK (status IN ('issued', 'failed')),
  certificate_id    text REFERENCES certificates (id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  error             text,
  attempts          integer NOT NULL DEFAULT 1 CHECK (attempts >= 0),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  deleted_at        timestamptz,
  is_deleted        boolean NOT NULL DEFAULT false,
  CONSTRAINT lms_issuances_certificate_chk CHECK (status <> 'issued' OR certificate_id IS NOT NULL OR deleted_at IS NOT NULL)
);
COMMENT ON TABLE lms_issuances IS 'Certificates issued by an LMS integration, one per learner and course (AV-79); failed attempts keep their reason.';
CREATE UNIQUE INDEX IF NOT EXISTS lms_issuances_learner_uidx ON lms_issuances (course_id, lms_user_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS lms_issuances_integration_idx ON lms_issuances (integration_id, created_at DESC) WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS data_change ON lms_integrations;
CREATE TRIGGER data_change AFTER INSERT OR UPDATE OR DELETE ON lms_integrations FOR EACH ROW EXECUTE FUNCTION record_data_change('id');
DROP TRIGGER IF EXISTS data_change ON lms_courses;
CREATE TRIGGER data_change AFTER INSERT OR UPDATE OR DELETE ON lms_courses FOR EACH ROW EXECUTE FUNCTION record_data_change('id');
DROP TRIGGER IF EXISTS data_change ON lms_issuances;
CREATE TRIGGER data_change AFTER INSERT OR UPDATE OR DELETE ON lms_issuances FOR EACH ROW EXECUTE FUNCTION record_data_change('id');

CREATE TABLE IF NOT EXISTS lti_nonces (
  nonce       text PRIMARY KEY,
  expires_at  timestamptz NOT NULL
);
COMMENT ON TABLE lti_nonces IS 'LTI id_token nonces already used (AV-79); a nonce seen twice is a replayed launch. Expired rows are removed by the lms-sync job.';

-- the allowed list must include the new feature before any plan can carry it
ALTER TABLE plans DROP CONSTRAINT IF EXISTS plans_features_chk;
ALTER TABLE plans ADD CONSTRAINT plans_features_chk CHECK (features <@ ARRAY[
  'custom_branding', 'bulk', 'email_delivery', 'analytics', 'advanced_analytics',
  'advanced_templates', 'api', 'webhooks', 'custom_domain', 'priority_support', 'open_badges', 'pdf_signing', 'lms_integration'
]::text[]);

UPDATE plans SET features = array_append(features, 'lms_integration')
  WHERE id IN ('business', 'enterprise') AND NOT ('lms_integration' = ANY (features));

COMMIT;
