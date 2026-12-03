'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { NoteStatusBadge } from '@/components/badges';
import { PatientPicker, type PickedPatient } from '@/components/patient-picker';
import { AlertTriangleIcon, CheckIcon, SendIcon, UploadIcon } from '@/components/icons';
import { buttonClass, inputClass } from '@/components/ui';
import { api, postJson } from '@/lib/client-api';
import { ApiError } from '@/lib/errors';
import { formatDate, humanize, VITAL_LABELS } from '@/lib/format';
import type { NoteDetail, NoteStatus, NoteSubmitResult } from '@/lib/types';

const FINAL: NoteStatus[] = ['PROCESSED', 'NEEDS_REVIEW', 'FAILED'];
const POLL_MS = 1500;
const POLL_LIMIT = 40; // about one minute

/**
 * A synthetic note in the same layout as the seed notes, so the offline mock model can read it
 * too (it looks for headings like "Diagnosis:"). A real LLM reads free text of any layout.
 */
function sampleNote(): string {
  const followUp = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  return `SYNTHETIC DISCHARGE SUMMARY - FOR DEMO ONLY

Diagnosis: Community acquired pneumonia. Background type 2 diabetes.

Vitals at discharge: SpO2 90% on room air, BP 104/68 mmHg, HR 106 bpm, RR 23/min, Temp 38.2 C.

Discharge medications:
- Amoxicillin-clavulanate 625 mg three times daily for 5 days
- Metformin 500 mg twice daily

Concerns: Still breathless on walking. Lives alone.

Follow-up: Medicine clinic on ${followUp}.`;
}

export function NoteUploadForm() {
  const router = useRouter();
  const [patient, setPatient] = useState<PickedPatient | null>(null);
  const [mode, setMode] = useState<'text' | 'file'>('text');
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState<NoteSubmitResult | null>(null);
  const [note, setNote] = useState<NoteDetail | null>(null);

  // 202 means "queued". Ask for the status every 1.5 s until the note is done.
  useEffect(() => {
    if (!submitted) return;
    let stopped = false;
    let tries = 0;

    async function poll() {
      while (!stopped && tries < POLL_LIMIT) {
        tries += 1;
        try {
          const detail = await api<NoteDetail>(`/notes/${submitted!.id}`);
          if (stopped) return;
          setNote(detail);
          if (FINAL.includes(detail.status)) {
            router.refresh(); // update the notes list next to the form
            return;
          }
        } catch {
          // a short API hiccup: keep trying
        }
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
    }

    void poll();
    return () => {
      stopped = true;
    };
  }, [submitted, router]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!patient) return setError('Pick a patient first.');
    setSubmitting(true);
    setError('');
    setNote(null);
    try {
      let result: NoteSubmitResult;
      if (mode === 'text') {
        result = await postJson<NoteSubmitResult>('/notes', { patientId: patient.id, text });
      } else {
        if (!file) throw new ApiError(400, 'Choose a .txt or .pdf file.');
        const form = new FormData();
        form.set('patientId', patient.id);
        form.set('file', file);
        result = await api<NoteSubmitResult>('/notes/upload', { method: 'POST', body: form });
      }
      setSubmitted(result);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Upload failed.');
    } finally {
      setSubmitting(false);
    }
  }

  function reset() {
    setSubmitted(null);
    setNote(null);
    setText('');
    setFile(null);
  }

  if (submitted) {
    const status = note?.status ?? submitted.status;
    const done = FINAL.includes(status);
    return (
      <div className="space-y-5 text-sm">
        <Steps status={status} />
        {submitted.duplicate && (
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-slate-600 ring-1 ring-slate-200">
            This note was already uploaded, so the earlier one is shown.
          </p>
        )}
        {!done && <p className="text-slate-500">The AI is reading the note. This usually takes a few seconds…</p>}
        {note?.status === 'PROCESSED' && note.extracted && <Extracted data={note.extracted} />}
        {(note?.status === 'NEEDS_REVIEW' || note?.status === 'FAILED') && (
          <p className="rounded-lg bg-tier-medium-bg px-3 py-2 text-tier-medium ring-1 ring-tier-medium/20">
            The AI output did not pass checks, so nothing was saved from it. A person should review this note.
          </p>
        )}
        <div className="flex gap-2 border-t border-slate-100 pt-4">
          {patient && (
            <Link href={`/patients/${patient.id}`} className={buttonClass.secondary}>
              Open patient
            </Link>
          )}
          <button onClick={reset} className={buttonClass.primary}>
            Add another note
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <div>
        <label className="mb-1.5 block text-sm font-medium text-slate-700">Patient</label>
        <PatientPicker value={patient} onChange={setPatient} />
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-sm font-medium text-slate-700">Note</span>
          <div className="flex gap-1 rounded-lg bg-slate-100 p-0.5 text-xs" role="group" aria-label="Note input">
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
                {m === 'text' ? 'Paste text' : 'Upload file'}
              </button>
            ))}
          </div>
        </div>

        {mode === 'text' ? (
          <>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={9}
              className={`${inputClass} scroll-thin w-full resize-y font-mono text-xs leading-relaxed`}
              placeholder="Paste the discharge note (synthetic data only)"
              aria-label="Note text"
            />
            <button
              type="button"
              onClick={() => setText(sampleNote())}
              className="mt-1 text-xs font-medium text-brand-700 hover:text-brand-800"
            >
              Use a sample note
            </button>
          </>
        ) : (
          <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-slate-200 bg-slate-50/60 px-4 py-8 text-center transition hover:border-brand-500/60 hover:bg-brand-50/40">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-brand-700 shadow-sm ring-1 ring-slate-200">
              <UploadIcon className="h-5 w-5" />
            </span>
            <span className="text-sm font-medium text-slate-700">{file ? file.name : 'Choose a .txt or .pdf file'}</span>
            <span className="text-xs text-slate-500">{file ? `${Math.ceil(file.size / 1024)} KB` : 'Max 2 MB'}</span>
            <input
              type="file"
              accept=".txt,.pdf,text/plain,application/pdf"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="sr-only"
              aria-label="Note file"
            />
          </label>
        )}
      </div>

      {error && (
        <p role="alert" className="rounded-lg bg-tier-high-bg px-3 py-2 text-sm text-tier-high ring-1 ring-tier-high/20">
          {error}
        </p>
      )}

      <button className={`${buttonClass.primary} w-full`} disabled={submitting}>
        <SendIcon /> {submitting ? 'Uploading…' : 'Submit note'}
      </button>
    </form>
  );
}

/** Queued -> Reading -> Done, so the user can see where the note is. */
function Steps({ status }: { status: NoteStatus }) {
  const stage = status === 'PENDING' ? 0 : status === 'PROCESSING' ? 1 : 2;
  const failed = status === 'NEEDS_REVIEW' || status === 'FAILED';
  const labels = ['Queued', 'AI reading', failed ? 'Needs review' : 'Processed'];
  return (
    <ol className="flex items-center gap-2">
      {labels.map((label, index) => {
        const reached = index <= stage;
        const current = index === stage && stage < 2;
        const color =
          index === 2 && reached && failed
            ? 'bg-amber-500 text-white'
            : reached
              ? 'bg-brand-600 text-white'
              : 'bg-slate-100 text-slate-400';
        return (
          <li key={label} className="flex flex-1 items-center gap-2">
            <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${color} ${current ? 'animate-pulse' : ''}`}>
              {reached && !current ? <CheckIcon className="h-3.5 w-3.5" /> : index + 1}
            </span>
            <span className={`text-xs font-medium ${reached ? 'text-slate-900' : 'text-slate-400'}`}>{label}</span>
            {index < labels.length - 1 && <span className={`h-px flex-1 ${index < stage ? 'bg-brand-600' : 'bg-slate-200'}`} />}
          </li>
        );
      })}
    </ol>
  );
}

function Extracted({ data }: { data: NonNullable<NoteDetail['extracted']> }) {
  return (
    <div className="space-y-4 rounded-lg border border-slate-100 bg-slate-50/60 p-4">
      <Section label="Diagnoses">
        <Chips items={data.diagnoses} />
      </Section>
      <Section label="Medications">
        {data.medications.length === 0 ? (
          '—'
        ) : (
          <ul className="space-y-1">
            {data.medications.map((m, i) => (
              <li key={i}>
                <span className="font-medium text-slate-900">{m.name}</span>{' '}
                <span className="text-slate-500">{[m.dose, m.frequency].filter(Boolean).join(' · ')}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section label="Vitals">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {data.vitals.map((v, i) => (
            <div key={i} className="rounded-md bg-white px-2.5 py-1.5 ring-1 ring-slate-200/80">
              <p className="text-[11px] text-slate-500">{VITAL_LABELS[v.type] ?? humanize(v.type)}</p>
              <p className="font-semibold text-slate-900">
                {v.value} <span className="text-xs font-normal text-slate-500">{v.unit}</span>
              </p>
            </div>
          ))}
          {data.vitals.length === 0 && '—'}
        </div>
      </Section>
      <Section label="Follow-up">{data.followUpDate ? formatDate(data.followUpDate) : '—'}</Section>
      <Section label="Red flags">
        {data.redFlags.length === 0 ? (
          'None'
        ) : (
          <ul className="space-y-1">
            {data.redFlags.map((flag, i) => (
              <li key={i} className="flex items-start gap-1.5 text-tier-high">
                <AlertTriangleIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {flag}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{label}</p>
      <div className="text-sm text-slate-700">{children}</div>
    </div>
  );
}

function Chips({ items }: { items: string[] }) {
  if (items.length === 0) return <>—</>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((item, i) => (
        <span key={i} className="rounded-md bg-white px-2 py-0.5 text-xs text-slate-700 ring-1 ring-slate-200">
          {item}
        </span>
      ))}
    </div>
  );
}
