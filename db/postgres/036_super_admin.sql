-- Platform super administrator: super.admin@aiveera.ai
-- Runs in every environment (it is not demo data), so a database migrated with --no-demo still gets an admin.
-- Only a bcrypt hash (cost 12) is stored here, never the password itself. MFA is set up at first sign-in.
-- Skipped when an active account with this email already exists, so it never overwrites a changed password.

BEGIN;

INSERT INTO users (id, name, email, password_hash, role, status, organization_id, permissions, email_verified)
SELECT 'usr_super_admin', 'Platform Administrator', 'super.admin@aiveera.ai',
       '$2a$12$U4Nqv1vvjc0eZ.tZKXV8/.7qNfqr9H5.yU0xYqhIBad.e9HmdOiwO',
       'super_admin', 'active', NULL, '{}', true
WHERE NOT EXISTS (
  SELECT 1 FROM users WHERE lower(email) = 'super.admin@aiveera.ai' AND deleted_at IS NULL
);

INSERT INTO audit_logs (id, user_id, user_name, action, entity_type, entity_id, new_value, metadata)
SELECT 'aud_036_super_admin', NULL, 'System (migration 036)', 'user.created', 'user', 'usr_super_admin',
       '{"email":"super.admin@aiveera.ai","role":"super_admin"}'::jsonb,
       '{"source":"db/postgres/036_super_admin.sql"}'::jsonb
WHERE EXISTS (SELECT 1 FROM users WHERE id = 'usr_super_admin')
  AND NOT EXISTS (SELECT 1 FROM audit_logs WHERE id = 'aud_036_super_admin');

COMMIT;
