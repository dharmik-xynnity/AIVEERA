-- Enterprise sales enquiries (AV-48) and configurable sales email on platform_settings.
ALTER TABLE platform_settings
  ADD COLUMN IF NOT EXISTS sales_email text NOT NULL DEFAULT 'sales@aiveera.io';

CREATE TABLE IF NOT EXISTS enterprise_enquiries (
  id text PRIMARY KEY,
  organization_id text REFERENCES organizations(id),
  user_id text REFERENCES users(id),
  name text NOT NULL,
  work_email text NOT NULL,
  organization_name text NOT NULL,
  expected_certs_per_month integer NOT NULL DEFAULT 0,
  seats integer NOT NULL DEFAULT 0,
  message text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'converted', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE INDEX IF NOT EXISTS enterprise_enquiries_live_idx
  ON enterprise_enquiries (status, created_at DESC)
  WHERE deleted_at IS NULL;
