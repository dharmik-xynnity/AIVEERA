// Database setup and migrations for AIVEERA.
//
//   npm run db:migrate              apply any SQL files that have not run yet (also used for first-time setup)
//   npm run db:migrate -- --no-demo skip the demo accounts (use this for production)
//   npm run db:reset                DROP and recreate the development database from scratch
//
// Connection comes from DATABASE_URL, then .env.<NODE_ENV>.local / .env.local / .env.<NODE_ENV> / .env, then the local default.
// Each applied file is recorded in schema_migrations and skipped next time.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sqlDir = path.join(root, "db", "postgres");

/** Ordered list of SQL files. `demo` files are skipped with --no-demo or AIVEERA_SEED_DEMO=false. */
const SCRIPTS = [
  { file: "001_create_database.sql", database: "postgres" },
  { file: "002_schema.sql" },
  { file: "003_reference_data.sql" },
  { file: "004_demo_accounts.sql", demo: true },
  { file: "005_default_templates.sql" },
  { file: "006_ai_configuration.sql" },
  { file: "007_ai_design_importer.sql" },
  { file: "008_ai_feature_agents.sql" },
  { file: "009_ai_plans_and_costs.sql" },
  { file: "010_countries.sql" },
  { file: "011_hardening_and_growth.sql" },
  { file: "012_gujarati_language.sql" },
  { file: "013_multi_server.sql" },
  { file: "014_billing_and_sso.sql" },
  { file: "015_payment_providers.sql" },
  { file: "016_billing_ledger.sql" },
  { file: "017_soft_delete.sql" },
  { file: "018_email_ses_transport.sql" },
  { file: "019_more_default_templates.sql" },
  { file: "020_remove_sso.sql" },
  { file: "021_retention_deleted_days.sql" },
  { file: "022_open_badges.sql" },
  { file: "023_pdf_signing.sql" },
  { file: "024_enterprise_enquiries.sql" },
  { file: "025_enterprise_enquiry_email.sql" },
  { file: "026_enterprise_contracts.sql" },
  { file: "028_recipient_accounts.sql" },
  { file: "029_issuance_approval.sql" },
  { file: "030_signatories.sql" },
  { file: "031_scheduled_issuance.sql" },
  { file: "032_lms_integrations.sql" },
  { file: "033_legal_documents.sql" },
  { file: "034_plan_lifecycle.sql" },
  { file: "035_plan_listing.sql" },
  { file: "036_super_admin.sql" }
];

const args = new Set(process.argv.slice(2));
const reset = args.has("--reset");

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (process.env[key] === undefined) process.env[key] = value;
  }
}
// Same order as Next.js: earlier files win, and real environment variables win over all of them.
const envMode = process.env.NODE_ENV || "development";
for (const name of [`.env.${envMode}.local`, ".env.local", `.env.${envMode}`, ".env"]) loadEnvFile(path.join(root, name));

const seedDemo = !args.has("--no-demo") && process.env.AIVEERA_SEED_DEMO !== "false";
const databaseUrl = process.env.DATABASE_URL || "postgresql://postgres:postgres@localhost:5432/AIVIRA_DEV";
const url = new URL(databaseUrl);
const host = url.hostname || "localhost";
const port = url.port || "5432";
const user = decodeURIComponent(url.username || "postgres");
const password = decodeURIComponent(url.password || "");
const DB_NAME = decodeURIComponent(url.pathname.replace(/^\//, "")) || "AIVIRA_DEV";

function findPsql() {
  const fromPath = spawnSync(process.platform === "win32" ? "where.exe" : "which", ["psql"], { encoding: "utf8" });
  const found = (fromPath.stdout || "").split(/\r?\n/).map((l) => l.trim()).find((l) => /psql(\.exe)?$/i.test(l));
  if (found && fs.existsSync(found)) return found;
  const base = "C:/Program Files/PostgreSQL";
  if (fs.existsSync(base)) {
    for (const version of fs.readdirSync(base).sort().reverse()) {
      const candidate = path.join(base, version, "bin", "psql.exe");
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  throw new Error("psql was not found. Install PostgreSQL or add psql to PATH.");
}
const psqlBin = findPsql();

function psql(database, psqlArgs) {
  const result = spawnSync(psqlBin, ["-h", host, "-p", String(port), "-U", user, "-d", database, "-v", "ON_ERROR_STOP=1", "-q", ...psqlArgs], {
    env: { ...process.env, PGPASSWORD: password, PGCLIENTENCODING: "UTF8" },
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error((result.stderr || result.stdout || "psql failed").trim());
  return (result.stdout || "").trim();
}
const query = (database, sql) => psql(database, ["-tA", "-c", sql]);
const literal = (s) => `'${String(s).replace(/'/g, "''")}'`;
const ident = (s) => `"${String(s).replace(/"/g, '""')}"`;
const databaseExists = () => query("postgres", `SELECT 1 FROM pg_database WHERE datname = ${literal(DB_NAME)}`) === "1";
const ledgerExists = () => query(DB_NAME, "SELECT to_regclass('public.schema_migrations') IS NOT NULL") === "t";
const isRecorded = (file) => query(DB_NAME, `SELECT 1 FROM schema_migrations WHERE filename = ${literal(file)}`) === "1";
const record = (file) => query(DB_NAME, `INSERT INTO schema_migrations (filename) VALUES (${literal(file)}) ON CONFLICT (filename) DO NOTHING`);

// ------------------------------------------------------------------------------------------------ reset (development only)
if (reset) {
  const local = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(host);
  if (process.env.NODE_ENV === "production" || (!local && !args.has("--force"))) {
    console.error(`Refusing to reset ${DB_NAME} on ${host}: resets are for local development databases only.`);
    process.exit(1);
  }
  if (!args.has("--yes")) {
    console.error(`This permanently deletes every row in ${DB_NAME}. Re-run with --yes to confirm.`);
    process.exit(1);
  }
  if (databaseExists()) {
    // Recreate the schema instead of dropping the database, so running app servers keep their connections.
    query(DB_NAME, "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO public");
    console.log(`reset ${DB_NAME} (all tables removed)`);
  }
}

// ------------------------------------------------------------------------------------------------ apply
let applied = 0;
let skipped = 0;
for (const entry of SCRIPTS) {
  if (entry.demo && !seedDemo) {
    console.log(`skip  ${entry.file} (demo data disabled)`);
    skipped += 1;
    continue;
  }
  const full = path.join(sqlDir, entry.file);
  if (!fs.existsSync(full)) throw new Error(`Missing ${full}`);

  if (entry.database === "postgres") {
    if (databaseExists()) {
      console.log(`skip  ${entry.file} (database exists)`);
      skipped += 1;
      continue;
    }
    query("postgres", `CREATE DATABASE ${ident(DB_NAME)} WITH ENCODING 'UTF8' TEMPLATE template0`);
    console.log(`apply ${entry.file}`);
    applied += 1;
    continue;
  }

  if (ledgerExists() && isRecorded(entry.file)) {
    console.log(`skip  ${entry.file} (already applied)`);
    skipped += 1;
    continue;
  }
  psql(DB_NAME, ["-f", full]);
  record(entry.file);
  console.log(`apply ${entry.file}`);
  applied += 1;
}
console.log(`done  ${applied} applied, ${skipped} skipped · ${DB_NAME} on ${host}:${port}`);
