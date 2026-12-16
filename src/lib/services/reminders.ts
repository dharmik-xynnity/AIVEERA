import { mutate } from "@/lib/db/store";
import { effectiveStatus } from "@/lib/certificate/status";
import { appUrl, formatDate } from "@/lib/utils";
import { queueEmail } from "./mail";
import { hasFeature } from "./plans";
import { dispatchWebhook } from "./webhooks";

/** Expiry reminder job (SRS §19): sends reminders N days before expiry (per-org schedule), once per threshold. */
export async function runExpiryReminders(now = new Date()) {
  const events: { orgId: string; certificateId: string; days: number; expiresAt: string }[] = [];
  const sent = await mutate((db) => {
    let count = 0;
    const today = now.toISOString().slice(0, 10);
    for (const c of db.certificates) {
      if (!c.expiresAt || effectiveStatus(c, now) !== "valid" || !c.recipientEmail) continue;
      const org = db.organizations.find((o) => o.id === c.organizationId);
      if (!org || !org.settings.expiryReminders || !hasFeature(db, org, "email_delivery")) continue;
      const days = Math.round((new Date(`${c.expiresAt}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()) / 86400000);
      const threshold = [...org.settings.reminderDays].sort((a, b) => a - b).find((d) => days <= d && !c.remindersSent.includes(d));
      if (threshold === undefined) continue;
      queueEmail(db, "certificate_expiring", c.recipientEmail, {
        recipient: c.recipientName, organization: org.name, title: c.title, certificateId: c.certificateNumber,
        expiresAt: formatDate(c.expiresAt, true), days: String(days), viewLink: `${appUrl()}/c/${c.certificateNumber}`,
      }, org);
      // mark this and any larger thresholds as handled
      for (const d of org.settings.reminderDays) if (d >= threshold && !c.remindersSent.includes(d)) c.remindersSent.push(d);
      events.push({ orgId: org.id, certificateId: c.certificateNumber, days, expiresAt: c.expiresAt });
      count++;
    }
    return count;
  });
  for (const e of events) dispatchWebhook(e.orgId, "certificate.expiring", { certificateId: e.certificateId, daysRemaining: e.days, expiresAt: e.expiresAt });
  return sent;
}
