import { fakerEN_IN as faker } from '@faker-js/faker';
import type { Prisma } from '../../src/generated/prisma/client';
import { EncounterType, Sex, VitalType } from '../../src/generated/prisma/enums';
import type { RiskProfile } from './notes/cases';

// Builds one synthetic patient with history: encounters, vitals and follow-ups.
// This file only builds plain objects; seed.ts writes them to the database.
// All dates are relative to "now", so demo questions like "missed follow-up this week" keep working.

export const CHRONIC_CONDITIONS = [
  'HYPERTENSION',
  'DIABETES_T2',
  'COPD',
  'CHF',
  'CKD',
  'CAD',
  'ASTHMA',
  'ATRIAL_FIBRILLATION',
  'HYPOTHYROIDISM',
];

const DAY_MS = 24 * 60 * 60 * 1000;
export const addDays = (date: Date, days: number): Date => new Date(date.getTime() + days * DAY_MS);

const int = (min: number, max: number) => faker.number.int({ min, max });
const chance = (probability: number) => faker.number.float({ min: 0, max: 1 }) < probability;

export interface PatientOptions {
  profile: RiskProfile;
  conditions?: string[];
  ageRange?: [number, number];
}

const DEFAULT_AGE: Record<RiskProfile, [number, number]> = {
  HIGH: [66, 90],
  MEDIUM: [45, 72],
  LOW: [20, 60],
};

const CONDITION_COUNT: Record<RiskProfile, [number, number]> = {
  HIGH: [2, 4],
  MEDIUM: [1, 2],
  LOW: [0, 1],
};

// Chance that a past-due follow-up was actually completed.
const FOLLOW_UP_COMPLETION_RATE: Record<RiskProfile, number> = {
  HIGH: 0.3,
  MEDIUM: 0.5,
  LOW: 0.85,
};

export function buildPatient(index: number, options: PatientOptions, now: Date): Prisma.PatientCreateInput {
  const { profile } = options;
  const sex = faker.helpers.arrayElement([Sex.MALE, Sex.FEMALE]);
  const [minAge, maxAge] = options.ageRange ?? DEFAULT_AGE[profile];
  const [minConditions, maxConditions] = CONDITION_COUNT[profile];
  const conditions =
    options.conditions ?? faker.helpers.arrayElements(CHRONIC_CONDITIONS, { min: minConditions, max: maxConditions });

  const encounters = buildEncounters(profile, now);
  const latest = encounters[encounters.length - 1];

  const vitals = encounters.flatMap((encounter) => {
    const isLatest = encounter === latest;
    // Older visits look healthier than the most recent one.
    const vitalsProfile: RiskProfile = isLatest ? profile : profile === 'HIGH' ? 'MEDIUM' : 'LOW';
    return buildVitals(vitalsProfile, encounter.dischargedAt ?? encounter.admittedAt, conditions.includes('DIABETES_T2'));
  });

  const followUps = encounters.map((encounter) => {
    const isLatest = encounter === latest;
    const discharged = encounter.dischargedAt ?? encounter.admittedAt;
    const dueDate = addDays(discharged, isLatest ? 7 : 14);
    const isPastDue = dueDate < now;
    const completed = isPastDue && chance(isLatest ? FOLLOW_UP_COMPLETION_RATE[profile] : 0.9);
    const completedAt = completed ? minDate(addDays(dueDate, int(0, 2)), now) : null;
    return { reason: 'Post-discharge review', dueDate, completedAt };
  });

  return {
    mrn: `MRN-${100001 + index}`,
    name: faker.person.fullName({ sex: sex === Sex.MALE ? 'male' : 'female' }),
    age: int(minAge, maxAge),
    sex,
    // Indian mobile numbers never start with 0, so this format can never belong to a real person.
    phone: `+91 00000 ${String(index + 1).padStart(5, '0')}`,
    conditions,
    encounters: { create: encounters },
    vitals: { create: vitals },
    followUps: { create: followUps },
  };
}

interface EncounterSeed {
  type: EncounterType;
  admittedAt: Date;
  dischargedAt: Date | null;
}

/** Returns encounters oldest-first. The last one is the recent discharge the note belongs to. */
function buildEncounters(profile: RiskProfile, now: Date): EncounterSeed[] {
  const latestDischarge = addDays(now, -int(1, 20));
  const latestAdmit = addDays(latestDischarge, -int(2, 7));
  const encounters: EncounterSeed[] = [
    { type: EncounterType.INPATIENT, admittedAt: latestAdmit, dischargedAt: latestDischarge },
  ];

  // High-risk patients were discharged recently before this stay: a readmission within 30 days.
  if (profile === 'HIGH') {
    const priorDischarge = addDays(latestAdmit, -int(10, 25));
    encounters.unshift({
      type: faker.helpers.arrayElement([EncounterType.INPATIENT, EncounterType.EMERGENCY]),
      admittedAt: addDays(priorDischarge, -int(1, 5)),
      dischargedAt: priorDischarge,
    });
  }

  // Older routine visits, months ago.
  const olderVisits = int(0, 2);
  for (let i = 0; i < olderVisits; i++) {
    const visit = addDays(now, -int(60, 330));
    encounters.unshift({ type: EncounterType.OUTPATIENT, admittedAt: visit, dischargedAt: visit });
  }

  return encounters.sort((a, b) => a.admittedAt.getTime() - b.admittedAt.getTime());
}

function buildVitals(profile: RiskProfile, recordedAt: Date, diabetic: boolean) {
  let spo2: number;
  let systolic: number;

  if (profile === 'HIGH') {
    // Make sure at least one clearly abnormal value (SpO2 < 92 or systolic > 160).
    spo2 = chance(0.7) ? int(86, 91) : int(92, 94);
    systolic = spo2 >= 92 || chance(0.5) ? int(162, 186) : int(135, 155);
  } else if (profile === 'MEDIUM') {
    spo2 = int(92, 95);
    systolic = int(138, 158);
  } else {
    spo2 = int(95, 99);
    systolic = int(108, 132);
  }

  const vitals: Array<{ type: VitalType; value: number; unit: string }> = [
    { type: VitalType.SPO2, value: spo2, unit: '%' },
    { type: VitalType.SYSTOLIC_BP, value: systolic, unit: 'mmHg' },
    { type: VitalType.DIASTOLIC_BP, value: systolic > 160 ? int(88, 102) : int(70, 90), unit: 'mmHg' },
    { type: VitalType.HEART_RATE, value: profile === 'HIGH' ? int(90, 112) : int(64, 92), unit: 'bpm' },
    { type: VitalType.RESPIRATORY_RATE, value: profile === 'HIGH' ? int(20, 26) : int(12, 18), unit: 'breaths/min' },
    {
      type: VitalType.TEMPERATURE,
      value: faker.number.float({ min: 36.4, max: profile === 'HIGH' ? 38.2 : 37.3, fractionDigits: 1 }),
      unit: 'C',
    },
  ];

  if (diabetic) {
    const glucose = { HIGH: int(220, 320), MEDIUM: int(160, 240), LOW: int(95, 140) }[profile];
    vitals.push({ type: VitalType.BLOOD_GLUCOSE, value: glucose, unit: 'mg/dL' });
  }

  return vitals.map((vital) => ({ ...vital, recordedAt }));
}

function minDate(a: Date, b: Date): Date {
  return a < b ? a : b;
}
