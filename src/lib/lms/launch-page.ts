import { escapeHtml } from "@/lib/security";
import { appUrl } from "@/lib/utils";
import { localeFromHeader, DEFAULT_LOCALE } from "@/lib/i18n";
import { textDictionary } from "@/lib/i18n/dictionaries";
import { makeTr, type Tr } from "@/lib/i18n/text";
import type { LaunchResult } from "@/lib/services/lms";

/**
 * The page the LMS shows after a launch (AV-79). A plain HTML response without scripts, so it can be framed by the LMS:
 * it has no buttons that change anything, only links that open AIVEERA in a new tab.
 */

const isDev = process.env.NODE_ENV !== "production";

/** Lets any HTTPS LMS frame the launch result (Canvas schools use their own domains); nothing on it can be clicked into an action. */
const FRAME_CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "img-src 'self' data:",
  `frame-ancestors 'self' https:${isDev ? " http:" : ""}`,
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

export async function launchTr(locale: string | null, acceptLanguage: string | null): Promise<Tr> {
  const code = localeFromHeader(locale) ?? localeFromHeader(acceptLanguage) ?? DEFAULT_LOCALE;
  return makeTr(await textDictionary(code));
}

type Tone = "ok" | "wait" | "info" | "error";
const TONES: Record<Tone, { bar: string; bg: string; fg: string }> = {
  ok: { bar: "#059669", bg: "#ecfdf5", fg: "#064e3b" },
  wait: { bar: "#d97706", bg: "#fffbeb", fg: "#78350f" },
  info: { bar: "#1d4ed8", bg: "#eff6ff", fg: "#1e3a8a" },
  error: { bar: "#dc2626", bg: "#fef2f2", fg: "#7f1d1d" },
};

function page(tr: Tr, tone: Tone, title: string, paragraphs: string[], links: { href: string; label: string }[] = [], status = 200) {
  const t = TONES[tone];
  const body = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title>
<style>
body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#f8fafc;color:#0f172a}
main{max-width:560px;margin:32px auto;padding:0 16px}
.card{background:#fff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden}
.top{border-left:4px solid ${t.bar};background:${t.bg};color:${t.fg};padding:16px 20px}
h1{font-size:18px;margin:0}
.body{padding:16px 20px;font-size:14px;line-height:1.55;color:#334155}
p{margin:0 0 10px}
.links{display:flex;flex-wrap:wrap;gap:8px;margin-top:6px}
a.btn{display:inline-block;padding:8px 14px;border-radius:8px;background:#1d4ed8;color:#fff;text-decoration:none;font-weight:600;font-size:13px}
a.btn.secondary{background:#fff;color:#1e293b;border:1px solid #cbd5e1}
.foot{font-size:11.5px;color:#94a3b8;margin-top:12px;text-align:center}
</style></head>
<body><main><div class="card"><div class="top"><h1>${escapeHtml(title)}</h1></div><div class="body">
${paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join("\n")}
${links.length ? `<div class="links">${links.map((l, i) => `<a class="btn${i ? " secondary" : ""}" href="${escapeHtml(l.href)}" target="_blank" rel="noopener">${escapeHtml(l.label)}</a>`).join("")}</div>` : ""}
</div></div><p class="foot">${escapeHtml(tr("Certificates by AIVEERA"))}</p></main></body></html>`;
  return new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": FRAME_CSP, "cache-control": "no-store", "referrer-policy": "no-referrer" },
  });
}

export function errorPage(tr: Tr, message: string, status = 400) {
  return page(tr, "error", tr("The certificate tool could not open"), [tr.message(message)], [], status);
}

export function launchResultPage(tr: Tr, result: LaunchResult, base = appUrl()) {
  const settings = { href: `${base}/app/settings/integrations`, label: tr("Open AIVEERA integration settings") };
  switch (result.kind) {
    case "issued":
    case "existing": {
      const c = result.certificate;
      const lead = result.kind === "existing" ? tr("You already received your certificate for {0}.", result.course.title) : tr("Congratulations on completing {0}.", result.course.title);
      if (!c) return page(tr, "ok", tr("Your certificate"), [lead]);
      if (c.status === "pending_approval") {
        return page(tr, "wait", tr("Your certificate is being prepared"), [lead, tr("It is waiting for approval. You will receive it by email once it is approved.")]);
      }
      if (c.status === "pending_signatures") {
        return page(tr, "wait", tr("Your certificate is being prepared"), [lead, tr("It is waiting for signatures. You will receive it by email once everyone has signed.")]);
      }
      return page(tr, "ok", tr("Your certificate is ready"), [lead, tr("Certificate number: {0}", c.certificateNumber)], [
        { href: `${base}/c/${c.certificateNumber}`, label: tr("View certificate") },
        { href: `${base}/api/certificates/${c.certificateNumber}/pdf`, label: tr("Download PDF") },
      ]);
    }
    case "not_complete":
      return page(tr, "info", tr("Not completed yet"), [
        tr("The LMS does not show {0} as completed for you yet.", result.course.title),
        result.automatic ? tr("Your certificate will be issued automatically once your completion is recorded. You do not need to come back.") : tr("Open this link again once you have completed the course."),
      ]);
    case "not_eligible":
      return page(tr, "info", tr("No certificate yet"), [tr.message(result.reason)]);
    case "failed":
      return page(tr, "error", tr("Your certificate could not be issued yet"), [
        tr("The problem was logged for the course administrators, who can issue it again."),
        tr("Details: {0}", tr.message(result.reason)),
      ]);
    case "not_mapped":
      return page(tr, "info", tr("Certificates are not set up for this course yet"), [tr("Please ask your teacher or the course administrator.")]);
    case "instructor": {
      const lines = result.course
        ? [tr("This course is connected: {0}.", result.course.title)]
        : [tr("This launch did not include a course, so nothing was registered.")];
      if (result.course) {
        lines.push(result.templateName
          ? tr("Learners who complete it receive the certificate “{0}”.", result.templateName)
          : tr("It has no certificate template yet. An AIVEERA administrator chooses one under Settings → Integrations."));
        if (!result.course.active) lines.push(tr("Certificates are turned off for this course."));
        lines.push(tr("Issued so far: {0}. Failed: {1}.", result.issued, result.failed));
      }
      return page(tr, "info", tr("AIVEERA certificates"), lines, [settings]);
    }
  }
}
