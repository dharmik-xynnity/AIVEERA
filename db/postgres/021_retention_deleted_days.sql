-- AV-44 / AV-60: Add retention_deleted_days setting (default 90 days) and is_deleted flag on soft-deletable tables.

ALTER TABLE platform_settings
  ADD COLUMN IF NOT EXISTS retention_deleted_days integer NOT NULL DEFAULT 90;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'ai_providers', 'ai_agents', 'ai_credit_packs', 'ai_credit_purchases', 'ai_org_usage', 'ai_model_prices', 'ai_public_usage',
    'countries', 'plans', 'categories', 'email_templates', 'organizations', 'users', 'memberships', 'auth_tokens',
    'platform_templates', 'certificate_templates', 'recipients', 'recipient_groups', 'recipient_group_members', 'recipient_group_children',
    'bulk_jobs', 'certificates', 'retired_certificate_numbers', 'fraud_reports', 'api_keys', 'webhooks',
    'coupons', 'payment_providers'] LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS is_deleted boolean NOT NULL DEFAULT false', t);
  END LOOP;
END $$;
