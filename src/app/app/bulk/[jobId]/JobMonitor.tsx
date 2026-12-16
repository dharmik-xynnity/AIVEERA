"use client";

import { useTr } from "#tr";
import Link from "next/link";
import { useEffect, useState } from "react";
import { CircleCheck, Clock, Download, FileBadge, Loader2, CircleX } from "lucide-react";
import type { BulkJob } from "@/lib/types";

export function JobMonitor({ initial }: { initial: BulkJob }) {
  const tr = useTr();
  const [job, setJob] = useState(initial);
  const done = job.status === "completed" || job.status === "failed";
  useEffect(() => {
    if (done) return;
    const t = setInterval(async () => {
      const r = await fetch(`/api/bulk/${job.id}`, { cache: "no-store" });
      if (r.ok) setJob(await r.json());
    }, 800);
    return () => clearInterval(t);
  }, [done, job.id]);
  const pct = job.total ? Math.round((job.processed / job.total) * 100) : 100;
  // AV-75: a batch that needs approval is issued only once approved
  const approval = job.approval ?? null;
  const issuedYet = job.options.issue && (!approval || approval.decision === "approved");
  return (
    <div className="space-y-6">
      <div className="card card-body">
        <div className="flex items-center gap-3">
          {done ? (job.status === "completed" ? <CircleCheck className="h-8 w-8 text-emerald-500" /> : <CircleX className="h-8 w-8 text-red-500" />) : <Loader2 className="h-8 w-8 animate-spin text-brand-600" />}
          <div>
            <p className="text-lg font-semibold capitalize">{tr(job.status)}</p>
            <p className="text-sm text-slate-500">{tr("{0} of {1} processed · {2} succeeded · {3} failed", job.processed, job.total, job.succeeded, job.failed)}</p>
          </div>
        </div>
        <div className="mt-5 h-3 overflow-hidden rounded-full bg-slate-100">
          <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${pct}%` }} />
        </div>
        {done && approval && !approval.decision && (
          <div className="mt-5 flex gap-2 rounded-lg border border-brand-200 bg-brand-50 p-3 text-sm text-brand-950">
            <Clock className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{tr("Waiting for approval. Nothing is issued or emailed until someone else approves this batch.")}{" "}<Link href="/app/approvals" className="font-semibold underline">{tr("Open approvals")}</Link></span>
          </div>
        )}
        {done && approval?.decision === "approved" && (
          <p className="mt-5 text-sm text-emerald-700">{tr("Approved {0}.", new Date(approval.decidedAt ?? "").toLocaleString())}{approval.comment ? ` ${tr("Comment: {0}", approval.comment)}` : ""}</p>
        )}
        {done && approval?.decision === "rejected" && (
          <p className="mt-5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{tr("Rejected: the certificates are back in draft.")} {tr("Comment: {0}", approval.comment ?? "—")}</p>
        )}
        {done && job.succeeded > 0 && (
          <div className="mt-6 flex flex-wrap gap-2">
            <Link href={`/app/certificates?batch=${job.id}`} className="btn-primary"><FileBadge className="h-4 w-4" />{" "}{tr("View certificates")}</Link>
            {issuedYet && <a href={`/api/bulk/${job.id}?format=pdf`} className="btn-secondary"><Download className="h-4 w-4" />{" "}{tr("Bulk download (PDF)")}</a>}
            <a href={`/api/bulk/${job.id}?format=csv`} className="btn-secondary"><Download className="h-4 w-4" />{" "}{tr("ID manifest (CSV)")}</a>
          </div>
        )}
      </div>
      {job.errors.length > 0 && (
        <div className="card overflow-hidden">
          <div className="card-header"><h2 className="card-title">{tr("Errors")}</h2></div>
          <table className="table">
            <thead><tr><th>{tr("Row")}</th><th>{tr("Message")}</th></tr></thead>
            <tbody>{job.errors.map((e, i) => <tr key={i}><td>{e.row}</td><td className="text-red-700">{tr.message(e.message)}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
