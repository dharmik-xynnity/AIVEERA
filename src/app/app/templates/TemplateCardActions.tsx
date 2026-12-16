"use client";

import { useTr } from "#tr";
import Link from "next/link";
import { useTransition } from "react";
import { Archive, ArchiveRestore, Copy, FilePlus2 } from "lucide-react";
import { duplicateTemplateAction, setTemplateStatusAction } from "./actions";

export function TemplateCardActions({ id, archived }: { id: string; archived: boolean }) {
  const tr = useTr();
  const [pending, start] = useTransition();
  return (
    <div className="flex shrink-0 gap-1">
      {!archived && (
        <Link href={`/app/certificates/new?template=${id}`} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-brand-700" title={tr("Issue from template")}>
          <FilePlus2 className="h-4 w-4" />
        </Link>
      )}
      <button disabled={pending} onClick={() => start(() => duplicateTemplateAction(id))} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100" title={tr("Duplicate")}>
        <Copy className="h-4 w-4" />
      </button>
      <button disabled={pending} onClick={() => start(() => setTemplateStatusAction(id, archived ? "active" : "archived"))} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100" title={archived ? tr("Restore") : tr("Archive")}>
        {archived ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
      </button>
    </div>
  );
}
