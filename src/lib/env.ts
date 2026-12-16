export function devMailboxEnabled() {
  if (process.env.DEV_MAILBOX === "false") return false;
  if (process.env.DEV_MAILBOX === "true") return true;
  return process.env.NODE_ENV !== "production";
}
