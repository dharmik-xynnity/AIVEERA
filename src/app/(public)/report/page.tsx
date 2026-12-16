import { getTr } from "@/lib/i18n/server";
import { Flag } from "lucide-react";
import { ReportForm } from "./ReportForm";

export async function generateMetadata() {
  return { title: (await getTr())("Report a suspicious certificate") };
}

export default async function ReportPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  const { id = "" } = await searchParams;
  return (
    <section className="mx-auto max-w-2xl px-4 py-16 sm:px-6">
      <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-red-50 text-red-600"><Flag className="h-6 w-6" /></span>
      <h1 className="mt-5 text-3xl font-semibold tracking-tight">{tr("Report a suspicious certificate")}</h1>
      <p className="mt-2 text-slate-500">{tr("Our trust & safety team investigates reports of forged, altered or fraudulently issued certificates and issuers.")}</p>
      <div className="mt-8"><ReportForm certificateId={id} /></div>
    </section>
  );
}
