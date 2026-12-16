import { useTr } from "#tr";
import Link from "next/link";
import { Logo } from "@/components/ui";

export default function NotFound() {
  const tr = useTr();
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-6 text-center">
      <Logo stacked size={160} />
      <p className="mt-10 text-sm font-semibold text-brand-600">404</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight">{tr("Page not found")}</h1>
      <p className="mt-2 text-slate-500">{tr("The page you're looking for doesn't exist or you don't have access to it.")}</p>
      <div className="mt-6 flex gap-3">
        <Link href="/" className="btn-primary">{tr("Go home")}</Link>
        <Link href="/verify" className="btn-secondary">{tr("Verify a certificate")}</Link>
      </div>
    </div>
  );
}
