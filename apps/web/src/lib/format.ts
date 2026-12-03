// Dates are shown in India time (the hospital's time zone), the same for every viewer.
const TIME_ZONE = 'Asia/Kolkata';

export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: TIME_ZONE }).format(new Date(value));
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: TIME_ZONE }).format(
    new Date(value),
  );
}

/** "5 min ago", "3 h ago", "2 days ago" */
export function timeAgo(value: string | Date): string {
  const minutes = Math.round((Date.now() - new Date(value).getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

export const VITAL_LABELS: Record<string, string> = {
  SPO2: 'SpO2',
  SYSTOLIC_BP: 'Systolic BP',
  DIASTOLIC_BP: 'Diastolic BP',
  HEART_RATE: 'Heart rate',
  RESPIRATORY_RATE: 'Resp. rate',
  TEMPERATURE: 'Temperature',
  BLOOD_GLUCOSE: 'Glucose',
};

/** "INPATIENT" -> "Inpatient", "ATRIAL_FIBRILLATION" -> "Atrial fibrillation" */
export const humanize = (code: string) => code.charAt(0) + code.slice(1).toLowerCase().replace(/_/g, ' ');

// Medical short forms stay in capitals ("COPD", not "Copd").
const CONDITION_LABELS: Record<string, string> = {
  COPD: 'COPD',
  CKD: 'CKD',
  CHF: 'CHF',
  CAD: 'CAD',
  DIABETES_T2: 'Type 2 diabetes',
};

export const conditionLabel = (code: string) => CONDITION_LABELS[code] ?? humanize(code);
