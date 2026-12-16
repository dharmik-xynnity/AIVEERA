import { getTr } from "@/lib/i18n/server";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { requireOrgSession } from "@/lib/auth/session";
import { getJob } from "@/lib/services/bulk";
import { JobMonitor } from "./JobMonitor";

export async function generateMetadata() {
  return { title: (await getTr())("Bulk job") };
}

export default async function JobPage({ params }: { params: Promise<{ jobId: string }> }) {
  const tr = await getTr();
  const { jobId } = await params;
  const { org } = await requireOrgSession("certificates.create");
  const job = await getJob(org.id, jobId);
  if (!job) notFound();
  return (
    <div>
      <PageHeader breadcrumb={[{ label: tr("Bulk issuance"), href: "/app/bulk" }, { label: job.id }]} title={tr("Bulk issuance job")} description={tr("{0} certificates · {1}{2}", job.total, job.options.issue ? (job.approval ? tr("issue after approval") : tr("issue immediately")) : tr("drafts"), job.options.sendEmail ? tr(" · email delivery") : "")} />
      <JobMonitor initial={job} />
    </div>
  );
}
