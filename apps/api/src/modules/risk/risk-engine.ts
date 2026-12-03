import { RiskTier } from '../../generated/prisma/enums';
import { RISK_CONFIG, type RiskConfig } from './risk.config';
import type { RiskFactor, RiskInput, RiskResult } from './risk.types';

/*
 * The risk engine: a PURE function.
 *   - no database, no clock, no network: everything it needs is in `input`
 *   - every number comes from `config` (risk.config.ts), never written here
 *   - the same input always gives the same result, so it is easy to test and to explain
 *
 * How it works:
 *   1. Four small helpers each check one group of rules and return the factors that apply.
 *   2. All factors are put in one list and sorted (highest weight first, then by code).
 *   3. score = sum of the weights; tier comes from the score.
 *
 * Rules (from risk.config.ts):
 *   Vitals      LOW_SPO2, HIGH_RESPIRATORY_RATE, LOW/HIGH_SYSTOLIC_BP, HIGH_HEART_RATE, FEVER, HIGH_BLOOD_GLUCOSE
 *   Background  AGE_75_PLUS or AGE_65_PLUS (never both), MULTIPLE_CONDITIONS
 *   History     REPEATED_ADMISSIONS or RECENT_ADMISSION (never both), OVERDUE_FOLLOW_UP
 *   Note        RED_FLAGS (weight per flag, capped at maxRedFlags)
 */

export function calculateRisk(input: RiskInput, config: RiskConfig = RISK_CONFIG): RiskResult {
  const factors = [
    ...vitalFactors(input.latestVitals, config),
    ...backgroundFactors(input, config),
    ...historyFactors(input, config),
    ...noteFactors(input.redFlags, config),
  ].sort(byWeightThenCode);

  const score = factors.reduce((sum, factor) => sum + factor.weight, 0);
  return { score, tier: tierForScore(score, config), factors };
}

/** score < mediumFrom -> LOW, score >= highFrom -> HIGH, otherwise MEDIUM. */
export function tierForScore(score: number, config: RiskConfig = RISK_CONFIG): RiskTier {
  if (score >= config.tiers.highFrom) return RiskTier.HIGH;
  if (score >= config.tiers.mediumFrom) return RiskTier.MEDIUM;
  return RiskTier.LOW;
}

// ─── Rule groups ──────────────────────────────────────────────────────────────

/** A missing vital (undefined) means "not measured" and adds nothing. */
function vitalFactors(vitals: RiskInput['latestVitals'], { weights, limits }: RiskConfig): RiskFactor[] {
  const factors: RiskFactor[] = [];
  const { SPO2, RESPIRATORY_RATE, SYSTOLIC_BP, HEART_RATE, TEMPERATURE, BLOOD_GLUCOSE } = vitals;

  if (SPO2 !== undefined && SPO2 < limits.spo2Below) {
    factors.push({ code: 'LOW_SPO2', weight: weights.LOW_SPO2, detail: `SpO2 ${SPO2}% (below ${limits.spo2Below}%)` });
  }
  if (RESPIRATORY_RATE !== undefined && RESPIRATORY_RATE >= limits.respiratoryRateAtLeast) {
    factors.push({
      code: 'HIGH_RESPIRATORY_RATE',
      weight: weights.HIGH_RESPIRATORY_RATE,
      detail: `Respiratory rate ${RESPIRATORY_RATE}/min (${limits.respiratoryRateAtLeast} or more)`,
    });
  }
  if (SYSTOLIC_BP !== undefined && SYSTOLIC_BP < limits.systolicBelow) {
    factors.push({
      code: 'LOW_SYSTOLIC_BP',
      weight: weights.LOW_SYSTOLIC_BP,
      detail: `Systolic BP ${SYSTOLIC_BP} mmHg (below ${limits.systolicBelow})`,
    });
  }
  if (SYSTOLIC_BP !== undefined && SYSTOLIC_BP >= limits.systolicAtLeast) {
    factors.push({
      code: 'HIGH_SYSTOLIC_BP',
      weight: weights.HIGH_SYSTOLIC_BP,
      detail: `Systolic BP ${SYSTOLIC_BP} mmHg (${limits.systolicAtLeast} or more)`,
    });
  }
  if (HEART_RATE !== undefined && HEART_RATE > limits.heartRateAbove) {
    factors.push({
      code: 'HIGH_HEART_RATE',
      weight: weights.HIGH_HEART_RATE,
      detail: `Heart rate ${HEART_RATE} bpm (above ${limits.heartRateAbove})`,
    });
  }
  if (TEMPERATURE !== undefined && TEMPERATURE >= limits.temperatureAtLeast) {
    factors.push({
      code: 'FEVER',
      weight: weights.FEVER,
      detail: `Temperature ${TEMPERATURE} C (${limits.temperatureAtLeast} or more)`,
    });
  }
  if (BLOOD_GLUCOSE !== undefined && BLOOD_GLUCOSE >= limits.bloodGlucoseAtLeast) {
    factors.push({
      code: 'HIGH_BLOOD_GLUCOSE',
      weight: weights.HIGH_BLOOD_GLUCOSE,
      detail: `Blood glucose ${BLOOD_GLUCOSE} mg/dL (${limits.bloodGlucoseAtLeast} or more)`,
    });
  }
  return factors;
}

function backgroundFactors({ age, conditions }: RiskInput, { weights, limits }: RiskConfig): RiskFactor[] {
  const factors: RiskFactor[] = [];

  // if / else if: only the higher age factor counts, never both.
  if (age >= limits.elderlyAge) {
    factors.push({ code: 'AGE_75_PLUS', weight: weights.AGE_75_PLUS, detail: `Age ${age}` });
  } else if (age >= limits.olderAdultAge) {
    factors.push({ code: 'AGE_65_PLUS', weight: weights.AGE_65_PLUS, detail: `Age ${age}` });
  }

  // A Set removes duplicates: ["CHF", "CHF"] is one condition.
  const distinctConditions = [...new Set(conditions)];
  if (distinctConditions.length >= limits.multipleConditionsFrom) {
    factors.push({
      code: 'MULTIPLE_CONDITIONS',
      weight: weights.MULTIPLE_CONDITIONS,
      detail: `${distinctConditions.length} chronic conditions: ${distinctConditions.join(', ')}`,
    });
  }
  return factors;
}

function historyFactors(
  { admissionsLast30Days, overdueFollowUps }: RiskInput,
  { weights, limits }: RiskConfig,
): RiskFactor[] {
  const factors: RiskFactor[] = [];

  if (admissionsLast30Days >= limits.repeatedAdmissionsFrom) {
    factors.push({
      code: 'REPEATED_ADMISSIONS',
      weight: weights.REPEATED_ADMISSIONS,
      detail: `${admissionsLast30Days} admissions in the last 30 days`,
    });
  } else if (admissionsLast30Days >= 1) {
    factors.push({ code: 'RECENT_ADMISSION', weight: weights.RECENT_ADMISSION, detail: '1 admission in the last 30 days' });
  }

  // One factor, not one per follow-up: missing follow-ups is one behaviour, not many.
  if (overdueFollowUps >= 1) {
    factors.push({
      code: 'OVERDUE_FOLLOW_UP',
      weight: weights.OVERDUE_FOLLOW_UP,
      detail: overdueFollowUps === 1 ? '1 overdue follow-up' : `${overdueFollowUps} overdue follow-ups`,
    });
  }
  return factors;
}

function noteFactors(redFlags: string[], { weights, limits }: RiskConfig): RiskFactor[] {
  if (redFlags.length === 0) return [];

  // Capped, so one long note with many flags cannot push the score up on its own.
  const counted = Math.min(redFlags.length, limits.maxRedFlags);
  return [{ code: 'RED_FLAGS', weight: weights.RED_FLAGS * counted, detail: `Red flags: ${redFlags.join('; ')}` }];
}

/** Highest weight first; equal weights A to Z by code, so the order is always the same. */
function byWeightThenCode(a: RiskFactor, b: RiskFactor): number {
  return b.weight - a.weight || a.code.localeCompare(b.code);
}
