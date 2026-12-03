import { AlertStatus } from '../../generated/prisma/enums';

export const ALERTS_QUEUE = 'alerts';
export const NOTIFY_HIGH_JOB = 'notify-high';
export const MEDIUM_DIGEST_JOB = 'medium-digest';
export const DIGEST_SCHEDULER_ID = 'medium-digest-daily';

export interface NotifyHighJobData {
  alertId: string;
}

/** Email sending can fail for a short time (SMTP busy): retry with growing delays. */
export const NOTIFY_ATTEMPTS = 5;
export const NOTIFY_BACKOFF_MS = 10_000;

/** How often to look for HIGH alerts whose email was never queued or sent. */
export const NOTIFY_SWEEP_INTERVAL_MS = 60_000;

/** Statuses that still need attention from the care team. */
export const ACTIVE_STATUSES: AlertStatus[] = [AlertStatus.OPEN, AlertStatus.ACKNOWLEDGED, AlertStatus.SNOOZED];

/** One alert stream per patient: escalation and cooldown work across MEDIUM and HIGH. */
export const dedupeKeyFor = (patientId: string) => `${patientId}:risk`;

export const SNOOZE_MIN_MINUTES = 15;
export const SNOOZE_MAX_MINUTES = 7 * 24 * 60;
