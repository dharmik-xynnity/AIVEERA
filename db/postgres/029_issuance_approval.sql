-- Approval before issuing (AV-75): organizations can require a second person to approve certificates before they are
-- issued (all certificates, bulk batches only, or chosen templates; organizations.settings.approval). Certificates wait
-- in the new status pending_approval; staff need the new permission certificates.approve. Safe to run twice.

-- New certificate status. Certificates waiting for approval are not sealed yet.
ALTER TABLE certificates DROP CONSTRAINT IF EXISTS certificates_status_check;
ALTER TABLE certificates ADD CONSTRAINT certificates_status_check
  CHECK (status IN ('draft', 'pending_approval', 'issued', 'revoked', 'suspended', 'replaced', 'invalid'));
ALTER TABLE certificates DROP CONSTRAINT IF EXISTS certificates_issued_sealed_chk;
ALTER TABLE certificates ADD CONSTRAINT certificates_issued_sealed_chk
  CHECK (status IN ('draft', 'pending_approval') OR (certificate_hash IS NOT NULL AND signature IS NOT NULL));

-- The latest approval request: {requestedBy, requestedAt, sendEmail, decision, decidedBy, decidedAt, comment}.
ALTER TABLE certificates ADD COLUMN IF NOT EXISTS approval jsonb;
COMMENT ON COLUMN certificates.approval IS 'Latest approval request (AV-75). A rejected certificate is back in draft and keeps the comment here.';
CREATE INDEX IF NOT EXISTS certificates_pending_approval_idx ON certificates (organization_id) WHERE status = 'pending_approval' AND deleted_at IS NULL;

-- A bulk batch is approved as a whole; its certificates wait in pending_approval until then.
ALTER TABLE bulk_jobs ADD COLUMN IF NOT EXISTS approval jsonb;
COMMENT ON COLUMN bulk_jobs.approval IS 'Approval request of the whole batch (AV-75), same shape as certificates.approval.';

-- New staff permission.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_permissions_chk;
ALTER TABLE users ADD CONSTRAINT users_permissions_chk CHECK (permissions <@ ARRAY[
  'certificates.view', 'certificates.create', 'certificates.edit_draft', 'certificates.issue',
  'certificates.download', 'certificates.revoke', 'certificates.approve', 'templates.manage', 'recipients.manage', 'reports.view'
]::text[]);

-- New webhook events.
ALTER TABLE webhooks DROP CONSTRAINT IF EXISTS webhooks_events_chk;
ALTER TABLE webhooks ADD CONSTRAINT webhooks_events_chk CHECK (events <@ ARRAY[
  'certificate.issued', 'certificate.revoked', 'certificate.replaced', 'certificate.verified', 'certificate.expiring',
  'certificate.approval_requested', 'certificate.approved', 'certificate.rejected'
]::text[]);
ALTER TABLE webhook_deliveries DROP CONSTRAINT IF EXISTS webhook_deliveries_event_check;
ALTER TABLE webhook_deliveries ADD CONSTRAINT webhook_deliveries_event_check CHECK (event IN (
  'certificate.issued', 'certificate.revoked', 'certificate.replaced', 'certificate.verified', 'certificate.expiring',
  'certificate.approval_requested', 'certificate.approved', 'certificate.rejected'
));

-- In-app messages for one person (approval requests and decisions). Read with SQL, not kept in memory.
CREATE TABLE IF NOT EXISTS user_notifications (
  id               text PRIMARY KEY,
  user_id          text NOT NULL REFERENCES users (id) DEFERRABLE INITIALLY DEFERRED,
  organization_id  text REFERENCES organizations (id) DEFERRABLE INITIALLY DEFERRED,
  kind             text NOT NULL,
  title            text NOT NULL,
  detail           text NOT NULL DEFAULT '',
  href             text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  read_at          timestamptz,
  deleted_at       timestamptz
);
COMMENT ON TABLE user_notifications IS 'In-app messages for one user (AV-75: approval requests and decisions).';
CREATE INDEX IF NOT EXISTS user_notifications_user_idx ON user_notifications (user_id, created_at DESC) WHERE deleted_at IS NULL;

INSERT INTO email_templates (key, name, description, subject, body, variables)
VALUES
  (
    'approval_requested',
    'Approval requested',
    'Sent to the people who can approve certificates when a certificate or bulk batch waits for approval.',
    'Approval needed: {{count}} certificate(s) for {{organization}}',
    'Hi {{name}},

{{requester}} asked to issue {{count}} certificate(s) for {{organization}}: {{item}}.

Nothing is issued or emailed to recipients until someone approves it.

[[Review approvals|{{link}}]]',
    ARRAY['platformName', 'name', 'requester', 'count', 'item', 'organization', 'link']
  ),
  (
    'approval_approved',
    'Approval granted',
    'Sent to the person who asked for approval when the request is approved.',
    'Approved: {{item}}',
    'Hi {{name}},

{{approver}} approved {{count}} certificate(s) for {{organization}}: {{item}}. They are issued now.

Comment: {{comment}}

[[Open|{{link}}]]',
    ARRAY['platformName', 'name', 'approver', 'count', 'item', 'organization', 'comment', 'link']
  ),
  (
    'approval_rejected',
    'Approval rejected',
    'Sent to the person who asked for approval when the request is rejected. The certificates go back to draft.',
    'Not approved: {{item}}',
    'Hi {{name}},

{{approver}} rejected {{count}} certificate(s) for {{organization}}: {{item}}. They are back in draft, so you can change them and ask again.

Comment: {{comment}}

[[Open|{{link}}]]',
    ARRAY['platformName', 'name', 'approver', 'count', 'item', 'organization', 'comment', 'link']
  )
ON CONFLICT (key) DO NOTHING;
