"use client";

import "./globals.css";
import { ErrorFallback } from "@/components/ErrorFallback";

/** Last-resort boundary when the root layout itself fails. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 font-sans antialiased"><ErrorFallback error={error} reset={reset} /></body>
    </html>
  );
}
