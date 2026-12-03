import type { AlertStatus, NoteStatus, RiskTier } from '@/lib/types';

const base = 'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset whitespace-nowrap';

const TIER_STYLE: Record<RiskTier, { badge: string; dot: string }> = {
  HIGH: { badge: 'bg-tier-high-bg text-tier-high ring-tier-high/20', dot: 'bg-tier-high' },
  MEDIUM: { badge: 'bg-tier-medium-bg text-tier-medium ring-tier-medium/20', dot: 'bg-tier-medium' },
  LOW: { badge: 'bg-tier-low-bg text-tier-low ring-tier-low/20', dot: 'bg-tier-low' },
};

/** Colour AND text: never rely on colour alone (colour-blind users, printouts). */
export function TierBadge({ tier, score }: { tier: RiskTier | null; score?: number | null }) {
  if (!tier) return <span className={`${base} bg-slate-50 text-slate-500 ring-slate-200`}>Not scored</span>;
  const style = TIER_STYLE[tier];
  return (
    <span className={`${base} ${style.badge}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
      {tier}
      {score !== undefined && score !== null && <span className="font-semibold tabular-nums">· {score}</span>}
    </span>
  );
}

const ALERT_STYLE: Record<AlertStatus, string> = {
  OPEN: 'bg-sky-50 text-sky-700 ring-sky-600/20',
  ACKNOWLEDGED: 'bg-slate-100 text-slate-700 ring-slate-500/20',
  SNOOZED: 'bg-violet-50 text-violet-700 ring-violet-600/20',
  RESOLVED: 'bg-tier-low-bg text-tier-low ring-tier-low/20',
};

export function AlertStatusBadge({ status }: { status: AlertStatus }) {
  return <span className={`${base} ${ALERT_STYLE[status]} capitalize`}>{status.toLowerCase()}</span>;
}

const NOTE_STYLE: Record<NoteStatus, string> = {
  PENDING: 'bg-slate-100 text-slate-700 ring-slate-500/20',
  PROCESSING: 'bg-sky-50 text-sky-700 ring-sky-600/20',
  PROCESSED: 'bg-tier-low-bg text-tier-low ring-tier-low/20',
  NEEDS_REVIEW: 'bg-tier-medium-bg text-tier-medium ring-tier-medium/20',
  FAILED: 'bg-tier-high-bg text-tier-high ring-tier-high/20',
};

export function NoteStatusBadge({ status }: { status: NoteStatus }) {
  const busy = status === 'PENDING' || status === 'PROCESSING';
  return (
    <span className={`${base} ${NOTE_STYLE[status]} capitalize`}>
      {busy && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />}
      {status.replace('_', ' ').toLowerCase()}
    </span>
  );
}
