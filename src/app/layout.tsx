import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { getLocale } from "@/lib/i18n/server";
import { I18nProvider } from "@/lib/i18n/client";
import { DialogHost } from "@/components/ui/dialogs";
import { Inter } from "next/font/google";
import "@fontsource/playfair-display/400.css";
import "@fontsource/playfair-display/700.css";
import "@fontsource/playfair-display/400-italic.css";
import "@fontsource/lora/400.css";
import "@fontsource/lora/700.css";
import "@fontsource/lora/400-italic.css";
import "@fontsource/cinzel/400.css";
import "@fontsource/cinzel/700.css";
import "@fontsource/montserrat/400.css";
import "@fontsource/montserrat/700.css";
import "@fontsource/montserrat/400-italic.css";
import "@fontsource/poppins/400.css";
import "@fontsource/poppins/700.css";
import "@fontsource/poppins/400-italic.css";
import "@fontsource/great-vibes/400.css";
import "@fontsource/dancing-script/400.css";
import "@fontsource/dancing-script/700.css";
import "@fontsource/cormorant-garamond/400.css";
import "@fontsource/cormorant-garamond/700.css";
import "@fontsource/cormorant-garamond/400-italic.css";
import "@fontsource/eb-garamond/400.css";
import "@fontsource/eb-garamond/700.css";
import "@fontsource/eb-garamond/400-italic.css";
import "@fontsource/merriweather/400.css";
import "@fontsource/merriweather/700.css";
import "@fontsource/merriweather/400-italic.css";
import "@fontsource/libre-baskerville/400.css";
import "@fontsource/libre-baskerville/700.css";
import "@fontsource/libre-baskerville/400-italic.css";
import "@fontsource/raleway/400.css";
import "@fontsource/raleway/700.css";
import "@fontsource/raleway/400-italic.css";
import "@fontsource/oswald/400.css";
import "@fontsource/oswald/700.css";
import "@fontsource/pinyon-script/400.css";
import "@fontsource/alex-brush/400.css";
import "@fontsource/parisienne/400.css";
// Gujarati certificate fonts
import "@fontsource/hind-vadodara/400.css";
import "@fontsource/hind-vadodara/700.css";
import "@fontsource/mukta-vaani/400.css";
import "@fontsource/mukta-vaani/700.css";
import "@fontsource/noto-serif-gujarati/400.css";
import "@fontsource/noto-serif-gujarati/700.css";
import "@fontsource/rasa/400.css";
import "@fontsource/rasa/700.css";
import "@fontsource/rasa/400-italic.css";
import "@fontsource/baloo-bhai-2/400.css";
import "@fontsource/baloo-bhai-2/700.css";
import "@fontsource/shrikhand/400.css";
// fallbacks for non-Latin scripts (unicode-range: downloaded only when used)
import "@fontsource/noto-sans/400.css";
import "@fontsource/noto-sans-devanagari/400.css";
import "@fontsource/noto-sans-bengali/400.css";
import "@fontsource/noto-sans-tamil/400.css";
import "@fontsource/noto-sans-telugu/400.css";
import "@fontsource/noto-sans-gujarati/400.css";
import "@fontsource/noto-sans-arabic/400.css";
import "@fontsource/noto-sans-hebrew/400.css";
import "@fontsource/noto-sans-thai/400.css";
import "@fontsource/noto-sans-sc/400.css";
import { textDictionary } from "@/lib/i18n/dictionaries";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

export const metadata: Metadata = {
  title: { default: "AIVEERA — Certificate Issuance & Verification", template: "%s · AIVEERA" },
  description:
    "AIVEERA lets organizations issue tamper-evident digital certificates and lets anyone verify them instantly by QR code, ID or link.",
  applicationName: "AIVEERA",
  metadataBase: new URL(process.env.APP_URL ?? "http://localhost:3000"),
  openGraph: { title: "AIVEERA — Certificate Verification System", description: "Verify. Trust. Certify. Issue tamper-evident certificates and verify them instantly.", images: ["/brand/aivira-logo-stacked.png?v=aiveera2"], siteName: "AIVEERA" },
};

export const viewport: Viewport = { themeColor: "#081534", width: "device-width", initialScale: 1 };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // reading request headers renders every page per request, which lets Next.js apply the CSP nonce to its scripts
  await headers();
  const locale = await getLocale();
  return (
    <html lang={locale} className={inter.variable}>
      <body className="min-h-screen font-sans antialiased"><I18nProvider locale={locale} texts={await textDictionary(locale)}>{children}<DialogHost /></I18nProvider></body>
    </html>
  );
}
