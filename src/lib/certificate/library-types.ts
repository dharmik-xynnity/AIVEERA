import type { CanvasDesign } from "@/lib/types";

/** A platform library design as delivered to the Studio (client-safe). */
export interface LibraryItem {
  id: string;
  name: string;
  description: string;
  category: string;
  type: string;
  featured: boolean;
  isNew: boolean;
  locked: boolean;
  minPlanName: string;
  canvas: CanvasDesign;
}

/** Page-format groups used by the template galleries' size filter. */
export const PAGE_FORMAT_GROUPS = ["A4 Landscape", "A4 Portrait", "US Letter", "A5", "Square", "Widescreen", "Wallet card", "Other"] as const;
export type PageFormatGroup = (typeof PAGE_FORMAT_GROUPS)[number];

/** Classifies a page size (in points) into a gallery size group. */
export function pageFormat(w: number, h: number): PageFormatGroup {
  const is = (a: number, b: number) => (Math.abs(w - a) <= 2 && Math.abs(h - b) <= 2) || (Math.abs(w - b) <= 2 && Math.abs(h - a) <= 2);
  if (Math.abs(w - 842) <= 2 && Math.abs(h - 595) <= 2) return "A4 Landscape";
  if (Math.abs(w - 595) <= 2 && Math.abs(h - 842) <= 2) return "A4 Portrait";
  if (is(792, 612)) return "US Letter";
  if (is(595, 420)) return "A5";
  if (is(243, 153)) return "Wallet card";
  if (Math.abs(w - h) <= 2) return "Square";
  if (Math.abs(w / h - 16 / 9) < 0.03) return "Widescreen";
  return "Other";
}

/** Suggested gallery categories for the template library (admins may add their own). */
export const LIBRARY_CATEGORIES = [
  "Awards", "Classic", "Modern", "Corporate", "Academic", "Events", "Minimal",
  "Music", "Dance", "Sports", "Athletics", "Swimming", "Cultural",
  "Training", "Internship", "Workshops", "Membership", "Workplace", "Volunteering",
];
