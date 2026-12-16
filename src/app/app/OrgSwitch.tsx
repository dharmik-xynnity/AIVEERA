"use client";

import { useTr } from "#tr";
import { switchOrganizationAction } from "./team/actions";

export function OrgSwitch({ orgs, currentId }: { orgs: { id: string; name: string }[]; currentId: string }) {
  const tr = useTr();
  if (orgs.length < 2) return null;
  return (
    <form action={switchOrganizationAction} className="flex flex-wrap items-center gap-2">
      <span className="font-medium">{tr("Workspace")}</span>
      <select name="organizationId" defaultValue={currentId} className="rounded-md border border-current/20 bg-white/70 px-2 py-1 text-sm" onChange={(event) => event.currentTarget.form?.requestSubmit()}>
        {orgs.map((org) => <option key={org.id} value={org.id}>{org.name}</option>)}
      </select>
    </form>
  );
}
