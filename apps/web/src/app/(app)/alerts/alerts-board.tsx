'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertStatusBadge, TierBadge } from '@/components/badges';
import { AlertTriangleIcon, BellIcon, CheckIcon, ClockIcon } from '@/components/icons';
import { Avatar, EmptyState, buttonClass, inputClass } from '@/components/ui';
import { api, postJson } from '@/lib/client-api';
import { ApiError } from '@/lib/errors';
import { formatDateTime, timeAgo } from '@/lib/format';
import { readSse } from '@/lib/sse';
import type { AlertWithPatient, Paginated, RiskTier } from '@/lib/types';

export interface AlertFilters {
  view: 'active' | 'snoozed' | 'resolved' | 'all';
  tier: '' | 'HIGH' | 'MEDIUM';
}

type Action = 'acknowledge' | 'snooze' | 'resolve';
type LiveState = 'connecting' | 'live' | 'offline';

const SNOOZE_OPTIONS = [
  { minutes: 60, label: '1 hour' },
  { minutes: 240, label: '4 hours' },
  { minutes: 1440, label: '1 day' },
];

export function AlertsBoard({ initial, focusId }: { initial: AlertFilters; focusId?: string }) {
  const [filters, setFilters] = useState(initial);
  const [alerts, setAlerts] = useState<AlertWithPatient[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [live, setLive] = useState<LiveState>('connecting');
  const [toast, setToast] = useState<{ tier: RiskTier; message: string } | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ view: filters.view, pageSize: '50' });
    if (filters.tier) params.set('tier', filters.tier);
    try {
      const result = await api<Paginated<AlertWithPatient>>(`/alerts?${params}`);
      setAlerts(result.data);
      setTotal(result.meta.total);
      setError('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load alerts.');
    } finally {
      setLoading(false);
    }
  }, [filters]);

  // Reload when the filters change. Also keep the URL in step, so a refresh keeps the filters.
  useEffect(() => {
    setLoading(true);
    void load();
    const params = new URLSearchParams({ view: filters.view });
    if (filters.tier) params.set('tier', filters.tier);
    window.history.replaceState(null, '', `/alerts?${params}`);
  }, [load, filters]);

  // The live stream. load() is read through a ref so a filter change does not reconnect the stream.
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    const controller = new AbortController();
    let retryMs = 1000;
    let reloadTimer: ReturnType<typeof setTimeout> | undefined;

    const onMessage = ({ event, data }: { event: string; data: string }) => {
      if (event === 'ping') return;
      if (event === 'alert.created') {
        const alert = JSON.parse(data) as { tier: RiskTier; message: string };
        setToast({ tier: alert.tier, message: alert.message });
      }
      // The event carries no patient name (no PHI on the stream), so reload through the audited API.
      // Several events can arrive together (a bulk re-score): wait a moment and reload once.
      clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => void loadRef.current(), 300);
    };

    async function connect() {
      while (!controller.signal.aborted) {
        setLive('connecting');
        try {
          const onOpen = () => {
            setLive('live');
            retryMs = 1000;
          };
          await readSse('/api/backend/alerts/stream', { onOpen, onMessage }, controller.signal);
        } catch {
          if (controller.signal.aborted) return;
        }
        // Stream ended or failed (API restart, network). Try again, waiting longer each time.
        setLive('offline');
        await new Promise((resolve) => setTimeout(resolve, retryMs));
        retryMs = Math.min(retryMs * 2, 30_000);
        void loadRef.current(); // we may have missed events while offline
      }
    }

    void connect();
    return () => {
      controller.abort();
      clearTimeout(reloadTimer);
    };
  }, []);

  // Hide the toast after a few seconds.
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(timer);
  }, [toast]);

  // Email link: scroll to the alert once it is on screen.
  const focusRef = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    focusRef.current?.scrollIntoView({ block: 'center' });
  }, [alerts]);

  async function act(alert: AlertWithPatient, action: Action, minutes?: number) {
    setBusyId(alert.id);
    try {
      await postJson(`/alerts/${alert.id}/${action}`, action === 'snooze' ? { minutes } : undefined);
      await load();
    } catch (err) {
      // 409 = someone else changed this alert first. Reload to show the real state.
      setError(err instanceof ApiError ? err.message : 'Action failed.');
      await load();
    } finally {
      setBusyId(null);
    }
  }

  const views = ['active', 'snoozed', 'resolved', 'all'] as const;

  return (
    <>
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <div className="flex gap-1 rounded-lg bg-white p-1 shadow-sm ring-1 ring-slate-200/80" role="group" aria-label="View">
          {views.map((view) => (
            <button
              key={view}
              onClick={() => setFilters((f) => ({ ...f, view }))}
              aria-pressed={filters.view === view}
              className={`rounded-md px-3 py-1.5 text-sm font-medium capitalize transition ${
                filters.view === view ? 'bg-ink-900 text-white shadow-sm' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
              }`}
            >
              {view}
            </button>
          ))}
        </div>
        <select
          value={filters.tier}
          onChange={(e) => setFilters((f) => ({ ...f, tier: e.target.value as AlertFilters['tier'] }))}
          className={inputClass}
          aria-label="Tier"
        >
          <option value="">All tiers</option>
          <option value="HIGH">HIGH only</option>
          <option value="MEDIUM">MEDIUM only</option>
        </select>

        <div className="ml-auto flex items-center gap-3 text-sm">
          <span className="text-slate-500">
            <span className="font-semibold text-slate-900">{total}</span> alert{total === 1 ? '' : 's'}
          </span>
          <span
            className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset ${
              live === 'live'
                ? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20'
                : live === 'connecting'
                  ? 'bg-amber-50 text-amber-700 ring-amber-600/20'
                  : 'bg-red-50 text-red-700 ring-red-600/20'
            }`}
            aria-live="polite"
          >
            <span className="relative flex h-2 w-2">
              {live === 'live' && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-60" />}
              <span
                className={`relative inline-flex h-2 w-2 rounded-full ${
                  live === 'live' ? 'bg-emerald-500' : live === 'connecting' ? 'bg-amber-500' : 'bg-red-500'
                }`}
              />
            </span>
            {live === 'live' ? 'Live' : live === 'connecting' ? 'Connecting…' : 'Offline, retrying'}
          </span>
        </div>
      </div>

      {error && (
        <p role="alert" className="mb-4 flex items-center gap-2 rounded-lg bg-tier-high-bg px-4 py-3 text-sm text-tier-high ring-1 ring-tier-high/20">
          <AlertTriangleIcon /> {error}
        </p>
      )}

      {loading ? (
        <ul className="space-y-3" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <li key={i} className="h-28 animate-pulse rounded-xl bg-white ring-1 ring-slate-200/80" />
          ))}
        </ul>
      ) : alerts.length === 0 ? (
        <EmptyState icon={<CheckIcon className="h-5 w-5" />}>No alerts in this view.</EmptyState>
      ) : (
        <ul className="space-y-3">
          {alerts.map((alert) => {
            const focused = alert.id === focusId;
            const canAct = alert.status !== 'RESOLVED';
            const busy = busyId === alert.id;
            return (
              <li
                key={alert.id}
                ref={focused ? focusRef : undefined}
                className={`relative overflow-hidden rounded-xl bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] ring-1 transition ${
                  focused ? 'ring-2 ring-brand-500' : 'ring-slate-200/80'
                } ${alert.status === 'RESOLVED' ? 'opacity-75' : ''}`}
              >
                <span className={`absolute inset-y-0 left-0 w-1 ${alert.tier === 'HIGH' ? 'bg-tier-high' : 'bg-amber-500'}`} />
                <div className="flex items-start gap-4 p-5 pl-6">
                  <Avatar name={alert.patient.name} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <Link href={`/patients/${alert.patient.id}`} className="font-semibold text-slate-900 hover:text-brand-700">
                        {alert.patient.name}
                      </Link>
                      <span className="font-mono text-xs text-slate-400">{alert.patient.mrn}</span>
                      <TierBadge tier={alert.tier} />
                      <AlertStatusBadge status={alert.status} />
                    </div>
                    <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{alert.message}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/50 px-5 py-2.5 pl-6">
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500" title={formatDateTime(alert.createdAt)}>
                    <span className="inline-flex items-center gap-1">
                      <ClockIcon className="h-3.5 w-3.5" /> Raised {timeAgo(alert.createdAt)}
                    </span>
                    {alert.status === 'SNOOZED' && alert.snoozedUntil && <span>Snoozed until {formatDateTime(alert.snoozedUntil)}</span>}
                    {alert.resolvedAt && <span>Resolved {timeAgo(alert.resolvedAt)}</span>}
                  </p>

                  {canAct && (
                    <div className="flex flex-wrap items-center gap-2">
                      {alert.status === 'OPEN' && (
                        <button className={buttonClass.secondary} disabled={busy} onClick={() => act(alert, 'acknowledge')}>
                          <CheckIcon /> Acknowledge
                        </button>
                      )}
                      <select
                        className={`${inputClass} cursor-pointer`}
                        disabled={busy}
                        value=""
                        aria-label="Snooze"
                        onChange={(e) => e.target.value && act(alert, 'snooze', Number(e.target.value))}
                      >
                        <option value="">Snooze…</option>
                        {SNOOZE_OPTIONS.map((option) => (
                          <option key={option.minutes} value={option.minutes}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                      <button className={buttonClass.primary} disabled={busy} onClick={() => act(alert, 'resolve')}>
                        Resolve
                      </button>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {toast && (
        <div
          role="status"
          className="fixed right-5 bottom-5 z-30 flex max-w-sm gap-3 rounded-xl bg-ink-900 p-4 text-white shadow-2xl ring-1 ring-white/10"
        >
          <span
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
              toast.tier === 'HIGH' ? 'bg-red-500/20 text-red-300' : 'bg-amber-500/20 text-amber-300'
            }`}
          >
            <BellIcon />
          </span>
          <div>
            <p className="text-sm font-semibold">New {toast.tier} alert</p>
            <p className="mt-0.5 text-sm text-slate-300">{toast.message}</p>
          </div>
        </div>
      )}
    </>
  );
}
