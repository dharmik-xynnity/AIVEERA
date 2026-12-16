import type { Database, EmailMessage, Locale, Organization } from "@/lib/types";
import { newId } from "@/lib/crypto";
import { escapeHtml } from "@/lib/security";
import { EMAIL_FOOTER, localizedEmail } from "@/lib/i18n/emails";
import { setEmailFailure } from "@/lib/db/logs";
import { appUrl } from "@/lib/utils";
import { activeMailTransport, getMailConfig, maskEmail, type MailConfig } from "@/lib/services/mail-config";

/**
 * Email service (SRS §19). Messages are rendered from admin-editable templates.
 * Delivered via AWS SES v2 when configured (`AIVEERA_MAIL_ENABLED=true`), otherwise SMTP when
 * `SMTP_HOST` is set; every message is also captured in the outbox.
 */

function interpolate(text: string, vars: Record<string, string>, html: boolean) {
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => {
    const v = vars[k] ?? "";
    return html ? escapeHtml(v) : v;
  });
}

export function renderEmail(db: Database, key: string, vars: Record<string, string>, org?: Organization | null, variant: "A" | "B" = "A", locale: Locale | null = null) {
  const tpl = db.emailTemplates.find((t) => t.key === key);
  if (!tpl) throw new Error(`Email template ${key} not found`);
  const allVars = { platformName: db.settings.platformName, ...vars };
  const local = localizedEmail(tpl, locale);
  const subjectSource = local ? local.subject : variant === "B" && tpl.subjectB?.trim() ? tpl.subjectB : tpl.subject;
  const bodySource = local ? local.body : variant === "B" && tpl.bodyB?.trim() ? tpl.bodyB : tpl.body;
  const subject = interpolate(subjectSource, allVars, false);
  const primary = org?.branding.primaryColor ?? "#1d4ed8";

  const blocks = bodySource.split(/\n\n+/);
  const htmlBlocks = blocks.map((block) => {
    const btn = /^\[\[(.+?)\|(.+?)\]\]$/.exec(block.trim());
    if (btn) {
      const label = interpolate(btn[1], allVars, true);
      const href = interpolate(btn[2], allVars, true);
      return `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:24px 0 12px"><tr><td align="center" bgcolor="${primary}" style="border-radius:8px"><a href="${href}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 22px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px">${label}</a></td></tr></table><p style="margin:0 0 16px;font-size:12px;line-height:1.5;color:#64748b;word-break:break-all">If the button doesn&#39;t work, copy and paste this link into your browser:<br/><a href="${href}" target="_blank" rel="noopener noreferrer" style="color:${primary};text-decoration:underline">${href}</a></p>`;
    }
    return `<p style="margin:0 0 14px;line-height:1.6">${interpolate(block, allVars, true).replace(/\n/g, "<br/>")}</p>`;
  });
  const text = blocks
    .map((b) => b.replace(/^\[\[(.+?)\|(.+?)\]\]$/, "$1: $2"))
    .map((b) => interpolate(b, allVars, false))
    .join("\n\n");

  const header = org
    ? `${org.logo ? `<img src="${org.logo}" alt="" width="40" height="40" style="vertical-align:middle;border-radius:8px;margin-right:10px"/>` : ""}<strong style="font-size:16px;vertical-align:middle">${escapeHtml(org.name)}</strong>`
    : `<img src="${appUrl()}/brand/aivira-logo.png?v=aiveera2" alt="${escapeHtml(db.settings.platformName)} — Certificate Verification System" width="220" height="47" style="display:block;border:0"/>`;
  const footer = org?.branding.emailFooter
    ? escapeHtml(org.branding.emailFooter)
    : interpolate(EMAIL_FOOTER[local && locale ? locale : "en"], allVars, true);

  const html = `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#0f172a">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 12px">
<table width="560" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:14px;overflow:hidden;border:1px solid #e2e8f0">
<tr><td style="height:5px;background:${primary}"></td></tr>
<tr><td style="padding:24px 32px 8px">${header}</td></tr>
<tr><td style="padding:16px 32px 24px;font-size:15px">${htmlBlocks.join("")}</td></tr>
<tr><td style="padding:16px 32px;background:#f8fafc;color:#64748b;font-size:12px;border-top:1px solid #e2e8f0">${footer}</td></tr>
</table></td></tr></table></body></html>`;

  return { subject, html, text };
}

let cachedSes: { key: string; client: import("@aws-sdk/client-sesv2").SESv2Client } | null = null;

async function getSesClient(config: MailConfig) {
  const key = `${config.region}|${config.authMode}|${config.profile}|${config.accessKeyId}`;
  if (cachedSes && cachedSes.key === key) return cachedSes.client;
  const { SESv2Client } = await import("@aws-sdk/client-sesv2");
  let credentials: import("@aws-sdk/client-sesv2").SESv2ClientConfig["credentials"];
  if (config.authMode === "static") {
    credentials = { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey };
  } else if (config.profile) {
    const { fromIni } = await import("@aws-sdk/credential-providers");
    credentials = fromIni({ profile: config.profile });
  }
  const client = new SESv2Client({
    region: config.region,
    ...(credentials ? { credentials } : {}),
    requestHandler: { requestTimeout: 25_000 },
  });
  cachedSes = { key, client };
  return client;
}

async function deliverSes(msg: EmailMessage) {
  const config = getMailConfig();
  const { SendEmailCommand } = await import("@aws-sdk/client-sesv2");
  const client = await getSesClient(config);
  await client.send(
    new SendEmailCommand({
      FromEmailAddress: config.from,
      Destination: { ToAddresses: [msg.to] },
      Content: {
        Simple: {
          Subject: { Data: msg.subject, Charset: "UTF-8" },
          Body: {
            Text: { Data: msg.text, Charset: "UTF-8" },
            ...(msg.html.trim() ? { Html: { Data: msg.html, Charset: "UTF-8" } } : {}),
          },
        },
      },
    }),
  );
  console.info(
    `[MAIL] sent to=${maskEmail(msg.to)} template=${msg.template} via SES v2 (region=${config.region}, authMode=${config.authMode})`,
  );
}

async function deliverSmtp(msg: EmailMessage) {
  const nodemailer = await import("nodemailer");
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT ?? 587),
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
  await transport.sendMail({ from: getMailConfig().from, to: msg.to, subject: msg.subject, html: msg.html, text: msg.text });
}

/** Queue an email inside an existing mutation. SES/SMTP delivery happens asynchronously afterwards. */
function chooseVariant(db: Database, key: string): "A" | "B" {
  const tpl = db.emailTemplates.find((template) => template.key === key);
  if (tpl?.subjectB?.trim() && tpl.bodyB?.trim() && Math.random() < 0.5) return "B";
  return "A";
}

function looksLikeBounce(message: string) {
  return /550|5\.1\.[01]|user unknown|mailbox unavailable|recipient rejected|address rejected/i.test(message);
}

export function queueEmail(db: Database, key: string, to: string, vars: Record<string, string>, org?: Organization | null, fallbackLocale: Locale | null = null) {
  const variant = chooseVariant(db, key);
  const { subject, html, text } = renderEmail(db, key, vars, org, variant, db.users.find((u) => u.email === to.toLowerCase())?.locale ?? fallbackLocale);
  const transport = activeMailTransport();
  const msg: EmailMessage = {
    id: newId("eml"), to, subject, html, text, template: key, organizationId: org?.id ?? null,
    status: transport === "outbox" ? "captured" : "sent", transport, variant, error: null,
    createdAt: new Date().toISOString(),
  };
  db.newEmails.push(msg);
  if (transport === "ses" || transport === "smtp") {
    const deliver = transport === "ses" ? deliverSes : deliverSmtp;
    setTimeout(() => {
      deliver(msg).catch((err: Error) => setEmailFailure(msg.id, looksLikeBounce(err.message) ? "bounced" : "failed", err.message).catch(() => undefined));
    }, 0);
  }
  return msg;
}
