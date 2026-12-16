import { NextResponse, type NextRequest } from "next/server";

/**
 * Request proxy (Next.js 16 name for middleware):
 *  - Content Security Policy with a fresh nonce per request: only scripts carrying the nonce (Next.js adds it to its
 *    own scripts) and the scripts they load may run, so injected inline scripts are blocked.
 *  - Redirects unauthenticated requests for protected areas to sign-in (full session/role checks happen server-side).
 *  - A request id for log correlation.
 */

const isDev = process.env.NODE_ENV !== "production";

function contentSecurityPolicy(nonce: string) {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    // inline style attributes are used throughout the UI (certificate rendering, charts); styles cannot run code
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    // Razorpay Checkout (Settings → Plan & billing): its script is loaded by ours, its form runs in its own frame
    "connect-src 'self' https://api.razorpay.com https://lumberjack.razorpay.com",
    "frame-src 'self' https://api.razorpay.com https://checkout.razorpay.com",
    // pdf.js renders uploaded PDFs in a same-origin worker
    "worker-src 'self' blob:",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const hasSession = req.cookies.has("aiveera_session") || req.cookies.has("aivira_session");
  if ((pathname.startsWith("/app") || pathname.startsWith("/admin") || pathname.startsWith("/docs")) && !hasSession) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }

  // LTI launch endpoints (AV-79) answer with their own policy: the LMS frames them, so frame-ancestors 'none' cannot apply
  if (pathname.startsWith("/lti/")) {
    const res = NextResponse.next();
    res.headers.set("x-request-id", crypto.randomUUID());
    return res;
  }

  const nonce = btoa(crypto.randomUUID());
  const csp = contentSecurityPolicy(nonce);
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nonce", nonce);
  // Next.js reads the nonce from the request's CSP header and applies it to the scripts it renders
  requestHeaders.set("content-security-policy", csp);
  requestHeaders.set("x-pathname", pathname);
  const res = NextResponse.next({ request: { headers: requestHeaders } });
  res.headers.set("content-security-policy", csp);
  res.headers.set("x-request-id", crypto.randomUUID());
  return res;
}

export const config = {
  matcher: [
    {
      // every page and API route except static files and prefetches
      source: "/((?!_next/static|_next/image|favicon.ico|brand/|fonts/|.*\\.(?:png|jpg|jpeg|svg|webp|ico|woff2?|ttf|otf|css|js|map)$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
