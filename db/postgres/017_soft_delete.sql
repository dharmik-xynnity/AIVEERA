-- =============================================================================================
-- AIVEERA · 017 · Soft delete
--   Records are never removed by the application: deleting one sets deleted_at, and every read of the
--   working set (src/lib/db/postgres.ts) skips rows where it is set. Saving a row again clears it.
--   * deleted_at       on every table the application can delete from
--   * unique values    (slug, email, code, …) are unique among live rows only, so a deleted record's value can be reused
--   Not affected: logs and housekeeping tables (audit, verification, email, webhook delivery, error events,
--   rate limits, data_changes). Those are still purged by the retention job, which archives them first.
-- =============================================================================================

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'ai_providers', 'ai_agents', 'ai_credit_packs', 'ai_credit_purchases', 'ai_org_usage', 'ai_model_prices', 'ai_public_usage',
    'countries', 'plans', 'categories', 'email_templates', 'organizations', 'users', 'memberships', 'auth_tokens',
    'platform_templates', 'certificate_templates', 'recipients', 'recipient_groups', 'recipient_group_members', 'recipient_group_children',
    'bulk_jobs', 'certificates', 'retired_certificate_numbers', 'fraud_reports', 'api_keys', 'webhooks',
    'coupons', 'payment_providers', 'sso_domains'] LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS deleted_at timestamptz', t);
    EXECUTE format('COMMENT ON COLUMN %I.deleted_at IS %L', t, 'Set when the row was deleted (soft delete); NULL for live rows.');
  END LOOP;
END $$;

-- Drops the UNIQUE constraint over exactly these columns (constraint names differ between installations).
CREATE FUNCTION pg_temp.drop_unique(tbl regclass, cols text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  c text;
BEGIN
  FOR c IN
    SELECT con.conname FROM pg_constraint con
    WHERE con.conrelid = tbl AND con.contype = 'u'
      AND (SELECT array_agg(a.attname::text ORDER BY a.attname) FROM pg_attribute a WHERE a.attrelid = tbl AND a.attnum = ANY (con.conkey))
          = (SELECT array_agg(x ORDER BY x) FROM unnest(cols) x)
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', tbl, c);
  END LOOP;
END $$;

SELECT pg_temp.drop_unique('categories', ARRAY['slug']);
CREATE UNIQUE INDEX categories_slug_live_uidx ON categories (slug) WHERE deleted_at IS NULL;

SELECT pg_temp.drop_unique('organizations', ARRAY['org_code']);
SELECT pg_temp.drop_unique('organizations', ARRAY['slug']);
SELECT pg_temp.drop_unique('organizations', ARRAY['custom_domain']);
CREATE UNIQUE INDEX organizations_org_code_live_uidx ON organizations (org_code) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX organizations_slug_live_uidx ON organizations (slug) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX organizations_custom_domain_live_uidx ON organizations (custom_domain) WHERE deleted_at IS NULL;

DROP INDEX IF EXISTS users_email_lower_uidx;
CREATE UNIQUE INDEX users_email_lower_uidx ON users (lower(email)) WHERE deleted_at IS NULL;

SELECT pg_temp.drop_unique('memberships', ARRAY['user_id', 'organization_id']);
CREATE UNIQUE INDEX memberships_user_org_live_uidx ON memberships (user_id, organization_id) WHERE deleted_at IS NULL;

SELECT pg_temp.drop_unique('platform_templates', ARRAY['builtin_key']);
CREATE UNIQUE INDEX platform_templates_builtin_key_live_uidx ON platform_templates (builtin_key) WHERE deleted_at IS NULL;

SELECT pg_temp.drop_unique('countries', ARRAY['name']);
CREATE UNIQUE INDEX countries_name_live_uidx ON countries (name) WHERE deleted_at IS NULL;

SELECT pg_temp.drop_unique('coupons', ARRAY['code']);
CREATE UNIQUE INDEX coupons_code_live_uidx ON coupons (code) WHERE deleted_at IS NULL;

DROP INDEX IF EXISTS sso_domains_verified_idx;
CREATE UNIQUE INDEX sso_domains_verified_idx ON sso_domains (domain) WHERE verified_at IS NOT NULL AND deleted_at IS NULL;

-- Certificate numbers and token hashes stay unique across deleted rows: a number is never issued twice.

-- the working set is read with "WHERE deleted_at IS NULL"
CREATE INDEX certificates_live_idx ON certificates (organization_id) WHERE deleted_at IS NULL;
CREATE INDEX recipients_live_idx ON recipients (organization_id) WHERE deleted_at IS NULL;
CREATE INDEX recipient_group_members_live_idx ON recipient_group_members (group_id) WHERE deleted_at IS NULL;
