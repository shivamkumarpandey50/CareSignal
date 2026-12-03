import Link from 'next/link';
import { NoteStatusBadge } from '@/components/badges';
import { FileTextIcon, ShieldIcon } from '@/components/icons';
import { Avatar, Card, EmptyState, PageHeader, Pagination } from '@/components/ui';
import { formatDateTime, timeAgo } from '@/lib/format';
import { getCurrentUser, serverGet } from '@/lib/server-api';
import type { NoteListItem, Paginated } from '@/lib/types';
import { NoteUploadForm } from './note-upload-form';

export const metadata = { title: 'Notes · CareSignal' };

type SearchParams = Promise<{ page?: string }>;

export default async function NotesPage({ searchParams }: { searchParams: SearchParams }) {
  const page = Math.max(1, Number((await searchParams).page) || 1);
  const [user, notes] = await Promise.all([
    getCurrentUser(),
    serverGet<Paginated<NoteListItem>>(`/notes?page=${page}&pageSize=15`),
  ]);
  // Same rule as the API (ADMIN, COORDINATOR). The API still checks: this only hides the form.
  const canUpload = user.role === 'ADMIN' || user.role === 'COORDINATOR';

  return (
    <>
      <PageHeader
        title="Clinical notes"
        description="Discharge notes are read by the AI in the background. The risk score updates when a note is processed."
      />

      <div className={`grid items-start gap-6 ${canUpload ? 'xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]' : ''}`}>
        {canUpload && (
          <div className="space-y-4">
            <Card title="Add a discharge note" description="Paste text or upload a .txt / .pdf file">
              <NoteUploadForm />
            </Card>
            <div className="flex gap-3 rounded-xl bg-brand-50 p-4 text-sm text-brand-800 ring-1 ring-brand-600/10">
              <ShieldIcon className="h-5 w-5 shrink-0" />
              <p>
                Names, MRNs and phone numbers are masked before any text is sent to the AI. Use synthetic data only.
              </p>
            </div>
          </div>
        )}

        <Card title="Recent notes" description={`${notes.meta.total} notes in total`} bodyClassName="p-0">
          {notes.data.length === 0 ? (
            <div className="p-5">
              <EmptyState icon={<FileTextIcon className="h-5 w-5" />}>No notes yet.</EmptyState>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {notes.data.map((note) => (
                <li key={note.id} className="flex items-center gap-3 px-5 py-3 transition hover:bg-slate-50/80">
                  <Avatar name={note.patient.name} size="sm" />
                  <div className="min-w-0 flex-1">
                    <Link href={`/patients/${note.patient.id}`} className="block truncate text-sm font-medium text-slate-900 hover:text-brand-700">
                      {note.patient.name}
                    </Link>
                    <p className="truncate text-xs text-slate-500">
                      <span className="font-mono">{note.patient.mrn}</span>
                      {note.model && <> · {note.model}</>}
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <NoteStatusBadge status={note.status} />
                    <span className="text-xs text-slate-400" title={formatDateTime(note.createdAt)}>
                      {timeAgo(note.createdAt)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {notes.meta.totalPages > 1 && (
            <div className="border-t border-slate-100 px-5 py-3">
              <Pagination page={notes.meta.page} totalPages={notes.meta.totalPages} hrefFor={(p) => `/notes?page=${p}`} />
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
