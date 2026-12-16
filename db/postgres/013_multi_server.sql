-- =============================================================================================
-- AIVEERA · 013 · Several application servers on one database
--   * data_changes     every change to a table the servers keep a working copy of, so each server
--                      refreshes exactly the rows another server (or an SQL session) changed
--   * rate_limits      request counters shared by every server
--   * scheduled_jobs   one server claims each run of a background job
-- =============================================================================================

CREATE TABLE data_changes (
  seq        bigserial   PRIMARY KEY,
  table_name text        NOT NULL,
  row_key    text,
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX data_changes_changed_at_idx ON data_changes (changed_at);
COMMENT ON TABLE data_changes IS 'Change feed read by the application servers; rows older than a day are removed by the cleanup job.';

-- Writers take one lock until they commit, so seq order is commit order and a reader can never skip a change.
CREATE OR REPLACE FUNCTION record_data_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  k text;
BEGIN
  PERFORM pg_advisory_xact_lock(7201001);
  IF TG_NARGS > 0 THEN
    k := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ->> TG_ARGV[0] ELSE to_jsonb(NEW) ->> TG_ARGV[0] END;
  END IF;
  INSERT INTO data_changes (table_name, row_key) VALUES (TG_TABLE_NAME, k);
  RETURN NULL;
END $$;

-- tables refreshed row by row
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['organizations', 'users', 'memberships', 'certificate_templates', 'platform_templates', 'recipients', 'certificates',
                           'bulk_jobs', 'fraud_reports', 'auth_tokens', 'api_keys', 'webhooks', 'ai_credit_purchases'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS data_change ON %I', t);
    EXECUTE format('CREATE TRIGGER data_change AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION record_data_change(''id'')', t);
  END LOOP;
  -- small tables refreshed as a whole
  FOREACH t IN ARRAY ARRAY['platform_settings', 'plans', 'categories', 'email_templates', 'recipient_groups', 'recipient_group_members',
                           'recipient_group_children', 'retired_certificate_numbers', 'ai_settings', 'ai_providers', 'ai_agents', 'ai_model_prices',
                           'ai_public_usage', 'ai_org_usage', 'ai_credit_packs', 'countries'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS data_change ON %I', t);
    EXECUTE format('CREATE TRIGGER data_change AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH STATEMENT EXECUTE FUNCTION record_data_change()', t);
  END LOOP;
END $$;

CREATE UNLOGGED TABLE rate_limits (
  key          text        NOT NULL,
  window_start timestamptz NOT NULL,
  hits         integer     NOT NULL DEFAULT 0,
  expires_at   timestamptz NOT NULL,
  PRIMARY KEY (key, window_start)
);
CREATE INDEX rate_limits_expires_idx ON rate_limits (expires_at);

CREATE TABLE scheduled_jobs (
  name             text        PRIMARY KEY,
  last_started_at  timestamptz,
  last_finished_at timestamptz,
  last_status      text        CHECK (last_status IN ('running', 'ok', 'failed')),
  last_result      text,
  run_count        bigint      NOT NULL DEFAULT 0
);
COMMENT ON TABLE scheduled_jobs IS 'Background jobs run by the application servers (src/lib/services/scheduler.ts).';

CREATE INDEX verification_logs_misses_idx ON verification_logs (ip_address, verified_at DESC) WHERE result = 'not_found';
CREATE INDEX verification_logs_number_idx ON verification_logs (certificate_number, verified_at DESC);
CREATE INDEX audit_logs_entity_id_idx ON audit_logs (entity_id, created_at DESC) WHERE entity_id IS NOT NULL;
