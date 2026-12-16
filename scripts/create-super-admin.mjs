// Creates the first platform super administrator (production databases are migrated with --no-demo,
// which seeds no users at all).
//
//   npm run admin:create -- --email super.admin@example.com [--name "Platform Administrator"]
//   npm run admin:create -- --email super.admin@example.com --reset-password   (new password for an existing super admin)
//
// The password is read from AIVEERA_ADMIN_PASSWORD, or asked for (hidden) when that is not set. It is never
// taken from the command line, so it does not end up in shell history.
// Connection: DATABASE_URL, then .env.<NODE_ENV>.local, .env.local, .env.<NODE_ENV>, .env (same order as Next.js).
// Safe while app servers are running: the users table's trigger records the change, and every server picks it up.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import bcrypt from "bcryptjs";
import pg from "pg";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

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
const mode = process.env.NODE_ENV || "development";
for (const name of [`.env.${mode}.local`, ".env.local", `.env.${mode}`, ".env"]) loadEnvFile(path.join(root, name));

// ------------------------------------------------------------------------------------------------ arguments
function parseArgs(argv) {
  const out = { flags: new Set() };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const [key, inline] = a.slice(2).split(/=(.*)/s);
    if (key === "reset-password" || key === "help") out.flags.add(key);
    else out[key] = inline ?? argv[++i];
  }
  return out;
}
const args = parseArgs(process.argv.slice(2));
if (args.flags.has("help") || !args.email) {
  console.log('Usage: npm run admin:create -- --email <address> [--name "<name>"] [--reset-password]\n' +
    "Password: AIVEERA_ADMIN_PASSWORD, or typed at the prompt.");
  process.exit(args.email ? 0 : 1);
}
if ("password" in args) {
  console.error("Do not pass the password on the command line. Set AIVEERA_ADMIN_PASSWORD or type it at the prompt.");
  process.exit(1);
}

const email = String(args.email).trim().toLowerCase();
const name = String(args.name ?? "Platform Administrator").trim();
const resetPassword = args.flags.has("reset-password");
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(`Not a valid email address: ${email}`);
if (!name) fail("The name cannot be empty.");

function fail(message) {
  console.error(message);
  process.exit(1);
}

// ------------------------------------------------------------------------------------------------ password
function ask(question, hidden) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = (s) => {
        if (s.startsWith(question)) rl.output.write(question);
        else if (s === "\r\n" || s === "\n") rl.output.write(s);
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer);
    });
  });
}

async function readPassword() {
  if (process.env.AIVEERA_ADMIN_PASSWORD) return process.env.AIVEERA_ADMIN_PASSWORD;
  if (!process.stdin.isTTY) fail("Set AIVEERA_ADMIN_PASSWORD (no terminal to ask for the password).");
  const first = await ask("Password: ", true);
  const second = await ask("Repeat password: ", true);
  if (first !== second) fail("The passwords do not match.");
  return first;
}

/** Same rules as passwordIssues() in src/lib/security.ts. */
function passwordIssues(pw, minLength) {
  const issues = [];
  if (pw.length < minLength) issues.push(`at least ${minLength} characters`);
  if (!/[A-Z]/.test(pw)) issues.push("an uppercase letter");
  if (!/[a-z]/.test(pw)) issues.push("a lowercase letter");
  if (!/[0-9]/.test(pw)) issues.push("a number");
  if (!/[^A-Za-z0-9]/.test(pw)) issues.push("a symbol");
  return issues;
}

// ------------------------------------------------------------------------------------------------ main
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) fail("DATABASE_URL is not set.");
const target = new URL(databaseUrl);

const client = new pg.Client({ connectionString: databaseUrl });
try {
  await client.connect();
} catch (error) {
  fail(`Cannot connect to ${target.hostname}${target.pathname}: ${error.message}`);
}

try {
  const ready = await client.query("SELECT to_regclass('public.users') IS NOT NULL AS ok");
  if (!ready.rows[0].ok) fail("The users table does not exist. Run npm run db:migrate -- --no-demo first.");

  const settings = await client.query("SELECT password_min_length FROM platform_settings LIMIT 1");
  const minLength = settings.rows[0]?.password_min_length ?? 10;

  const password = await readPassword();
  const issues = passwordIssues(password, minLength);
  if (issues.length) fail(`The password needs ${issues.join(", ")}.`);
  const hash = await bcrypt.hash(password, 12);

  await client.query("BEGIN");
  const existing = await client.query(
    "SELECT id, role FROM users WHERE lower(email) = $1 AND deleted_at IS NULL FOR UPDATE",
    [email],
  );
  const row = existing.rows[0];
  let userId;
  let action;

  if (row) {
    if (row.role !== "super_admin") fail(`${email} already belongs to a ${row.role} account. Use another address.`);
    if (!resetPassword) fail(`${email} is already a super administrator. Add --reset-password to give it a new password.`);
    userId = row.id;
    action = "user.password_reset";
    // a new session_version signs out every existing session; the failed-login lock is cleared
    await client.query(
      `UPDATE users SET password_hash = $2, status = 'active', failed_logins = 0, locked_until = NULL,
         session_version = session_version + 1, updated_at = now() WHERE id = $1`,
      [userId, hash],
    );
  } else {
    userId = `usr_${crypto.randomBytes(9).toString("base64url")}`;
    action = "user.created";
    await client.query(
      `INSERT INTO users (id, name, email, password_hash, role, status, organization_id, permissions, email_verified)
       VALUES ($1, $2, $3, $4, 'super_admin', 'active', NULL, '{}', true)`,
      [userId, name, email, hash],
    );
  }

  await client.query(
    `INSERT INTO audit_logs (id, user_id, user_name, action, entity_type, entity_id, new_value, metadata)
     VALUES ($1, NULL, 'System (create-super-admin)', $2, 'user', $3, $4, $5)`,
    [
      `aud_${crypto.randomBytes(9).toString("base64url")}`,
      action,
      userId,
      JSON.stringify({ email, role: "super_admin" }),
      JSON.stringify({ source: "scripts/create-super-admin.mjs" }),
    ],
  );
  await client.query("COMMIT");

  console.log(`${action === "user.created" ? "Created" : "Reset the password of"} super administrator ${email} (${userId}) on ${target.hostname}${target.pathname}.`);
  console.log("Sign in at /login. You will be asked to set up MFA before the admin console opens.");

  const demo = await client.query("SELECT email FROM users WHERE id = 'usr_platform_admin' AND deleted_at IS NULL");
  if (demo.rows.length) {
    console.warn(`Warning: the demo super admin ${demo.rows[0].email} (published password) exists in this database. Remove it before going live.`);
  }
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  fail(`Failed: ${error.message}`);
} finally {
  await client.end().catch(() => {});
}
