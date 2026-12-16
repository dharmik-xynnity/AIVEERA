import type { LmsPlatform } from "@/lib/types";

/** LMS platforms and their LTI 1.3 endpoints (AV-79). No server-only imports: used by the settings forms too. */

export const PLATFORM_LABELS: Record<LmsPlatform, string> = { moodle: "Moodle", canvas: "Canvas", lti: "Other LTI 1.3 platform" };

/** Platforms whose API AIVEERA can read completions from (the scheduled completion check). */
export const API_PLATFORMS: LmsPlatform[] = ["moodle", "canvas"];

/** Values to prefill for a platform, from the site address the admin typed. Canvas cloud uses fixed endpoints. */
export function platformDefaults(platform: LmsPlatform, siteUrl: string) {
  const site = siteUrl.trim().replace(/\/+$/, "");
  if (platform === "moodle" && site) {
    return { issuer: site, authLoginUrl: `${site}/mod/lti/auth.php`, authTokenUrl: `${site}/mod/lti/token.php`, jwksUrl: `${site}/mod/lti/certs.php`, apiBaseUrl: site };
  }
  if (platform === "canvas") {
    return {
      issuer: "https://canvas.instructure.com",
      authLoginUrl: "https://sso.canvaslms.com/api/lti/authorize_redirect",
      authTokenUrl: "https://sso.canvaslms.com/login/oauth2/token",
      jwksUrl: "https://sso.canvaslms.com/api/lti/security/jwks",
      apiBaseUrl: site || null,
    };
  }
  return null;
}
