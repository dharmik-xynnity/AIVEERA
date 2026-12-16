-- Remove single sign-on. AIVEERA signs people in with email, password and MFA only.
--   * drops the tables created by 014_billing_and_sso.sql (connections, domains, identities)
--   * takes 'sso' out of every plan's features and out of the allowed feature list
-- Billing tables from 014 are kept. Safe to run more than once.
BEGIN;

DROP TABLE IF EXISTS sso_identities;
DROP TABLE IF EXISTS sso_domains;
DROP TABLE IF EXISTS sso_connections;

UPDATE plans SET features = array_remove(features, 'sso') WHERE 'sso' = ANY (features);
UPDATE plans SET description = 'Unlimited volume and AI, dedicated infrastructure.'
  WHERE id = 'enterprise' AND description = 'Unlimited volume and AI, SSO, dedicated infrastructure.';

ALTER TABLE plans DROP CONSTRAINT IF EXISTS plans_features_chk;
ALTER TABLE plans ADD CONSTRAINT plans_features_chk CHECK (features <@ ARRAY[
  'custom_branding', 'bulk', 'email_delivery', 'analytics', 'advanced_analytics',
  'advanced_templates', 'api', 'webhooks', 'custom_domain', 'priority_support'
]::text[]);

COMMIT;
