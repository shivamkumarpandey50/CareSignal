import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { NoteStatusBadge, TierBadge } from '@/components/badges';
import {
  ActivityIcon,
  ArrowLeftIcon,
  BellIcon,
  CalendarIcon,
  FileTextIcon,
  HeartPulseIcon,
  UsersIcon,
} from '@/components/icons';
import { Avatar, Card, EmptyState } from '@/components/ui';
import { ApiError } from '@/lib/errors';
import { conditionLabel, formatDate, formatDateTime, humanize, timeAgo, VITAL_LABELS } from '@/lib/format';
import { getCurrentUser, serverGet } from '@/lib/server-api';
import type { PatientDetail, RiskTier, Timeline } from '@/lib/types';
import { RecalculateButton } from './recalculate-button';

export const metadata = { title: 'Patient · CareSignal' };

type Params = Promise<{ id: string }>;

/** One row of the timeline. Different record types become the same simple shape. */
interface TimelineEvent {
  key: string;
  at: string;
  title: string;
  icon: ReactNode;
  tone: string;
  detail?: ReactNode;
}

const TIMELINE_LIMIT = 30;
/** The gauge is full at this score. Scores can go higher; the ring just stays full. */
const GAUGE_MAX = 20;

const TIER_RING: Record<RiskTier, string> = { HIGH: '#b91c1c', MEDIUM: '#d97706', LOW: '#059669' };

export default async function PatientPage({ params }: { params: Params }) {
  const { id } = await params;

  let patient: PatientDetail;
  let timeline: Timeline;
  let user;
  try {
    [patient, timeline, user] = await Promise.all([
      serverGet<PatientDetail>(`/patients/${id}`),
      serverGet<Timeline>(`/patients/${id}/timeline`),
      getCurrentUser(),
    ]);
  } catch (error) {
    // 404 = no such patient, 400 = the id in the URL is not a UUID. Both: show "not found".
    if (error instanceof ApiError && (error.status === 404 || error.status === 400)) notFound();
    throw error;
  }

  const canRecalculate = user.role === 'ADMIN' || user.role === 'DOCTOR';
  const events = buildTimeline(timeline).slice(0, TIMELINE_LIMIT);
  const followUpOverdue = patient.nextFollowUp && new Date(patient.nextFollowUp.dueDate) < new Date();
  const maxWeight = Math.max(1, ...(patient.latestRisk?.factors.map((f) => f.weight) ?? []));

  return (
    <>
      <Link href="/patients" className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-900">
        <ArrowLeftIcon /> All patients
      </Link>

      {/* Header */}
      <Card className="mt-4" bodyClassName="p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-4">
            <Avatar name={patient.name} size="lg" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl font-semibold tracking-tight">{patient.name}</h1>
                <TierBadge tier={patient.currentRiskTier} score={patient.currentRiskScore} />
              </div>
              <p className="mt-1 text-sm text-slate-500">
                <span className="font-mono">{patient.mrn}</span> · {patient.age} years ·{' '}
                {patient.sex.charAt(0) + patient.sex.slice(1).toLowerCase()}
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {patient.conditions.length === 0 ? (
                  <span className="text-xs text-slate-400">No listed conditions</span>
                ) : (
                  patient.conditions.map((c) => (
                    <span key={c} className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                      {conditionLabel(c)}
                    </span>
                  ))
                )}
              </div>
            </div>
          </div>
          {canRecalculate && <RecalculateButton patientId={patient.id} />}
        </div>

        <dl className="mt-6 grid gap-4 border-t border-slate-100 pt-5 sm:grid-cols-3">
          <Fact icon={<BellIcon />} label="Open alerts" value={patient.openAlertCount} />
          <Fact
            icon={<CalendarIcon />}
            label="Next follow-up"
            value={
              patient.nextFollowUp ? (
                <span className={followUpOverdue ? 'text-tier-high' : ''}>
                  {formatDate(patient.nextFollowUp.dueDate)}
                  {followUpOverdue && (
                    <span className="ml-2 rounded-full bg-tier-high-bg px-2 py-0.5 text-xs font-medium">Overdue</span>
                  )}
                </span>
              ) : (
                'None booked'
              )
            }
          />
          <Fact icon={<FileTextIcon />} label="Clinical notes" value={patient.noteCount} />
        </dl>
      </Card>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        {/* Score gauge */}
        <Card title="Risk score" description="Rule-based, explainable score">
          {!patient.latestRisk ? (
            <EmptyState>Not scored yet.</EmptyState>
          ) : (
            <div className="flex flex-col items-center py-2">
              <ScoreRing score={patient.latestRisk.score} tier={patient.latestRisk.tier} />
              <p className="mt-4 text-center text-xs text-slate-500">
                0–3 low · 4–6 medium · 7+ high
                <br />
                Rules {patient.latestRisk.engineVersion} · {timeAgo(patient.latestRisk.createdAt)}
              </p>
            </div>
          )}
        </Card>

        {/* Why */}
        <Card className="lg:col-span-2" title="Why this score" description="Each factor adds points to the total">
          {!patient.latestRisk || patient.latestRisk.factors.length === 0 ? (
            <EmptyState>{patient.latestRisk ? 'No risk factors found.' : 'Not scored yet.'}</EmptyState>
          ) : (
            <ul className="space-y-3">
              {patient.latestRisk.factors.map((factor) => (
                <li key={factor.code}>
                  <div className="flex items-baseline justify-between gap-4 text-sm">
                    <span className="text-slate-700">{factor.detail}</span>
                    <span className="shrink-0 font-semibold tabular-nums text-slate-900">+{factor.weight}</span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full ${
                        factor.weight >= 3 ? 'bg-tier-high' : factor.weight === 2 ? 'bg-amber-500' : 'bg-brand-500'
                      }`}
                      style={{ width: `${(factor.weight / maxWeight) * 100}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card className="mt-6" title="Latest vitals" description="Most recent reading of each type">
        {patient.latestVitals.length === 0 ? (
          <EmptyState icon={<HeartPulseIcon className="h-5 w-5" />}>No vitals recorded.</EmptyState>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {patient.latestVitals.map((vital) => (
              <div key={vital.id} className="rounded-lg border border-slate-100 bg-slate-50/60 p-4">
                <p className="text-xs font-medium text-slate-500">{VITAL_LABELS[vital.type] ?? humanize(vital.type)}</p>
                <p className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
                  {vital.value}
                  <span className="ml-1 text-sm font-normal text-slate-500">{vital.unit}</span>
                </p>
                <p className="mt-1 text-xs text-slate-400" title={formatDateTime(vital.recordedAt)}>
                  {formatDate(vital.recordedAt)}
                </p>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card className="mt-6" title="Timeline" description={`Latest ${TIMELINE_LIMIT} events, newest first`}>
        {events.length === 0 ? (
          <EmptyState>Nothing recorded yet.</EmptyState>
        ) : (
          <ol className="space-y-0">
            {events.map((event, index) => (
              <li key={event.key} className="relative flex gap-4 pb-6 last:pb-0">
                {index < events.length - 1 && <span className="absolute top-9 bottom-0 left-[17px] w-px bg-slate-200" />}
                <span className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full ring-4 ring-white ${event.tone}`}>
                  {event.icon}
                </span>
                <div className="min-w-0 flex-1 pt-1">
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                    <p className="text-sm font-medium text-slate-900">{event.title}</p>
                    <p className="text-xs text-slate-400">{formatDateTime(event.at)}</p>
                  </div>
                  {event.detail && <div className="mt-1 text-sm text-slate-500">{event.detail}</div>}
                </div>
              </li>
            ))}
          </ol>
        )}
      </Card>
    </>
  );
}

function Fact({ icon, label, value }: { icon: ReactNode; label: string; value: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-500">{icon}</span>
      <div>
        <dt className="text-xs text-slate-500">{label}</dt>
        <dd className="text-sm font-semibold text-slate-900">{value}</dd>
      </div>
    </div>
  );
}

/** A ring that fills with the score. Plain SVG: a background circle plus a coloured arc. */
function ScoreRing({ score, tier }: { score: number; tier: RiskTier }) {
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const filled = Math.min(score / GAUGE_MAX, 1) * circumference;
  return (
    <div className="relative h-36 w-36">
      <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
        <circle cx="60" cy="60" r={radius} fill="none" stroke="#f1f5f9" strokeWidth="10" />
        <circle
          cx="60"
          cy="60"
          r={radius}
          fill="none"
          stroke={TIER_RING[tier]}
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={`${filled} ${circumference}`}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-4xl font-semibold tracking-tight text-slate-900">{score}</span>
        <TierBadge tier={tier} />
      </div>
    </div>
  );
}

/** Merge four lists into one, newest first. Vitals are left out: they are in their own card. */
function buildTimeline(timeline: Timeline): TimelineEvent[] {
  const events: TimelineEvent[] = [
    ...timeline.encounters.map((e) => ({
      key: `enc-${e.id}`,
      at: e.admittedAt,
      title: `${humanize(e.type)} visit`,
      icon: <UsersIcon />,
      tone: 'bg-sky-50 text-sky-600',
      detail: e.dischargedAt ? `Discharged ${formatDate(e.dischargedAt)}` : 'Not discharged yet',
    })),
    ...timeline.notes.map((n) => ({
      key: `note-${n.id}`,
      at: n.createdAt,
      title: 'Clinical note added',
      icon: <FileTextIcon />,
      tone: 'bg-violet-50 text-violet-600',
      detail: <NoteStatusBadge status={n.status} />,
    })),
    ...timeline.riskAssessments.map((r) => ({
      key: `risk-${r.id}`,
      at: r.createdAt,
      title: 'Risk scored',
      icon: <ActivityIcon />,
      tone: 'bg-brand-50 text-brand-700',
      detail: <TierBadge tier={r.tier} score={r.score} />,
    })),
    ...timeline.followUps.map((f) => ({
      key: `fu-${f.id}`,
      at: f.dueDate,
      title: `Follow-up ${f.completedAt ? 'done' : 'due'}`,
      icon: <CalendarIcon />,
      tone: f.completedAt ? 'bg-emerald-50 text-emerald-600' : 'bg-amber-50 text-amber-600',
      detail: f.reason ?? undefined,
    })),
  ];
  return events.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
}
