// Dry run of the database migrations: checks every SQL script without changing the real database.
//
//   npm run db:migrate-dry                  all checks
//   npm run db:migrate-dry -- --schema-only copy only the schema of the database (faster for large databases)
//   npm run db:migrate-dry -- --skip-copy   skip check 3 (no copy of the database is made)
//   npm run db:migrate-dry -- --no-demo     run without the demo accounts, like `db:migrate -- --no-demo`
//
// Checks, in order:
//   1. Every .sql file in db/postgres is listed in scripts/db-migrate.mjs, and every listed file exists.
//   2. All scripts apply to an empty database, and a second run applies nothing (idempotent).
//   3. The scripts not yet applied to DATABASE_URL apply to a copy of it (pg_dump), data included,
//      so a change that conflicts with existing rows (a new unique index, a NOT NULL column) is found here.
// The real database is only read (pg_dump). The scratch databases are dropped afterwards, also on failure.
// Connection comes from DATABASE_URL, then .env.<NODE_ENV>.local / .env.local / .env.<NODE_ENV> / .env, then the local default (as in db-migrate.mjs).
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sqlDir = path.join(root, "db", "postgres");
const migrateScript = path.join(root, "scripts", "db-migrate.mjs");

const args = new Set(process.argv.slice(2));
const schemaOnly = args.has("--schema-only");
const skipCopy = args.has("--skip-copy");
const noDemo = args.has("--no-demo");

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

const databaseUrl = process.env.DATABASE_URL || "postgresql://postgres:postgres@localhost:5432/AIVIRA_DEV";
const url = new URL(databaseUrl);
const host = url.hostname || "localhost";
const port = url.port || "5432";
const user = decodeURIComponent(url.username || "postgres");
const password = decodeURIComponent(url.password || "");
const DB_NAME = decodeURIComponent(url.pathname.replace(/^\//, "")) || "AIVIRA_DEV";

function findTool(name) {
  const fromPath = spawnSync(process.platform === "win32" ? "where.exe" : "which", [name], { encoding: "utf8" });
  const found = (fromPath.stdout || "").split(/\r?\n/).map((l) => l.trim()).find((l) => new RegExp(`${name}(\\.exe)?$`, "i").test(l));
  if (found && fs.existsSync(found)) return found;
  const base = "C:/Program Files/PostgreSQL";
  if (fs.existsSync(base)) {
    for (const version of fs.readdirSync(base).sort().reverse()) {
      const candidate = path.join(base, version, "bin", `${name}.exe`);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  throw new Error(`${name} was not found. Install PostgreSQL or add its bin folder to PATH.`);
}
const psqlBin = findTool("psql");

const pgEnv = { ...process.env, PGPASSWORD: password, PGCLIENTENCODING: "UTF8" };
const conn = (database) => ["-h", host, "-p", String(port), "-U", user, "-d", database];

function run(bin, argv, extraEnv = {}) {
  const result = spawnSync(bin, argv, { env: { ...pgEnv, ...extraEnv }, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error((result.stderr || result.stdout || `${path.basename(bin)} failed`).trim());
  return (result.stdout || "").trim();
}
const query = (database, sql) => run(psqlBin, [...conn(database), "-v", "ON_ERROR_STOP=1", "-q", "-tA", "-c", sql]);
const literal = (s) => `'${String(s).replace(/'/g, "''")}'`;
const ident = (s) => `"${String(s).replace(/"/g, '""')}"`;
const urlFor = (database) => {
  const u = new URL(databaseUrl);
  u.pathname = `/${encodeURIComponent(database)}`;
  return u.toString();
};

/** Runs db-migrate.mjs against another database; returns its output, or throws with it. */
function migrate(database) {
  const argv = [migrateScript, ...(noDemo ? ["--no-demo"] : [])];
  return run(process.execPath, argv, { DATABASE_URL: urlFor(database) });
}
const appliedCount = (output) => Number(/done\s+(\d+) applied/.exec(output)?.[1] ?? NaN);

const scratch = [];
function scratchName(kind) {
  const name = `${DB_NAME}_dry_${kind}_${crypto.randomBytes(3).toString("hex")}`.slice(0, 63);
  scratch.push(name);
  return name;
}
function dropScratch() {
  for (const name of scratch) {
    try {
      query("postgres", `DROP DATABASE IF EXISTS ${ident(name)} WITH (FORCE)`);
    } catch (error) {
      console.error(`  could not drop scratch database ${name}: ${error.message}`);
    }
  }
}

const results = [];
const pass = (name, detail) => { results.push({ ok: true, name }); console.log(`ok    ${name}${detail ? ` · ${detail}` : ""}`); };
/** Keeps PostgreSQL's own lines (file and line, ERROR, DETAIL, HINT…) and drops the Node.js stack of db-migrate.mjs. */
function pgMessage(text) {
  const lines = String(text).split(/\r?\n/).map((l) => l.replace(/^Error: /, ""));
  // a caret line belongs to PostgreSQL only right after its "LINE n:" quote
  const pg = lines.filter((l, i) => /^(psql:|ERROR:|DETAIL:|HINT:|LINE \d+:|CONTEXT:)/.test(l) || /\bERROR:/.test(l)
    || (/^\s+\^\s*$/.test(l) && /^LINE \d+:/.test(lines[i - 1] ?? "")));
  return (pg.length ? pg : lines.filter((l) => !/^\s+at |^Node\.js v/.test(l))).join("\n").trim();
}
const fail = (name, error) => {
  results.push({ ok: false, name });
  console.log(`FAIL  ${name}`);
  console.log(pgMessage(error.message ?? error).split("\n").map((l) => `      ${l}`).join("\n"));
};
const skip = (name, why) => console.log(`skip  ${name} (${why})`);

console.log(`Dry run of db/postgres migrations · target ${DB_NAME} on ${host}:${port} (read only)\n`);

let dumpFile = null;
try {
  // ---------------------------------------------------------------------------------------- 1. script list
  const listed = [...fs.readFileSync(migrateScript, "utf8").matchAll(/file:\s*"([^"]+\.sql)"/g)].map((m) => m[1]);
  const onDisk = fs.readdirSync(sqlDir).filter((f) => f.endsWith(".sql")).sort();
  const unlisted = onDisk.filter((f) => !listed.includes(f));
  const missing = listed.filter((f) => !onDisk.includes(f));
  const outOfOrder = listed.filter((f, i) => i > 0 && f.localeCompare(listed[i - 1]) < 0);
  if (unlisted.length || missing.length || outOfOrder.length) {
    fail("1. Script list", new Error([
      unlisted.length ? `Not listed in scripts/db-migrate.mjs (never applied): ${unlisted.join(", ")}` : "",
      missing.length ? `Listed but missing in db/postgres: ${missing.join(", ")}` : "",
      outOfOrder.length ? `Listed out of order: ${outOfOrder.join(", ")}` : "",
    ].filter(Boolean).join("\n")));
  } else {
    pass("1. Script list", `${listed.length} scripts, all listed in order`);
  }

  // ---------------------------------------------------------------------------------------- target status (read only)
  const targetExists = query("postgres", `SELECT 1 FROM pg_database WHERE datname = ${literal(DB_NAME)}`) === "1";
  let pending = listed.filter((f) => f !== "001_create_database.sql");
  if (!targetExists) {
    console.log(`      ${DB_NAME} does not exist yet: db:migrate would create it and apply all scripts`);
  } else {
    const hasLedger = query(DB_NAME, "SELECT to_regclass('public.schema_migrations') IS NOT NULL") === "t";
    const done = hasLedger ? query(DB_NAME, "SELECT filename FROM schema_migrations").split(/\r?\n/).filter(Boolean) : [];
    const demoSkipped = noDemo ? ["004_demo_accounts.sql"] : [];
    pending = pending.filter((f) => !done.includes(f) && !demoSkipped.includes(f));
    console.log(`      ${DB_NAME}: ${done.length} applied, ${pending.length} pending${pending.length ? `: ${pending.join(", ")}` : ""}`);
  }

  // ---------------------------------------------------------------------------------------- 2. empty database
  const fresh = scratchName("fresh");
  try {
    const first = migrate(fresh);
    const second = migrate(fresh);
    if (appliedCount(second) !== 0) throw new Error(`The second run applied ${appliedCount(second)} script(s) again:\n${second}`);
    pass("2. Empty database", `${appliedCount(first)} applied, then 0 on the second run`);
  } catch (error) {
    fail("2. Empty database (all scripts from 001)", error);
  }

  // ---------------------------------------------------------------------------------------- 3. copy of the database
  const step3 = `3. Copy of ${DB_NAME}${schemaOnly ? " (schema only)" : ""}`;
  if (skipCopy) skip(step3, "--skip-copy");
  else if (!targetExists) skip(step3, `${DB_NAME} does not exist; check 2 covers a new database`);
  else if (!pending.length) skip(step3, "no pending scripts");
  else {
    try {
      const pgDump = findTool("pg_dump");
      dumpFile = path.join(os.tmpdir(), `aiveera-dry-${crypto.randomBytes(4).toString("hex")}.sql`);
      run(pgDump, [...conn(DB_NAME), "--no-owner", "--no-privileges", "--file", dumpFile, ...(schemaOnly ? ["--schema-only"] : [])]);
      const copy = scratchName("copy");
      query("postgres", `CREATE DATABASE ${ident(copy)} WITH ENCODING 'UTF8' TEMPLATE template0`);
      run(psqlBin, [...conn(copy), "-v", "ON_ERROR_STOP=1", "-q", "-f", dumpFile]);
      if (schemaOnly) {
        // the ledger's rows say which scripts are applied
        const done = query(DB_NAME, "SELECT string_agg(quote_literal(filename), ',') FROM schema_migrations");
        if (done) query(copy, `INSERT INTO schema_migrations (filename) SELECT unnest(ARRAY[${done}]) ON CONFLICT DO NOTHING`);
      }
      const out = migrate(copy);
      if (appliedCount(out) !== pending.length) throw new Error(`Expected ${pending.length} script(s) to apply, got:\n${out}`);
      pass(step3, `applied ${pending.join(", ")}`);
    } catch (error) {
      fail(step3, error);
    }
  }
} finally {
  if (dumpFile) fs.rmSync(dumpFile, { force: true });
  dropScratch();
}

const failed = results.filter((r) => !r.ok);
console.log(failed.length
  ? `\n${failed.length} check(s) failed. Nothing was changed in ${DB_NAME}.`
  : `\nAll checks passed. Nothing was changed in ${DB_NAME}; run \`npm run db:migrate\` to apply.`);
process.exit(failed.length ? 1 : 0);
