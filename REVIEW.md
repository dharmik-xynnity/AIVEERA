# PR review rules for AIVEERA

Used by the Claude PR review workflow (`.github/workflows/claude-review.yml`).

## Project rules

- **Soft delete is intended.** Rows use `deleted_at` / `is_deleted`; do not ask for permanent deletion.
  Saves (upserts) must keep resetting `is_deleted = false`.
- **Migrations.** New files in `db/postgres/` take the next free number after `main` and must be listed in
  `scripts/db-migrate.mjs`. Flag number clashes with `main`. Migrations must be safe to run twice.
- **Translations.** Every new UI text, action message and status label must be in
  `src/lib/i18n/text/{es,fr,gu,hi}.json` (or `src/lib/i18n/messages/*.ts` for message keys).
- **No unrelated churn.** Do not re-indent the translation JSON files or reformat unrelated code;
  flag whitespace-only changes.
- **`next-env.d.ts`.** Changes made by `next dev` (paths under `.next/dev/types`) must not be committed.
- **Write lock.** Never parse uploads, call the network or do slow work inside `mutate()`: it holds the
  database write lock.
- **Public forms** need a rate limit (`rateLimit` from `@/lib/security`).
- **Plan limits.** Use `effectiveCertificateLimit`, `effectiveStaffLimit` and `aiAllowance`, not the plan's own
  fields, so per-organization overrides apply.
- **Scheduled jobs** must be safe to run twice or on two servers, and must not reprocess the same rows forever.

## What to check

- Correctness bugs, data loss, and security: authorization checks, input validation, signatures and secrets.
- Whether the change does what its PR description and Jira story (AV-xx) say.
- Tests that cover the new behaviour.

## Comment format

1. A heading `## Claude review: commit <short sha>`.
2. A verdict line: **Ready to merge**, **Ready to merge, with small follow-ups**, or **Changes needed**.
3. Sections **Must fix**, **Should fix** and **Minor**. Leave out empty sections. Give each finding a file:line,
   what goes wrong, and a suggested fix.
