export const RISK_QUEUE = 'risk';
export const ASSESS_PATIENT_JOB = 'assess-patient';

export interface RiskJobData {
  patientId: string;
  /** Set when a processed note triggered the job. */
  noteId?: string;
  /** Set when a user asked for a recalculation. */
  requestedById?: string;
}

/** Scoring only reads Postgres, so a failure is usually a short database problem: retry soon. */
export const RISK_JOB_ATTEMPTS = 3;
export const RISK_JOB_BACKOFF_MS = 2_000;

/** Vitals and admissions older than this do not count for the current risk. */
export const RISK_WINDOW_DAYS = 30;
