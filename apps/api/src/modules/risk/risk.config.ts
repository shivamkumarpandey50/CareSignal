import type { RiskFactorCode } from './risk.types';

/**
 * All numbers of the risk engine live here, not inside the code.
 * A clinician can review this one file, and every RiskAssessment stores `version`,
 * so we always know which rules produced an old score.
 *
 * NOTE: these rules are a simplified demo inspired by early-warning scores (like NEWS2).
 * They are not clinically validated.
 */
export interface RiskConfig {
  /** Saved as RiskAssessment.engineVersion. Change it whenever a number below changes. */
  version: string;

  /** Points added when a factor is present. RED_FLAGS is points PER flag (see maxRedFlags). */
  weights: Record<RiskFactorCode, number>;

  limits: {
    /** LOW_SPO2 when SpO2 is below this (%). */
    spo2Below: number;
    /** HIGH_RESPIRATORY_RATE when the rate is this or more (breaths/min). */
    respiratoryRateAtLeast: number;
    /** LOW_SYSTOLIC_BP when systolic BP is below this (mmHg). */
    systolicBelow: number;
    /** HIGH_SYSTOLIC_BP when systolic BP is this or more (mmHg). */
    systolicAtLeast: number;
    /** HIGH_HEART_RATE when the heart rate is above this (bpm). */
    heartRateAbove: number;
    /** FEVER when the temperature is this or more (C). */
    temperatureAtLeast: number;
    /** HIGH_BLOOD_GLUCOSE when glucose is this or more (mg/dL). */
    bloodGlucoseAtLeast: number;
    /** AGE_65_PLUS from this age. */
    olderAdultAge: number;
    /** AGE_75_PLUS from this age (replaces AGE_65_PLUS, never both). */
    elderlyAge: number;
    /** MULTIPLE_CONDITIONS when the patient has this many DIFFERENT conditions or more. */
    multipleConditionsFrom: number;
    /** REPEATED_ADMISSIONS from this many admissions in 30 days (replaces RECENT_ADMISSION). */
    repeatedAdmissionsFrom: number;
    /** RED_FLAGS counts at most this many flags, so one long note cannot dominate the score. */
    maxRedFlags: number;
  };

  /** Score to tier: below mediumFrom is LOW, from highFrom is HIGH, in between is MEDIUM. */
  tiers: {
    mediumFrom: number;
    highFrom: number;
  };
}

export const RISK_CONFIG: RiskConfig = {
  version: 'rules-v1',
  weights: {
    LOW_SPO2: 3,
    HIGH_RESPIRATORY_RATE: 2,
    LOW_SYSTOLIC_BP: 2,
    HIGH_SYSTOLIC_BP: 1,
    HIGH_HEART_RATE: 1,
    FEVER: 1,
    HIGH_BLOOD_GLUCOSE: 1,
    AGE_65_PLUS: 1,
    AGE_75_PLUS: 2,
    MULTIPLE_CONDITIONS: 1,
    RECENT_ADMISSION: 1,
    REPEATED_ADMISSIONS: 3,
    OVERDUE_FOLLOW_UP: 2,
    RED_FLAGS: 1,
  },
  limits: {
    spo2Below: 92,
    respiratoryRateAtLeast: 22,
    systolicBelow: 100,
    systolicAtLeast: 180,
    heartRateAbove: 100,
    temperatureAtLeast: 38,
    bloodGlucoseAtLeast: 250,
    olderAdultAge: 65,
    elderlyAge: 75,
    multipleConditionsFrom: 2,
    repeatedAdmissionsFrom: 2,
    maxRedFlags: 2,
  },
  tiers: {
    mediumFrom: 4,
    highFrom: 7,
  },
};
