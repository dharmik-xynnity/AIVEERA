-- Allow AWS SES ('ses') as an email transport alongside 'smtp' and 'outbox'.
BEGIN;

ALTER TABLE emails DROP CONSTRAINT IF EXISTS emails_transport_check;
ALTER TABLE emails ADD CONSTRAINT emails_transport_check CHECK (transport IN ('ses', 'smtp', 'outbox'));

COMMIT;
