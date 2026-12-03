import { type AlertStatus, RiskTier } from '../../generated/prisma/enums';
import { ACTIVE_STATUSES } from './alerts.constants';

/** Only MEDIUM and HIGH become alerts. LOW patients are shown on the dashboard only. */
export type AlertTier = Exclude<RiskTier, 'LOW'>;

/** The newest alert with the same dedupeKey (same patient), or null if there is none. */
export interface PreviousAlert {
  tier: RiskTier;
  status: AlertStatus;
  resolvedAt: Date | null;
}

/**
 * CREATE   - save a new alert
 * SKIP     - do nothing: the care team already has (or just closed) this alert
 * ESCALATE - the patient got worse while an alert is still open: close the old one, save a new one
 */
export type AlertDecision = 'CREATE' | 'SKIP' | 'ESCALATE';

/*
 * ─── Alert de-duplication ────────────────────────────────────────────────────
 * Tests: alert-dedupe.spec.ts  (pnpm --filter @caresignal/api test alert-dedupe)
 *
 * Goal: tell the care team about a patient ONCE, not every time the score is recalculated.
 *
 * Rules, in this order:
 *   1. No previous alert                                   -> CREATE
 *   2. Previous alert is still active (OPEN, ACKNOWLEDGED or SNOOZED):
 *        new tier is HIGH and previous tier is MEDIUM      -> ESCALATE  (patient got worse)
 *        anything else                                     -> SKIP      (already on the board)
 *   3. Previous alert is RESOLVED:
 *        new tier is HIGH and previous tier is MEDIUM      -> CREATE    (worse: ignore the cooldown)
 *        resolved less than cooldownMs ago                 -> SKIP      (cooldown)
 *        resolved cooldownMs ago or longer                 -> CREATE
 *        resolvedAt is null (should not happen)            -> CREATE    (treat it as long ago)
 *
 * Pure function: no database, no Date.now(); use the `now` you are given.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function decideAlert(
  newTier: AlertTier,
  previous: PreviousAlert | null,
  now: Date,
  cooldownMs: number,
): AlertDecision {
  // Rule 1: first alert for this patient.
  if (!previous) return 'CREATE';

  // MEDIUM -> HIGH means the patient got worse. That is always news, even inside the cooldown.
  const gotWorse = newTier === RiskTier.HIGH && previous.tier === RiskTier.MEDIUM;

  // Rule 2: the care team already has an alert on the board.
  if (ACTIVE_STATUSES.includes(previous.status)) {
    return gotWorse ? 'ESCALATE' : 'SKIP';
  }

  // Rule 3: the previous alert is resolved.
  if (gotWorse) return 'CREATE';
  if (!previous.resolvedAt) return 'CREATE'; // bad data: treat as resolved long ago

  const sinceResolvedMs = now.getTime() - previous.resolvedAt.getTime();
  return sinceResolvedMs < cooldownMs ? 'SKIP' : 'CREATE';
}
