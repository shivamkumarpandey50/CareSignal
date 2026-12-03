import { SYSTEM } from './fhir-codes';
import type { FhirBundle } from './fhir.schema';

// A small, fully synthetic FHIR R4 transaction bundle, the shape an EHR export would have.
// Dates are relative to `now`, because the risk engine only counts the last 30 days.
// It also contains a few resources that are skipped on purpose, so the import report has something to show.

const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (now: Date, days: number) => new Date(now.getTime() - days * DAY_MS).toISOString();

const mrnIdentifier = (value: string) => ({
  type: { coding: [{ system: SYSTEM.IDENTIFIER_TYPE, code: 'MR' }] },
  system: 'urn:caresignal:synthetic-mrn',
  value,
});

const loinc = (code: string, display: string) => ({ coding: [{ system: SYSTEM.LOINC, code, display }], text: display });

const vitalSigns = [
  {
    system: 'http://terminology.hl7.org/CodeSystem/observation-category',
    code: 'vital-signs',
  },
];

function observation(id: string, patientRef: string, code: ReturnType<typeof loinc>, effective: string, extra: object) {
  return {
    fullUrl: `urn:uuid:${id}`,
    resource: {
      resourceType: 'Observation',
      id,
      status: 'final',
      category: [{ coding: vitalSigns }],
      code,
      subject: { reference: patientRef },
      effectiveDateTime: effective,
      ...extra,
    },
  };
}

export function buildSampleBundle(now: Date = new Date()): FhirBundle {
  const p1 = 'urn:uuid:6f1d2c3a-0001-4a7e-9b1a-5ca1ab1e0001';
  const p2 = 'urn:uuid:6f1d2c3a-0002-4a7e-9b1a-5ca1ab1e0002';
  const discharged = daysAgo(now, 3);

  return {
    resourceType: 'Bundle',
    id: 'caresignal-sample',
    type: 'transaction',
    entry: [
      // Patient 1: COPD + heart failure, discharged 3 days ago, worrying vitals -> expected HIGH.
      {
        fullUrl: p1,
        resource: {
          resourceType: 'Patient',
          id: 'fhir-sample-1',
          identifier: [mrnIdentifier('MRN-F0001')],
          name: [{ use: 'official', family: 'Demo', given: ['Ravi'] }],
          gender: 'male',
          birthDate: '1952-06-14',
          telecom: [{ system: 'phone', value: '+91-90000-00001', use: 'mobile' }],
        },
      },
      {
        fullUrl: 'urn:uuid:cond-0001',
        resource: {
          resourceType: 'Condition',
          id: 'fhir-sample-cond-1',
          clinicalStatus: { coding: [{ system: SYSTEM.CONDITION_CLINICAL, code: 'active' }] },
          code: { coding: [{ system: SYSTEM.SNOMED, code: '13645005', display: 'Chronic obstructive lung disease' }] },
          subject: { reference: p1 },
        },
      },
      {
        fullUrl: 'urn:uuid:cond-0002',
        resource: {
          resourceType: 'Condition',
          id: 'fhir-sample-cond-2',
          clinicalStatus: { coding: [{ system: SYSTEM.CONDITION_CLINICAL, code: 'active' }] },
          code: { coding: [{ system: 'http://hl7.org/fhir/sid/icd-10-cm', code: 'I50.9', display: 'Heart failure' }] },
          subject: { reference: p1 },
        },
      },
      {
        fullUrl: 'urn:uuid:enc-0001',
        resource: {
          resourceType: 'Encounter',
          id: 'fhir-sample-enc-1',
          status: 'finished',
          class: { system: SYSTEM.ENCOUNTER_CLASS, code: 'IMP', display: 'inpatient encounter' },
          subject: { reference: p1 },
          period: { start: daysAgo(now, 8), end: discharged },
        },
      },
      observation('fhir-sample-obs-1', p1, loinc('59408-5', 'Oxygen saturation by pulse oximetry'), discharged, {
        valueQuantity: { value: 89, unit: '%', system: 'http://unitsofmeasure.org', code: '%' },
      }),
      observation('fhir-sample-obs-2', p1, loinc('85354-9', 'Blood pressure panel'), discharged, {
        component: [
          {
            code: loinc('8480-6', 'Systolic blood pressure'),
            valueQuantity: { value: 158, unit: 'mmHg', system: 'http://unitsofmeasure.org', code: 'mm[Hg]' },
          },
          {
            code: loinc('8462-4', 'Diastolic blood pressure'),
            valueQuantity: { value: 96, unit: 'mmHg', system: 'http://unitsofmeasure.org', code: 'mm[Hg]' },
          },
        ],
      }),
      observation('fhir-sample-obs-3', p1, loinc('8867-4', 'Heart rate'), discharged, {
        valueQuantity: { value: 112, unit: 'beats/minute', system: 'http://unitsofmeasure.org', code: '/min' },
      }),
      // Fahrenheit on purpose: stored as 38.3 C.
      observation('fhir-sample-obs-4', p1, loinc('8310-5', 'Body temperature'), discharged, {
        valueQuantity: { value: 100.9, unit: 'degF', system: 'http://unitsofmeasure.org', code: '[degF]' },
      }),

      // Patient 2: hypertension, a routine clinic visit, normal-ish values -> expected LOW.
      {
        fullUrl: p2,
        resource: {
          resourceType: 'Patient',
          id: 'fhir-sample-2',
          identifier: [mrnIdentifier('MRN-F0002')],
          name: [{ use: 'official', family: 'Example', given: ['Lata'] }],
          gender: 'female',
          birthDate: '1979-02-03',
        },
      },
      {
        fullUrl: 'urn:uuid:cond-0003',
        resource: {
          resourceType: 'Condition',
          id: 'fhir-sample-cond-3',
          clinicalStatus: { coding: [{ system: SYSTEM.CONDITION_CLINICAL, code: 'active' }] },
          code: { coding: [{ system: 'http://hl7.org/fhir/sid/icd-10-cm', code: 'I10', display: 'Essential hypertension' }] },
          subject: { reference: p2 },
        },
      },
      {
        fullUrl: 'urn:uuid:enc-0002',
        resource: {
          resourceType: 'Encounter',
          id: 'fhir-sample-enc-2',
          status: 'finished',
          class: { system: SYSTEM.ENCOUNTER_CLASS, code: 'AMB', display: 'ambulatory' },
          subject: { reference: p2 },
          period: { start: daysAgo(now, 5), end: daysAgo(now, 5) },
        },
      },
      // mmol/L on purpose: stored as 106.2 mg/dL.
      observation('fhir-sample-obs-5', p2, loinc('15074-8', 'Glucose [Moles/volume] in Blood'), daysAgo(now, 5), {
        valueQuantity: { value: 5.9, unit: 'mmol/L', system: 'http://unitsofmeasure.org', code: 'mmol/L' },
      }),

      // Skipped on purpose, to show the report:
      // a lab result we do not use, ...
      observation('fhir-sample-obs-6', p2, loinc('2093-3', 'Cholesterol [Mass/volume] in Serum or Plasma'), daysAgo(now, 5), {
        valueQuantity: { value: 182, unit: 'mg/dL', system: 'http://unitsofmeasure.org', code: 'mg/dL' },
      }),
      // ... a resource type we do not import, ...
      {
        fullUrl: 'urn:uuid:med-0001',
        resource: {
          resourceType: 'MedicationRequest',
          id: 'fhir-sample-med-1',
          status: 'active',
          intent: 'order',
          subject: { reference: p2 },
        },
      },
      // ... and a condition that is no longer active.
      {
        fullUrl: 'urn:uuid:cond-0004',
        resource: {
          resourceType: 'Condition',
          id: 'fhir-sample-cond-4',
          clinicalStatus: { coding: [{ system: SYSTEM.CONDITION_CLINICAL, code: 'resolved' }] },
          code: { coding: [{ system: SYSTEM.SNOMED, code: '195967001', display: 'Asthma' }] },
          subject: { reference: p2 },
        },
      },
    ],
  };
}
