import { certificatePreviewImage, PREVIEW_SIZE } from "@/lib/certificate/share-preview";

/** Link-preview image for a shared certificate (see share-preview.tsx). */
export const alt = "Certificate on AIVEERA: recipient, achievement, issuer and current status";
export const size = PREVIEW_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  return certificatePreviewImage((await params).id);
}
