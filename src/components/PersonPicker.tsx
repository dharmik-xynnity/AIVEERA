"use client";

import { useTr } from "#tr";
import { Search, X } from "lucide-react";
import { useId, useMemo, useState } from "react";

export interface PickPerson {
  id: string;
  name: string;
  email: string | null;
}

export function initials(name: string) {
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((part) => part[0]?.toUpperCase() ?? "").join("") || "?";
}

/** Search-first people picker. The full directory stays hidden until someone types. */
export function PersonPicker({
  people,
  selectedIds,
  onToggle,
  includedIds = [],
  placeholder = "Search by name or email",
}: {
  people: PickPerson[];
  selectedIds: string[];
  onToggle: (id: string) => void;
  /** People already covered another way, such as a selected group. Shown, not removable here. */
  includedIds?: string[];
  placeholder?: string;
}) {
  const tr = useTr();
  const listId = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const byId = useMemo(() => new Map(people.map((person) => [person.id, person])), [people]);
  const q = query.trim().toLowerCase();
  const results = useMemo(() => {
    if (!q) return [];
    return people.filter((person) => `${person.name} ${person.email ?? ""}`.toLowerCase().includes(q)).slice(0, 8);
  }, [people, q]);
  const covered = new Set([...selectedIds, ...includedIds]);

  return (
    <div>
      {(selectedIds.length > 0 || includedIds.length > 0) && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {selectedIds.map((id) => {
            const person = byId.get(id);
            if (!person) return null;
            return (
              <button key={id} type="button" onClick={() => onToggle(id)} className="inline-flex items-center gap-1.5 rounded-full border border-brand-200 bg-brand-50 py-0.5 pr-1.5 pl-0.5 text-xs font-medium text-brand-950" title={tr("Remove")}>
                <span className="grid h-5 w-5 place-items-center rounded-full bg-brand-600 text-[10px] font-semibold text-white">{initials(person.name)}</span>
                {person.name}
                <X className="h-3 w-3 text-brand-700" />
              </button>
            );
          })}
          {includedIds.filter((id) => !selectedIds.includes(id)).map((id) => {
            const person = byId.get(id);
            if (!person) return null;
            return (
              <span key={id} className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 py-0.5 pr-2 pl-0.5 text-xs text-slate-700">
                <span className="grid h-5 w-5 place-items-center rounded-full bg-slate-500 text-[10px] font-semibold text-white">{initials(person.name)}</span>
                {person.name}
                <span className="text-[10px] font-semibold tracking-wide text-slate-400 uppercase">{tr("Group")}</span>
              </span>
            );
          })}
        </div>
      )}
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          className="input pl-8"
          value={query}
          placeholder={placeholder}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 160)}
          role="combobox"
          aria-controls={listId}
          aria-expanded={open}
          aria-autocomplete="list"
        />
        {open && (
          <div id={listId} role="listbox" className="mt-1 overflow-hidden rounded-lg border border-line bg-white shadow-sm">
            {!q && <p className="px-3 py-3 text-xs leading-5 text-slate-500">{tr("Type a name or email. The directory stays out of the way until you search.")}</p>}
            {q && results.length === 0 && <p className="px-3 py-3 text-xs text-slate-500">{tr("No one matches “{0}”.", query.trim())}</p>}
            {results.map((person) => {
              const inGroup = includedIds.includes(person.id) && !selectedIds.includes(person.id);
              const added = selectedIds.includes(person.id);
              return (
                <button
                  key={person.id}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => { if (!inGroup) onToggle(person.id); }}
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-slate-50"
                >
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-slate-100 text-[11px] font-semibold text-slate-600">{initials(person.name)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium text-slate-900">{person.name}</span>
                    {person.email && <span className="block truncate text-xs text-slate-500">{person.email}</span>}
                  </span>
                  {(added || inGroup || covered.has(person.id)) && (
                    <span className="text-[11px] font-semibold text-brand-700">{inGroup ? tr("In a group") : tr("Added")}</span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
