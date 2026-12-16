import { authenticator } from "otplib";
import QRCode from "qrcode";

authenticator.options = { window: 1 };

export function newMfaSecret() {
  return authenticator.generateSecret(20);
}

export async function mfaQrDataUrl(email: string, secret: string, issuer = "AIVEERA") {
  const uri = authenticator.keyuri(email, issuer, secret);
  return { uri, qr: await QRCode.toDataURL(uri, { margin: 1, width: 220 }) };
}

export function verifyMfaCode(code: string, secret: string) {
  const clean = code.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(clean)) return false;
  try {
    return authenticator.check(clean, secret);
  } catch {
    return false;
  }
}
