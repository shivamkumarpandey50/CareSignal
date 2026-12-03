import Link from 'next/link';
import { TierBadge } from '@/components/badges';
import { AlertTriangleIcon, ArrowRightIcon, BellIcon, HeartPulseIcon, UsersIcon } from '@/components/icons';
import { Avatar, Card, EmptyState, PageHeader, StatCard } from '@/components/ui';
import { timeAgo } from '@/lib/format';
import { getCurrentUser, serverGet } from '@/lib/server-api';
import type { AlertWithPatient, Paginated, PatientListItem } from '@/lib/types';

export const metadata = { title: 'Overview · CareSignal' };

export default async function OverviewPage() {
  // Independent requests: start them all at once instead of one after another.
  const [user, highPatients, mediumPatients, allPatients, highAlerts, mediumAlerts] = await Promise.all([
    getCurrentUser(),
    serverGet<Paginated<PatientListItem>>('/patients?tier=HIGH&pageSize=6'),
    serverGet<Paginated<PatientListItem>>('/patients?tier=MEDIUM&pageSize=1'),
    serverGet<Paginated<PatientListItem>>('/patients?pageSize=1'),
    serverGet<Paginated<AlertWithPatient>>('/alerts?view=active&tier=HIGH&pageSize=5'),
    serverGet<Paginated<AlertWithPatient>>('/alerts?view=active&tier=MEDIUM&pageSize=1'),
  ]);

  const total = allPatients.meta.total;
  const high = highPatients.meta.total;
  const medium = mediumPatients.meta.total;
  const low = Math.max(0, total - high - medium);
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0);

  return (
    <>
      <PageHeader
        title={`${greeting()}, ${firstName(user.name)}`}
        description={`${today()} · here is who needs attention first.`}
        actions={
          <Link
            href="/alerts"
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-2 text-sm font-medium text-white shadow-sm hover:bg-brand-700"
          >
            <BellIcon /> Review alerts
          </Link>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Active HIGH alerts"
          value={highAlerts.meta.total}
          hint="Emailed to the care team right away"
          icon={<AlertTriangleIcon className="h-5 w-5" />}
          tone="high"
          href="/alerts?tier=HIGH"
        />
        <StatCard
          label="Active MEDIUM alerts"
          value={mediumAlerts.meta.total}
          hint="Sent in the daily digest"
          icon={<BellIcon className="h-5 w-5" />}
          tone="medium"
          href="/alerts?tier=MEDIUM"
        />
        <StatCard
          label="HIGH risk patients"
          value={high}
          hint={`${pct(high)}% of ${total} patients`}
          icon={<HeartPulseIcon className="h-5 w-5" />}
          tone="high"
          href="/patients?tier=HIGH"
        />
        <StatCard
          label="Patients monitored"
          value={total}
          hint={`${medium} medium · ${low} low risk`}
          icon={<UsersIcon className="h-5 w-5" />}
          tone="brand"
          href="/patients"
        />
      </div>

      {/* One bar showing how patients split across the tiers. */}
      <Card className="mt-6" title="Risk mix" description="All monitored patients by current tier">
        <div className="flex h-3 overflow-hidden rounded-full bg-slate-100">
          <div className="bg-tier-high" style={{ width: `${pct(high)}%` }} />
          <div className="bg-amber-500" style={{ width: `${pct(medium)}%` }} />
          <div className="bg-emerald-500" style={{ width: `${pct(low)}%` }} />
        </div>
        <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <Legend color="bg-tier-high" label="High" value={high} pct={pct(high)} />
          <Legend color="bg-amber-500" label="Medium" value={medium} pct={pct(medium)} />
          <Legend color="bg-emerald-500" label="Low or not scored" value={low} pct={pct(low)} />
        </div>
      </Card>

      <div className="mt-6 grid gap-6 lg:grid-cols-5">
        <Card
          className="lg:col-span-3"
          title="Newest HIGH alerts"
          description="Open, acknowledged, or back from snooze"
          action={<ViewAll href="/alerts?tier=HIGH" />}
          bodyClassName="p-2"
        >
          {highAlerts.data.length === 0 ? (
            <div className="p-3">
              <EmptyState>No active HIGH alerts. Nice.</EmptyState>
            </div>
          ) : (
            <ul>
              {highAlerts.data.map((alert) => (
                <li key={alert.id}>
                  <Link href={`/alerts?focus=${alert.id}`} className="flex gap-3 rounded-lg p-3 transition hover:bg-slate-50">
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-tier-high-bg text-tier-high">
                      <AlertTriangleIcon />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-3">
                        <p className="truncate text-sm font-medium text-slate-900">{alert.patient.name}</p>
                        <span className="shrink-0 text-xs text-slate-400">{timeAgo(alert.createdAt)}</span>
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-sm text-slate-500">{alert.message}</p>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card
          className="lg:col-span-2"
          title="Highest risk patients"
          description="Sorted by current score"
          action={<ViewAll href="/patients?tier=HIGH" />}
          bodyClassName="p-2"
        >
          {highPatients.data.length === 0 ? (
            <div className="p-3">
              <EmptyState>No HIGH risk patients. Scores appear after notes are processed.</EmptyState>
            </div>
          ) : (
            <ul>
              {highPatients.data.map((patient) => (
                <li key={patient.id}>
                  <Link href={`/patients/${patient.id}`} className="flex items-center gap-3 rounded-lg p-3 transition hover:bg-slate-50">
                    <Avatar name={patient.name} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-slate-900">{patient.name}</p>
                      <p className="text-xs text-slate-500">
                        {patient.mrn} · {patient.age} y
                      </p>
                    </div>
                    <TierBadge tier={patient.currentRiskTier} score={patient.currentRiskScore} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}

function Legend({ color, label, value, pct }: { color: string; label: string; value: number; pct: number }) {
  return (
    <span className="flex items-center gap-2 text-slate-600">
      <span className={`h-2.5 w-2.5 rounded-full ${color}`} />
      {label}
      <span className="font-semibold text-slate-900">{value}</span>
      <span className="text-slate-400">({pct}%)</span>
    </span>
  );
}

function ViewAll({ href }: { href: string }) {
  return (
    <Link href={href} className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:text-brand-800">
      View all <ArrowRightIcon className="h-3.5 w-3.5" />
    </Link>
  );
}

/** "Dr. Anjali Mehta" -> "Anjali": skip a title at the start. */
function firstName(fullName: string): string {
  return fullName.replace(/^(dr|mr|mrs|ms)\.?\s+/i, '').split(' ')[0];
}

// Hospital time (India), the same for every viewer.
function greeting(): string {
  const hour = Number(new Intl.DateTimeFormat('en-IN', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date()));
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

function today(): string {
  return new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' }).format(new Date());
}
