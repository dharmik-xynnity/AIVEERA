"use client";

import { useTr } from "#tr";
import Link from "next/link";
import { confirmDialog } from "@/components/ui/dialogs";
import { useActionState, useEffect, useState } from "react";
import { FileUp, FolderPlus, Pencil, Send, Trash2, Users } from "lucide-react";
import { initials } from "@/components/PersonPicker";
import { PersonPicker } from "@/components/PersonPicker";
import { FormMessage, Modal, SubmitButton, type ActionState } from "@/components/ui/client";
import { deleteRecipientGroupAction, importRecipientGroupAction, saveRecipientGroupAction } from "./actions";

export interface GroupRow {
  id: string;
  name: string;
  description: string;
  recipientIds: string[];
  childGroupIds: string[];
}

export interface GroupPerson {
  id: string;
  name: string;
  email: string | null;
}

export function GroupsPanel({ groups, people }: { groups: GroupRow[]; people: GroupPerson[] }) {
  const tr = useTr();
  const [editing, setEditing] = useState<GroupRow | null | undefined>(undefined);
  const [importing, setImporting] = useState(false);
  return (
    <div className="card overflow-hidden">
      <div className="toolbar">
        <span className="text-xs text-slate-500 tabular-nums">{tr("{0} groups", groups.length.toLocaleString("en-US"))}</span>
        <button className="btn-secondary ml-auto" onClick={() => setImporting(true)}>
          <FileUp className="h-4 w-4" />{" "}{tr("Import CSV")}
        </button>
        <button className="btn-primary" onClick={() => setEditing(null)}>
          <FolderPlus className="h-4 w-4" />{" "}{tr("New group")}
        </button>
      </div>
      {groups.length === 0 ? (
        <div className="px-6 py-16 text-center">
          <Users className="mx-auto h-8 w-8 text-slate-300" />
          <p className="mt-3 font-medium text-slate-800">{tr("No groups yet")}</p>
          <p className="mt-1 text-sm text-slate-500">{tr("Group recipients so you can issue the same certificate to all of them at once.")}</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>{tr("Group")}</th><th>{tr("Members")}</th><th></th></tr></thead>
            <tbody>
              {groups.map((group) => {
                const members = group.recipientIds.map((id) => people.find((person) => person.id === id)).filter((person) => person != null);
                return (
                <tr key={group.id}>
                  <td>
                    <p className="font-medium text-slate-900">{group.name}</p>
                    <p className="text-xs text-slate-500">{group.description || tr("No description")}{group.childGroupIds.length ? tr(" · includes {0} {1}", group.childGroupIds.length, group.childGroupIds.length === 1 ? tr("group") : tr("groups")) : ""}</p>
                  </td>
                  <td>
                    <div className="flex items-center gap-2">
                      <div className="flex -space-x-1.5">
                        {members.slice(0, 4).map((person) => (
                          <span key={person.id} title={person.name} className="grid h-6 w-6 place-items-center rounded-full border-2 border-white bg-slate-200 text-[10px] font-semibold text-slate-600">{initials(person.name)}</span>
                        ))}
                      </div>
                      <span className="text-xs text-slate-500 tabular-nums">{group.recipientIds.length} {group.recipientIds.length === 1 ? tr("person") : tr("people")}</span>
                    </div>
                  </td>
                  <td>
                    <div className="flex justify-end gap-1">
                      <Link href={`/app/certificates/new?groups=${group.id}`} className="btn-secondary btn-sm"><Send className="h-3.5 w-3.5" />{" "}{tr("Issue")}</Link>
                      <button className="btn-ghost btn-sm" onClick={() => setEditing(group)}><Pencil className="h-3.5 w-3.5" />{" "}{tr("Edit")}</button>
                      <form action={deleteRecipientGroupAction}>
                        <input type="hidden" name="id" value={group.id} />
                        <button type="button" className="btn-ghost btn-sm text-red-600" aria-label={tr("Delete {0}", group.name)}
                          onClick={async (e) => {
                            const form = e.currentTarget.form;
                            if (await confirmDialog({ title: tr("Delete the group “{0}”?", group.name), message: tr("People stay in your directory."), confirmLabel: tr("Delete group"), danger: true })) form?.requestSubmit();
                          }}><Trash2 className="h-3.5 w-3.5" /></button>
                      </form>
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {editing !== undefined && (
        <GroupDialog group={editing} groups={groups} people={people} onClose={() => setEditing(undefined)} />
      )}
      {importing && <ImportDialog onClose={() => setImporting(false)} />}
    </div>
  );
}

function GroupDialog({ group, groups, people, onClose }: { group: GroupRow | null; groups: GroupRow[]; people: GroupPerson[]; onClose: () => void }) {
  const tr = useTr();
  const [state, action] = useActionState<ActionState, FormData>(saveRecipientGroupAction, null);
  const [selected, setSelected] = useState<string[]>(group?.recipientIds ?? []);
  const [children, setChildren] = useState<string[]>(group?.childGroupIds ?? []);
  const others = groups.filter((item) => item.id !== group?.id);
  useEffect(() => {
    if (state?.ok) {
      const t = setTimeout(onClose, 600);
      return () => clearTimeout(t);
    }
  }, [state, onClose]);
  const toggle = (id: string) => setSelected((current) => current.includes(id) ? current.filter((x) => x !== id) : [...current, id]);

  return (
    <Modal open onClose={onClose} title={group ? tr("Edit group") : tr("New group")} description={tr("Name the cohort, then search for the people who belong in it.")} wide>
      <form action={action} className="space-y-4">
        {group && <input type="hidden" name="id" value={group.id} />}
        {selected.map((id) => <input key={id} type="hidden" name="memberId" value={id} />)}
        {children.map((id) => <input key={id} type="hidden" name="childGroupId" value={id} />)}
        <div>
          <label className="label">{tr("Group name *")}</label>
          <input name="name" className="input" defaultValue={group?.name} required placeholder={tr("e.g. Web Development — March cohort")} />
        </div>
        <div>
          <label className="label">{tr("Description")}</label>
          <input name="description" className="input" defaultValue={group?.description} placeholder={tr("Who this group is for")} />
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between gap-3">
            <label className="label mb-0">{tr("Members")}</label>
            <span className="text-xs font-medium text-slate-500 tabular-nums">{tr("{0} selected", selected.length)}</span>
          </div>
          <PersonPicker people={people} selectedIds={selected} onToggle={toggle} placeholder={tr("Search the directory to add members")} />
        </div>
        {others.length > 0 && (
          <div>
            <label className="label">{tr("Include other groups")}</label>
            <div className="grid gap-2 sm:grid-cols-2">
              {others.map((item) => (
                <label key={item.id} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm">
                  <input type="checkbox" checked={children.includes(item.id)} onChange={() => setChildren((current) => current.includes(item.id) ? current.filter((id) => id !== item.id) : [...current, item.id])} />
                  <span>{item.name}</span>
                  <span className="ml-auto text-xs text-slate-500 tabular-nums">{item.recipientIds.length}</span>
                </label>
              ))}
            </div>
          </div>
        )}
        <FormMessage state={state} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>{tr("Cancel")}</button>
          <SubmitButton>{group ? tr("Save group") : tr("Create group")}</SubmitButton>
        </div>
      </form>
    </Modal>
  );
}

function ImportDialog({ onClose }: { onClose: () => void }) {
  const tr = useTr();
  const [state, action] = useActionState<ActionState, FormData>(importRecipientGroupAction, null);
  useEffect(() => {
    if (state?.ok) {
      const t = setTimeout(onClose, 700);
      return () => clearTimeout(t);
    }
  }, [state, onClose]);
  return (
    <Modal open onClose={onClose} title={tr("Import a cohort")} description={tr("Paste a CSV with columns name, email, department, program. Matching emails stay as the same person.")} wide>
      <form action={action} className="space-y-4">
        <div>
          <label className="label">{tr("Group name *")}</label>
          <input name="name" className="input" required placeholder={tr("March cohort")} />
        </div>
        <div>
          <label className="label">{tr("CSV")}</label>
          <textarea name="csv" rows={8} className="input font-mono text-xs" placeholder={tr("name,email,department,program\nAva Patel,ava@example.com,Design,Web")} />
        </div>
        <FormMessage state={state} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>{tr("Cancel")}</button>
          <SubmitButton>{tr("Import")}</SubmitButton>
        </div>
      </form>
    </Modal>
  );
}
