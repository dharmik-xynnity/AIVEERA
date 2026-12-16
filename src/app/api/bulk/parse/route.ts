import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/rbac";
import { guessMapping, parseUpload } from "@/lib/services/bulk";

export async function POST(req: NextRequest) {
  const s = await getSession();
  if (!s?.org || !hasPermission(s.user, "certificates.create")) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== req.headers.get("host")) return NextResponse.json({ error: "csrf" }, { status: 403 });
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
  if (file.size > 5_000_000) return NextResponse.json({ error: "File too large (max 5 MB)" }, { status: 400 });
  try {
    const { headers, rows } = await parseUpload(file);
    if (!headers.length) return NextResponse.json({ error: "Could not detect a header row" }, { status: 400 });
    return NextResponse.json({ headers, rows, mapping: guessMapping(headers), fileName: file.name });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
