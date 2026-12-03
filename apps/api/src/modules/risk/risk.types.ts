import type { RiskTier, VitalType } from '../../generated/prisma/enums';

/**
 * Every reason that can add points to a patient's score.
 * Stored in RiskAssessment.factors and later used as Alert.reason (M5), so codes never change meaning:
 * if a rule changes, add a new code and bump the config version.
 */
export type RiskFactorCode =
  // vitals (latest value of each type)
  | 'LOW_SPO2'
  | 'HIGH_RESPIRATORY_RATE'
  | 'LOW_SYSTOLIC_BP'
  | 'HIGH_SYSTOLIC_BP'
  | 'HIGH_HEART_RATE'
  | 'FEVER'
  | 'HIGH_BLOOD_GLUCOSE'
  // patient background
  | 'AGE_65_PLUS'
  | 'AGE_75_PLUS'
  | 'MULTIPLE_CONDITIONS'
  // care history
  | 'RECENT_ADMISSION'
  | 'REPEATED_ADMISSIONS'
  | 'OVERDUE_FOLLOW_UP'
  // from the latest processed discharge note
  | 'RED_FLAGS';

/**
 * Everything the engine needs, already loaded from the database by RiskService.
 * The engine never touches the database, the clock or the network: same input, same output.
 * That is what makes it easy to unit test and to explain to a doctor.
 */
export interface RiskInput {
  age: number;
  /** Chronic conditions, e.g. ["DIABETES_T2", "CHF"]. May contain duplicates. */
  conditions: string[];
  /** Latest value of each vital type from the last 30 days. A missing type means "not measured". */
  latestVitals: Partial<Record<VitalType, number>>;
  /** INPATIENT or EMERGENCY encounters admitted in the last 30 days. */
  admissionsLast30Days: number;
  /** Follow-ups not completed whose due date has passed. */
  overdueFollowUps: number;
  /** Red flags written in the latest processed note, e.g. ["Lives alone"]. */
  redFlags: string[];
}

/** One reason for the score. `detail` is shown to the care team, e.g. "SpO2 89% (below 92%)". */
export interface RiskFactor {
  code: RiskFactorCode;
  weight: number;
  detail: string;
}

export interface RiskResult {
  /** Sum of all factor weights. */
  score: number;
  tier: RiskTier;
  /** Highest weight first; equal weights sorted by code (A to Z). */
  factors: RiskFactor[];
}
