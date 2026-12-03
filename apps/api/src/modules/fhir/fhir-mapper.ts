import { type EncounterType, Sex, type VitalType } from '../../generated/prisma/enums';
import { PLAUSIBLE_RANGE, VITAL_UNITS } from '../llm/extraction.schema';
import {
  ENCOUNTER_CLASSES,
  ICD10_CONDITIONS,
  LOINC_BP_PANEL,
  LOINC_VITALS,
  SNOMED_CONDITIONS,
  SYSTEM,
  UNIT_CONVERSIONS,
} from './fhir-codes';
import {
  conditionSchema,
  encounterSchema,
  type FhirBundle,
  type FhirCondition,
  type FhirEncounter,
  type FhirEntry,
  type FhirObservation,
  type FhirPatient,
  type FhirQuantity,
  observationSchema,
  patientSchema,
} from './fhir.schema';

// FHIR bundle -> "import plan": plain objects, ready to save.
// A pure function: no database and no clock (the caller passes `now`), so every rule is unit-tested.
// The service then saves the plan in one transaction.

export interface PlannedEncounter {
  externalId: string;
  type: EncounterType;
  admittedAt: Date;
  dischargedAt: Date | null;
}

export interface PlannedVital {
  externalId: string;
  type: VitalType;
  value: number;
  unit: string;
  recordedAt: Date;
}

export interface PlannedPatient {
  mrn: string;
  name: string;
  age: number;
  sex: Sex;
  phone: string | null;
  conditions: string[];
  encounters: PlannedEncounter[];
  vitals: PlannedVital[];
}

/** Why one resource was not imported. Never contains patient data: only type, id and a reason. */
export interface SkippedResource {
  resourceType: string;
  id: string | null;
  reason: string;
}

export interface ImportPlan {
  patients: PlannedPatient[];
  skipped: SkippedResource[];
}

/** Either a mapped value or the reason it could not be mapped. */
export type Mapped<T> = { value: T } | { reason: string };
const ok = <T>(value: T): Mapped<T> => ({ value });
const fail = <T>(reason: string): Mapped<T> => ({ reason });

/** A small allowance for clocks that are a little out of step between systems. */
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;
const ACTIVE_CLINICAL_STATUS = new Set(['active', 'recurrence', 'relapse']);
const IMPORTED_OBSERVATION_STATUS = new Set(['final', 'amended', 'corrected']);
const SKIPPED_ENCOUNTER_STATUS = new Set(['planned', 'cancelled', 'entered-in-error']);

export function planImport(bundle: FhirBundle, now: Date = new Date()): ImportPlan {
  const skipped: SkippedResource[] = [];
  const skip = (entry: FhirEntry, reason: string) =>
    skipped.push({ resourceType: entry.resource.resourceType, id: entry.resource.id ?? null, reason });

  // Pass 1: patients. Other resources point at them, so they must be known first,
  // wherever they sit in the bundle.
  const patients: PlannedPatient[] = [];
  const byMrn = new Map<string, PlannedPatient>();
  const byReference = new Map<string, PlannedPatient>();

  for (const entry of bundle.entry) {
    if (entry.resource.resourceType !== 'Patient') continue;
    const parsed = patientSchema.safeParse(entry.resource);
    if (!parsed.success) {
      skip(entry, `invalid Patient: ${parsed.error.issues[0]?.message ?? 'unknown problem'}`);
      continue;
    }
    const result = mapPatient(parsed.data, now);
    if ('reason' in result) {
      skip(entry, result.reason);
      continue;
    }

    let patient = byMrn.get(result.value.mrn);
    if (patient) {
      skip(entry, 'same MRN as an earlier Patient in this bundle; its resources were added to that one');
    } else {
      patient = result.value;
      byMrn.set(patient.mrn, patient);
      patients.push(patient);
    }
    for (const key of referenceKeys(entry)) byReference.set(key, patient);
  }

  // Pass 2: everything that belongs to a patient.
  const seenExternalIds = new Set<string>();

  for (const entry of bundle.entry) {
    const { resourceType } = entry.resource;
    if (resourceType === 'Patient') continue;

    const parsed =
      resourceType === 'Condition'
        ? conditionSchema.safeParse(entry.resource)
        : resourceType === 'Encounter'
          ? encounterSchema.safeParse(entry.resource)
          : resourceType === 'Observation'
            ? observationSchema.safeParse(entry.resource)
            : null;
    if (!parsed) {
      skip(entry, `${resourceType} resources are not imported`);
      continue;
    }
    if (!parsed.success) {
      skip(entry, `invalid ${resourceType}: ${parsed.error.issues[0]?.message ?? 'unknown problem'}`);
      continue;
    }
    const resource = parsed.data;

    const reference = resource.subject?.reference;
    const patient = reference ? resolveReference(reference, byReference) : undefined;
    if (!patient) {
      skip(entry, 'subject does not point to a Patient in this bundle');
      continue;
    }

    if (resource.resourceType === 'Condition') {
      const result = mapCondition(resource);
      if ('reason' in result) skip(entry, result.reason);
      else if (!patient.conditions.includes(result.value)) patient.conditions.push(result.value);
      continue;
    }

    // Encounters and observations become rows, so they need an id that is the same on every import.
    const externalId = externalIdOf(entry);
    if (!externalId) {
      skip(entry, 'no id or fullUrl, so a second import of it could not be recognised');
      continue;
    }
    if (seenExternalIds.has(externalId)) {
      skip(entry, 'duplicate of an earlier entry in this bundle');
      continue;
    }
    seenExternalIds.add(externalId);

    if (resource.resourceType === 'Encounter') {
      const result = mapEncounter(resource, externalId, now);
      if ('reason' in result) skip(entry, result.reason);
      else patient.encounters.push(result.value);
    } else {
      // A blood pressure panel gives two vitals; one bad part does not lose the other.
      for (const result of mapObservation(resource, externalId, now)) {
        if ('reason' in result) skip(entry, result.reason);
        else patient.vitals.push(result.value);
      }
    }
  }

  for (const patient of patients) patient.conditions.sort();
  return { patients, skipped };
}

// ─── References ──────────────────────────────────────────

/** The ways other resources may point at this entry: its fullUrl and "Patient/<id>". */
function referenceKeys(entry: FhirEntry): string[] {
  const keys: string[] = [];
  if (entry.fullUrl) keys.push(entry.fullUrl);
  if (entry.resource.id) keys.push(`${entry.resource.resourceType}/${entry.resource.id}`);
  return keys;
}

/** Accepts "Patient/p1", "urn:uuid:...", and absolute URLs such as "https://ehr.example/fhir/Patient/p1". */
export function resolveReference<T>(reference: string, byReference: Map<string, T>): T | undefined {
  const exact = byReference.get(reference);
  if (exact) return exact;
  const relative = /([A-Za-z]+\/[A-Za-z0-9\-.]{1,64})(?:\/_history\/[^/]+)?$/.exec(reference)?.[1];
  return relative ? byReference.get(relative) : undefined;
}

/** "fhir:Observation/obs-1", or "fhir:urn:uuid:..." when the resource has no id. */
function externalIdOf(entry: FhirEntry): string | null {
  if (entry.resource.id) return `fhir:${entry.resource.resourceType}/${entry.resource.id}`;
  if (entry.fullUrl) return `fhir:${entry.fullUrl}`;
  return null;
}

// ─── Patient ─────────────────────────────────────────────

export function mapPatient(resource: FhirPatient, now: Date): Mapped<PlannedPatient> {
  const mrn = resource.identifier
    ?.find((identifier) => identifier.type?.coding?.some((c) => c.code === 'MR'))
    ?.value?.trim();
  if (!mrn) return fail('no medical record number (an identifier with type MR)');
  if (mrn.length > 64) return fail('medical record number is longer than 64 characters');

  const nameEntry = resource.name?.find((n) => n.use === 'official') ?? resource.name?.[0];
  const name = (nameEntry?.text || [...(nameEntry?.given ?? []), nameEntry?.family ?? ''].join(' '))
    .replace(/\s+/g, ' ')
    .trim();
  if (!name) return fail('no name');
  if (name.length > 200) return fail('name is longer than 200 characters');

  if (!resource.birthDate) return fail('no birthDate, so the age is unknown');
  const age = ageOn(resource.birthDate, now);
  if (age === null) return fail('birthDate is not a valid date');
  if (age < 0 || age > 130) return fail('birthDate gives an impossible age');

  const phones = resource.telecom?.filter((t) => t.system === 'phone' && t.value?.trim()) ?? [];
  const phone = (phones.find((t) => t.use === 'mobile') ?? phones[0])?.value?.trim().slice(0, 30) ?? null;

  const sex = resource.gender === 'male' ? Sex.MALE : resource.gender === 'female' ? Sex.FEMALE : Sex.OTHER;
  return ok({ mrn, name, age, sex, phone, conditions: [], encounters: [], vitals: [] });
}

/** Age in whole years. FHIR allows partial dates ("1958", "1958-04"); the missing parts count as the 1st. */
export function ageOn(birthDate: string, now: Date): number | null {
  const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(birthDate);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2] ?? 1);
  const day = Number(match[3] ?? 1);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const birthdayNotYet =
    now.getUTCMonth() + 1 < month || (now.getUTCMonth() + 1 === month && now.getUTCDate() < day);
  return now.getUTCFullYear() - year - (birthdayNotYet ? 1 : 0);
}

// ─── Condition ───────────────────────────────────────────

export function mapCondition(resource: FhirCondition): Mapped<string> {
  const clinical = resource.clinicalStatus?.coding?.[0]?.code;
  if (clinical && !ACTIVE_CLINICAL_STATUS.has(clinical)) {
    return fail(`clinical status is "${clinical}"; only active conditions are imported`);
  }
  const verification = resource.verificationStatus?.coding?.[0]?.code;
  if (verification === 'refuted' || verification === 'entered-in-error') {
    return fail(`verification status is "${verification}"`);
  }

  for (const coding of resource.code?.coding ?? []) {
    if (!coding.code) continue;
    if (coding.system === SYSTEM.SNOMED && SNOMED_CONDITIONS[coding.code]) {
      return ok(SNOMED_CONDITIONS[coding.code]);
    }
    const category = coding.code.slice(0, 3).toUpperCase();
    if (SYSTEM.ICD10.some((system) => system === coding.system) && ICD10_CONDITIONS[category]) {
      return ok(ICD10_CONDITIONS[category]);
    }
  }
  return fail('condition code (SNOMED CT or ICD-10) is not in the supported list');
}

// ─── Encounter ───────────────────────────────────────────

export function mapEncounter(resource: FhirEncounter, externalId: string, now: Date): Mapped<PlannedEncounter> {
  if (resource.status && SKIPPED_ENCOUNTER_STATUS.has(resource.status)) {
    return fail(`status is "${resource.status}"; only encounters that took place are imported`);
  }

  const classCode = resource.class?.code;
  const type = classCode ? ENCOUNTER_CLASSES[classCode] : undefined;
  if (!type) return fail(`encounter class "${classCode ?? '(none)'}" is not supported`);

  const admittedAt = parseDate(resource.period?.start);
  if (!admittedAt) return fail('period.start is missing or not a valid date');
  if (admittedAt.getTime() > now.getTime() + FUTURE_TOLERANCE_MS) return fail('period.start is in the future');

  let dischargedAt: Date | null = null;
  if (resource.period?.end) {
    dischargedAt = parseDate(resource.period.end);
    if (!dischargedAt) return fail('period.end is not a valid date');
    if (dischargedAt < admittedAt) return fail('period.end is before period.start');
  }
  return ok({ externalId, type, admittedAt, dischargedAt });
}

// ─── Observation ─────────────────────────────────────────

export function mapObservation(resource: FhirObservation, externalId: string, now: Date): Mapped<PlannedVital>[] {
  if (!resource.status || !IMPORTED_OBSERVATION_STATUS.has(resource.status)) {
    return [fail(`status is "${resource.status ?? '(none)'}"; only final, amended or corrected results are imported`)];
  }

  const recordedAt = parseDate(resource.effectiveDateTime ?? resource.effectivePeriod?.start ?? resource.issued);
  if (!recordedAt) return [fail('no valid effectiveDateTime, effectivePeriod.start or issued date')];
  if (recordedAt.getTime() > now.getTime() + FUTURE_TOLERANCE_MS) return [fail('the observation date is in the future')];

  const codes = loincCodes(resource.code?.coding);

  if (codes.includes(LOINC_BP_PANEL)) {
    const parts = (resource.component ?? []).flatMap((component) => {
      const type = loincCodes(component.code?.coding)
        .map((code) => LOINC_VITALS[code])
        .find(Boolean);
      return type ? [toVital(type, component.valueQuantity, `${externalId}#${type}`, recordedAt)] : [];
    });
    return parts.length > 0 ? parts : [fail('blood pressure panel has no systolic or diastolic component')];
  }

  const type = codes.map((code) => LOINC_VITALS[code]).find(Boolean);
  if (!type) return [fail('LOINC code is not a supported vital sign')];
  return [toVital(type, resource.valueQuantity, externalId, recordedAt)];
}

function loincCodes(coding: { system?: string; code?: string }[] | undefined): string[] {
  return (coding ?? []).filter((c) => c.system === SYSTEM.LOINC && c.code).map((c) => c.code as string);
}

/** Converts to CareSignal's unit and checks the result is a value a real patient could have. */
export function toVital(
  type: VitalType,
  quantity: FhirQuantity | undefined,
  externalId: string,
  recordedAt: Date,
): Mapped<PlannedVital> {
  if (typeof quantity?.value !== 'number' || !Number.isFinite(quantity.value)) {
    return fail(`${type}: valueQuantity.value is missing`);
  }
  const conversions = UNIT_CONVERSIONS[type];
  // Prefer the UCUM code (machine-readable); fall back to the display unit.
  const convert = (quantity.code && conversions[quantity.code]) || (quantity.unit && conversions[quantity.unit]);
  if (!convert) return fail(`${type}: unit "${quantity.code ?? quantity.unit ?? '(none)'}" is not supported`);

  const value = Math.round(convert(quantity.value) * 10) / 10;
  const [min, max] = PLAUSIBLE_RANGE[type];
  if (value < min || value > max) return fail(`${type}: value ${value} is outside the plausible range ${min}-${max}`);

  return ok({ externalId, type, value, unit: VITAL_UNITS[type], recordedAt });
}

function parseDate(value: string | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}
