'use client';

import Link from 'next/link';
import { useState } from 'react';
import { AlertTriangleIcon, CheckIcon, DatabaseIcon, UploadIcon } from '@/components/icons';
import { buttonClass, inputClass } from '@/components/ui';
import { api } from '@/lib/client-api';
import { ApiError } from '@/lib/errors';
import type { FhirImportReport } from '@/lib/types';

const MAX_BYTES = 5 * 1024 * 1024; // the API's limit for this route

export function ImportForm() {
  const [mode, setMode] = useState<'text' | 'file'>('text');
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [report, setReport] = useState<FhirImportReport | null>(null);

  async function loadSample() {
    setError('');
    try {
      const bundle = await api<unknown>('/fhir/sample-bundle');
      setMode('text');
      setText(JSON.stringify(bundle, null, 2));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load the sample bundle.');
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    const body = mode === 'text' ? text : await file?.text();
    if (!body?.trim()) return setError(mode === 'text' ? 'Paste a FHIR Bundle first.' : 'Choose a .json file.');
    if (new Blob([body]).size > MAX_BYTES) return setError('The bundle is larger than 5 MB. Split it into smaller bundles.');
    // Checked here for a quick, clear message. The API checks it again (and much more).
    try {
      JSON.parse(body);
    } catch {
      return setError('This is not valid JSON.');
    }

    setBusy(true);
    try {
      // Sent exactly as written, with FHIR's own media type.
      setReport(
        await api<FhirImportReport>('/fhir/import', {
          method: 'POST',
          body,
          headers: { 'Content-Type': 'application/fhir+json' },
        }),
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Import failed.');
    } finally {
      setBusy(false);
    }
  }

  if (report) return <Report report={report} onDone={() => setReport(null)} />;

  return (
    <form onSubmit={submit} className="space-y-5">
      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-sm font-medium text-slate-700">FHIR Bundle</span>
          <div className="flex gap-1 rounded-lg bg-slate-100 p-0.5 text-xs" role="group" aria-label="Bundle input">
            {(['text', 'file'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                aria-pressed={mode === m}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  mode === m ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {m === 'text' ? 'Paste JSON' : 'Upload file'}
              </button>
            ))}
          </div>
        </div>

        {mode === 'text' ? (
          <>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={16}
              spellCheck={false}
              className={`${inputClass} scroll-thin w-full resize-y font-mono text-xs leading-relaxed`}
              placeholder='{ "resourceType": "Bundle", "type": "transaction", "entry": [ ... ] }'
              aria-label="Bundle JSON"
            />
            <button type="button" onClick={loadSample} className="mt-1 text-xs font-medium text-brand-700 hover:text-brand-800">
              Use the sample bundle (2 synthetic patients)
            </button>
          </>
        ) : (
          <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-slate-200 bg-slate-50/60 px-4 py-10 text-center transition hover:border-brand-500/60 hover:bg-brand-50/40">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-brand-700 shadow-sm ring-1 ring-slate-200">
              <UploadIcon className="h-5 w-5" />
            </span>
            <span className="text-sm font-medium text-slate-700">{file ? file.name : 'Choose a .json file'}</span>
            <span className="text-xs text-slate-500">{file ? `${Math.ceil(file.size / 1024)} KB` : 'Max 5 MB'}</span>
            <input
              type="file"
              accept=".json,application/json,application/fhir+json"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="sr-only"
              aria-label="Bundle file"
            />
          </label>
        )}
      </div>

      {error && (
        <p role="alert" className="rounded-lg bg-tier-high-bg px-3 py-2 text-sm text-tier-high ring-1 ring-tier-high/20">
          {error}
        </p>
      )}

      <button className={`${buttonClass.primary} w-full`} disabled={busy}>
        <DatabaseIcon /> {busy ? 'Importing…' : 'Import bundle'}
      </button>
    </form>
  );
}

function Report({ report, onDone }: { report: FhirImportReport; onDone: () => void }) {
  const nothingNew =
    report.patients.created === 0 &&
    report.encounters.created === 0 &&
    report.vitals.created === 0 &&
    report.conditionsAdded === 0;

  return (
    <div className="space-y-5 text-sm">
      <p className="flex items-center gap-2 font-medium text-slate-900">
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-600 text-white">
          <CheckIcon className="h-3.5 w-3.5" />
        </span>
        {nothingNew ? 'Import finished: everything in this bundle was already here.' : 'Import finished.'}
      </p>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Tile label="Patients" value={report.patients.created} hint={`new · ${report.patients.updated} updated`} />
        <Tile label="Encounters" value={report.encounters.created} hint={`new · ${report.encounters.alreadyImported} already here`} />
        <Tile label="Vitals" value={report.vitals.created} hint={`new · ${report.vitals.alreadyImported} already here`} />
        <Tile label="Risk scores" value={report.riskAssessmentsQueued} hint="being recalculated" />
      </div>

      {report.importedPatients.length > 0 && (
        <div>
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Patients in this bundle</p>
          <ul className="divide-y divide-slate-100 rounded-lg ring-1 ring-slate-200">
            {report.importedPatients.map((p) => (
              <li key={p.id} className="flex items-center gap-3 px-3 py-2">
                <span className="font-mono text-xs text-slate-700">{p.mrn}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    p.created ? 'bg-brand-50 text-brand-700' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {p.created ? 'new' : 'updated'}
                </span>
                <span className="flex-1 truncate text-xs text-slate-500">
                  +{p.encountersCreated} encounters · +{p.vitalsCreated} vitals · +{p.conditionsAdded} conditions
                </span>
                <Link href={`/patients/${p.id}`} className="text-xs font-medium text-brand-700 hover:text-brand-800">
                  Open
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {report.skipped.length > 0 && (
        <div>
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Skipped ({report.skipped.length})
          </p>
          <ul className="scroll-thin max-h-64 space-y-1.5 overflow-y-auto">
            {report.skipped.map((s, i) => (
              <li key={i} className="flex items-start gap-2 rounded-md bg-tier-medium-bg/60 px-2.5 py-1.5 text-xs">
                <AlertTriangleIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-tier-medium" />
                <span>
                  <span className="font-mono font-medium text-slate-800">
                    {s.resourceType}
                    {s.id && `/${s.id}`}
                  </span>
                  <span className="text-slate-600"> · {s.reason}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex gap-2 border-t border-slate-100 pt-4">
        <Link href="/patients" className={buttonClass.secondary}>
          Go to patients
        </Link>
        <button onClick={onDone} className={buttonClass.primary}>
          Import another bundle
        </button>
      </div>
    </div>
  );
}

function Tile({ label, value, hint }: { label: string; value: number; hint: string }) {
  return (
    <div className="rounded-lg bg-slate-50/80 px-3 py-2 ring-1 ring-slate-200/80">
      <p className="text-[11px] text-slate-500">{label}</p>
      <p className="text-xl font-semibold text-slate-900">{value}</p>
      <p className="text-[11px] text-slate-500">{hint}</p>
    </div>
  );
}
