import type { NextConfig } from "next";

// The Content-Security-Policy header (with a per-request nonce) is set in src/proxy.ts.

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  // bank pages open in a window that reports back to Razorpay Checkout
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // lets a build run next to a dev server (NEXT_DIST_DIR=.next-build npm run build)
  distDir: process.env.NEXT_DIST_DIR || ".next",
  serverExternalPackages: ["exceljs", "nodemailer", "pg"],
  // The PDF/OG-image font loaders build @fontsource paths at runtime, so the tracer copies every font package into
  // each server function (over Vercel's 250 MB limit). The server only reads unicode.json and .woff files; the
  // .woff2/.css files are for the browser and are already bundled as static assets.
  outputFileTracingExcludes: {
    "/**": [
      "./node_modules/@fontsource/**/*.woff2",
      "./node_modules/@fontsource/**/*.{css,scss}",
      "./docs/**",
      "./assets/**",
      "./.next-build/**",
    ],
  },
  experimental: { serverActions: { bodySizeLimit: "8mb" } },
  async headers() {
    return [
      { source: "/(.*)", headers: securityHeaders },
      // LTI launch pages (AV-79) are shown inside the LMS; their own Content-Security-Policy says who may frame them
      { source: "/((?!lti/).*)", headers: [{ key: "X-Frame-Options", value: "DENY" }] },
    ];
  },
};

export default nextConfig;
