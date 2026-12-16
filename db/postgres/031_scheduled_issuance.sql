-- AV-76: Scheduled and recurring certificate issuance. Safe to run twice.

-- 1. Support 'scheduled' status on certificates (not sealed until issued).
ALTER TABLE certificates DROP CONSTRAINT IF EXISTS certificates_status_check;
ALTER TABLE certificates ADD CONSTRAINT certificates_status_check
  CHECK (status IN ('draft', 'pending_approval', 'pending_signatures', 'scheduled', 'issued', 'revoked', 'suspended', 'replaced', 'invalid'));

ALTER TABLE certificates DROP CONSTRAINT IF EXISTS certificates_issued_sealed_chk;
ALTER TABLE certificates ADD CONSTRAINT certificates_issued_sealed_chk
  CHECK (status IN ('draft', 'pending_approval', 'pending_signatures', 'scheduled') OR (certificate_hash IS NOT NULL AND signature IS NOT NULL));

ALTER TABLE certificates ADD COLUMN IF NOT EXISTS scheduled_for timestamptz;
ALTER TABLE certificates ADD COLUMN IF NOT EXISTS schedule_timezone text;
ALTER TABLE certificates ADD COLUMN IF NOT EXISTS schedule_id text;
ALTER TABLE certificates ADD COLUMN IF NOT EXISTS schedule_send_email boolean NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS certificates_scheduled_due_idx
  ON certificates (scheduled_for) WHERE status = 'scheduled' AND deleted_at IS NULL AND is_deleted = false;

-- 2. Support 'scheduled' and 'canceled' status on bulk_jobs.
ALTER TABLE bulk_jobs DROP CONSTRAINT IF EXISTS bulk_jobs_status_check;
ALTER TABLE bulk_jobs ADD CONSTRAINT bulk_jobs_status_check
  CHECK (status IN ('queued', 'processing', 'scheduled', 'completed', 'failed', 'canceled'));

ALTER TABLE bulk_jobs ADD COLUMN IF NOT EXISTS scheduled_for timestamptz;
ALTER TABLE bulk_jobs ADD COLUMN IF NOT EXISTS schedule_timezone text;

CREATE INDEX IF NOT EXISTS bulk_jobs_scheduled_due_idx
  ON bulk_jobs (scheduled_for) WHERE status = 'scheduled' AND deleted_at IS NULL AND is_deleted = false;

-- 3. Recurring issuance schedules (group + template, every N months/years).
CREATE TABLE IF NOT EXISTS issuance_schedules (
  id                 text PRIMARY KEY,
  organization_id    text NOT NULL REFERENCES organizations (id) DEFERRABLE INITIALLY DEFERRED,
  group_id           text NOT NULL REFERENCES recipient_groups (id) DEFERRABLE INITIALLY DEFERRED,
  template_id        text NOT NULL REFERENCES certificate_templates (id) DEFERRABLE INITIALLY DEFERRED,
  title              text NOT NULL,
  description        text NOT NULL DEFAULT '',
  type               text NOT NULL,
  issuer_name        text NOT NULL,
  issuer_designation text NOT NULL DEFAULT '',
  send_email         boolean NOT NULL DEFAULT true,
  interval_unit      text NOT NULL CHECK (interval_unit IN ('months', 'years')),
  interval_count     integer NOT NULL CHECK (interval_count >= 1 AND interval_count <= 120),
  expiry_months      integer CHECK (expiry_months IS NULL OR expiry_months >= 1),
  timezone           text NOT NULL DEFAULT 'UTC',
  anchor_day         integer NOT NULL CHECK (anchor_day >= 1 AND anchor_day <= 31),
  anchor_time        text NOT NULL DEFAULT '09:00',
  next_run_at        timestamptz NOT NULL,
  last_run_at        timestamptz,
  status             text NOT NULL CHECK (status IN ('active', 'paused', 'canceled')),
  paused_reason      text,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  deleted_at         timestamptz,
  is_deleted         boolean NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS issuance_schedules_due_idx
  ON issuance_schedules (next_run_at) WHERE status = 'active' AND deleted_at IS NULL AND is_deleted = false;

-- 4. Execution snapshot & idempotency log for recurring schedule runs (multi-server & retry safe).
CREATE TABLE IF NOT EXISTS issuance_schedule_runs (
  id                      text PRIMARY KEY,
  schedule_id             text NOT NULL REFERENCES issuance_schedules (id) ON DELETE CASCADE,
  organization_id         text NOT NULL,
  run_key                 text NOT NULL UNIQUE,
  status                  text NOT NULL CHECK (status IN ('running', 'completed', 'partial', 'paused', 'failed')),
  recipient_snapshot      jsonb NOT NULL DEFAULT '[]'::jsonb,
  processed_recipient_ids text[] NOT NULL DEFAULT '{}',
  issued_count            integer NOT NULL DEFAULT 0,
  draft_count             integer NOT NULL DEFAULT 0,
  error_message           text,
  started_at              timestamptz NOT NULL DEFAULT now(),
  completed_at            timestamptz
);

-- 5. Add webhook events for scheduled issuance.
ALTER TABLE webhooks DROP CONSTRAINT IF EXISTS webhooks_events_chk;
ALTER TABLE webhooks ADD CONSTRAINT webhooks_events_chk CHECK (events <@ ARRAY[
  'certificate.issued', 'certificate.revoked', 'certificate.replaced', 'certificate.verified', 'certificate.expiring',
  'certificate.approval_requested', 'certificate.approved', 'certificate.rejected',
  'certificate.scheduled', 'schedule.ran', 'schedule.paused', 'schedule.canceled'
]::text[]);

ALTER TABLE webhook_deliveries DROP CONSTRAINT IF EXISTS webhook_deliveries_event_check;
ALTER TABLE webhook_deliveries ADD CONSTRAINT webhook_deliveries_event_check CHECK (event IN (
  'certificate.issued', 'certificate.revoked', 'certificate.replaced', 'certificate.verified', 'certificate.expiring',
  'certificate.approval_requested', 'certificate.approved', 'certificate.rejected',
  'certificate.scheduled', 'schedule.ran', 'schedule.paused', 'schedule.canceled'
));
