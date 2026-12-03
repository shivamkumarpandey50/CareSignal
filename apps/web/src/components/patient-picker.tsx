'use client';

import { useEffect, useState } from 'react';
import { SearchIcon } from '@/components/icons';
import { Avatar, inputClass } from '@/components/ui';
import { api } from '@/lib/client-api';
import type { Paginated, PatientListItem } from '@/lib/types';

export type PickedPatient = Pick<PatientListItem, 'id' | 'name' | 'mrn'>;

/** Type a name or MRN, pick one patient from the matches. */
export function PatientPicker({ value, onChange }: { value: PickedPatient | null; onChange: (p: PickedPatient | null) => void }) {
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<PickedPatient[]>([]);

  useEffect(() => {
    const search = query.trim();
    if (search.length < 2) {
      setMatches([]);
      return;
    }
    // Debounce: wait until the user stops typing for 250 ms, so we don't call the API per key.
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const result = await api<Paginated<PatientListItem>>(
          `/patients?search=${encodeURIComponent(search)}&pageSize=8`,
          { signal: controller.signal },
        );
        setMatches(result.data);
      } catch {
        // aborted, or a network error: just show no matches
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort(); // an older, slower answer must not overwrite a newer one
    };
  }, [query]);

  if (value) {
    return (
      <div className="flex items-center gap-3 rounded-lg border border-brand-500/40 bg-brand-50/50 px-3 py-2 text-sm">
        <Avatar name={value.name} size="sm" />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-slate-900">{value.name}</span>
          <span className="font-mono text-xs text-slate-500">{value.mrn}</span>
        </span>
        <button type="button" onClick={() => onChange(null)} className="text-xs font-medium text-brand-700 hover:text-brand-800">
          Change
        </button>
      </div>
    );
  }

  return (
    <div className="relative">
      <SearchIcon className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search patient by name or MRN"
        className={`${inputClass} w-full pl-9`}
        aria-label="Patient"
      />
      {matches.length > 0 && (
        <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white py-1 shadow-xl">
          {matches.map((patient) => (
            <li key={patient.id}>
              <button
                type="button"
                onClick={() => {
                  onChange({ id: patient.id, name: patient.name, mrn: patient.mrn });
                  setQuery('');
                }}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm hover:bg-slate-50"
              >
                <Avatar name={patient.name} size="sm" />
                <span className="flex-1 truncate">{patient.name}</span>
                <span className="font-mono text-xs text-slate-500">{patient.mrn}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
