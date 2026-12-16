-- AIVEERA development database.
-- Run this connected to the maintenance database `postgres` (not AIVIRA_DEV):
--
--   & "C:\Program Files\PostgreSQL\16\bin\psql.exe" -U postgres -h localhost -p 5432 -d postgres -f db/postgres/001_create_database.sql
--
-- Quoted so the name stays AIVIRA_DEV (unquoted identifiers are folded to lowercase).

SELECT format('CREATE DATABASE %I WITH ENCODING ''UTF8'' TEMPLATE template0', 'AIVIRA_DEV')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'AIVIRA_DEV')\gexec
