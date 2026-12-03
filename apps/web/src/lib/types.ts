// The shapes the API returns. Kept by hand for now; a bigger team would generate them
// from an OpenAPI spec so the web app and the API can never disagree.

export type Role = 'ADMIN' | 'DOCTOR' | 'COORDINATOR';
export type RiskTier = 'LOW' | 'MEDIUM' | 'HIGH';
export type AlertStatus = 'OPEN' | 'ACKNOWLEDGED' | 'SNOOZED' | 'RESOLVED';
export type NoteStatus = 'PENDING' | 'PROCESSING' | 'PROCESSED' | 'NEEDS_REVIEW' | 'FAILED';

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
}

export interface Paginated<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}

export interface PatientListItem {
  id: string;
  mrn: string;
  name: string;
  age: number;
  sex: string;
  conditions: string[];
  currentRiskTier: RiskTier | null;
  currentRiskScore: number | null;
  riskUpdatedAt: string | null;
}

export interface RiskFactor {
  code: string;
  weight: number;
  detail: string;
}

export interface RiskAssessment {
  id: string;
  score: number;
  tier: RiskTier;
  factors: RiskFactor[];
  engineVersion: string;
  createdAt: string;
}

export interface Vital {
  id: string;
  type: string;
  value: number;
  unit: string;
  recordedAt: string;
  sourceNoteId: string | null;
}

export interface FollowUp {
  id: string;
  reason: string | null;
  dueDate: string;
  completedAt: string | null;
}

export interface PatientDetail extends PatientListItem {
  phone: string | null;
  latestRisk: RiskAssessment | null;
  nextFollowUp: FollowUp | null;
  openAlertCount: number;
  noteCount: number;
  latestVitals: Vital[];
}

export interface Timeline {
  encounters: Array<{ id: string; type: string; admittedAt: string; dischargedAt: string | null }>;
  notes: Array<{ id: string; status: NoteStatus; model: string | null; createdAt: string; processedAt: string | null }>;
  vitals: Vital[];
  riskAssessments: RiskAssessment[];
  followUps: FollowUp[];
}

export interface Alert {
  id: string;
  patientId: string;
  tier: RiskTier;
  reason: string;
  message: string;
  status: AlertStatus;
  snoozedUntil: string | null;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AlertWithPatient extends Alert {
  patient: { id: string; name: string; mrn: string; currentRiskTier: RiskTier | null; currentRiskScore: number | null };
}

export interface NoteListItem {
  id: string;
  status: NoteStatus;
  model: string | null;
  attempts: number;
  createdAt: string;
  processedAt: string | null;
  patient: { id: string; name: string; mrn: string };
}

export interface NoteSubmitResult {
  id: string;
  status: NoteStatus;
  duplicate: boolean;
  statusUrl: string;
}

export interface NoteDetail {
  id: string;
  status: NoteStatus;
  lastError: string | null;
  extracted: {
    diagnoses: string[];
    medications: Array<{ name: string; dose: string | null; frequency: string | null }>;
    vitals: Array<{ type: string; value: number; unit: string }>;
    followUpDate: string | null;
    redFlags: string[];
  } | null;
}

export interface AssistantAnswer {
  answer: string;
  patients: Array<{ ref: string; id: string; name: string; mrn: string }>;
  toolCalls: Array<{ name: string; arguments: Record<string, unknown>; ok: boolean }>;
  model: string;
  stoppedReason: 'answered' | 'step_limit';
}

/** The API's single error shape. */
/** POST /fhir/import. Only ids, MRNs and counts: no clinical values. */
export interface FhirImportReport {
  patients: { created: number; updated: number };
  encounters: { created: number; alreadyImported: number };
  vitals: { created: number; alreadyImported: number };
  conditionsAdded: number;
  riskAssessmentsQueued: number;
  importedPatients: Array<{
    id: string;
    mrn: string;
    created: boolean;
    encountersCreated: number;
    vitalsCreated: number;
    conditionsAdded: number;
  }>;
  skipped: Array<{ resourceType: string; id: string | null; reason: string }>;
}

export interface ApiErrorBody {
  statusCode: number;
  error?: string;
  message: string | string[];
}
