import { EncounterType, Sex, VitalType } from '../../generated/prisma/enums';
import { SYSTEM } from './fhir-codes';
import { ageOn, mapCondition, mapEncounter, mapObservation, mapPatient, planImport, resolveReference } from './fhir-mapper';
import { bundleSchema, type FhirBundle } from './fhir.schema';
import { buildSampleBundle } from './sample-bundle';

const NOW = new Date('2026-12-03T10:00:00Z');

const patientResource = (overrides: Record<string, unknown> = {}) => ({
  resourceType: 'Patient' as const,
  id: 'p1',
  identifier: [{ type: { coding: [{ system: SYSTEM.IDENTIFIER_TYPE, code: 'MR' }] }, value: 'MRN-T1' }],
  name: [{ family: 'Tester', given: ['Tina'] }],
  gender: 'female',
  birthDate: '1960-12-04',
  ...overrides,
});

const bundle = (...resources: Record<string, unknown>[]): FhirBundle =>
  bundleSchema.parse({
    resourceType: 'Bundle',
    type: 'collection',
    entry: resources.map((resource) => ({ resource })),
  });

const quantity = (value: number, code: string) => ({ value, code, unit: code });
const loinc = (code: string) => ({ coding: [{ system: SYSTEM.LOINC, code }] });
const obs = (overrides: Record<string, unknown>) => ({
  resourceType: 'Observation' as const,
  id: 'o1',
  status: 'final',
  subject: { reference: 'Patient/p1' },
  effectiveDateTime: '2026-12-01T08:00:00Z',
  ...overrides,
});

describe('bundleSchema', () => {
  it('rejects something that is not a Bundle', () => {
    expect(bundleSchema.safeParse({ resourceType: 'Patient' }).success).toBe(false);
  });

  it('rejects a bundle type we do not import (e.g. a history bundle)', () => {
    const result = bundleSchema.safeParse({ resourceType: 'Bundle', type: 'history', entry: [{ resource: { resourceType: 'Patient' } }] });
    expect(result.success).toBe(false);
  });

  it('rejects an empty bundle and one with more than 1000 entries', () => {
    const entries = (n: number) => Array.from({ length: n }, () => ({ resource: { resourceType: 'Patient' } }));
    expect(bundleSchema.safeParse({ resourceType: 'Bundle', type: 'collection', entry: [] }).success).toBe(false);
    expect(bundleSchema.safeParse({ resourceType: 'Bundle', type: 'collection', entry: entries(1001) }).success).toBe(false);
    expect(bundleSchema.safeParse({ resourceType: 'Bundle', type: 'collection', entry: entries(1000) }).success).toBe(true);
  });

  it('keeps FHIR fields it does not know (meta, extension, ...)', () => {
    const parsed = bundleSchema.parse({
      resourceType: 'Bundle',
      type: 'collection',
      meta: { lastUpdated: '2026-12-01' },
      entry: [{ resource: { resourceType: 'Patient', extension: [] } }],
    });
    expect(parsed.entry[0].resource).toHaveProperty('extension');
  });
});

describe('ageOn', () => {
  it('counts whole years and knows whether the birthday has passed', () => {
    expect(ageOn('1960-12-03', NOW)).toBe(66); // birthday today
    expect(ageOn('1960-12-04', NOW)).toBe(65); // birthday tomorrow
  });

  it('accepts partial FHIR dates', () => {
    expect(ageOn('1960', NOW)).toBe(66);
    expect(ageOn('1960-06', NOW)).toBe(66);
  });

  it('returns null for something that is not a date', () => {
    expect(ageOn('03/12/1960', NOW)).toBeNull();
    expect(ageOn('1960-13-01', NOW)).toBeNull();
  });
});

describe('mapPatient', () => {
  it('maps MRN, name, age, sex and the mobile phone', () => {
    const result = mapPatient(
      patientResource({
        telecom: [
          { system: 'email', value: 'x@example.test' },
          { system: 'phone', value: '111', use: 'home' },
          { system: 'phone', value: '222', use: 'mobile' },
        ],
      }),
      NOW,
    );
    expect(result).toEqual({
      value: { mrn: 'MRN-T1', name: 'Tina Tester', age: 65, sex: Sex.FEMALE, phone: '222', conditions: [], encounters: [], vitals: [] },
    });
  });

  it('prefers the official name and its text', () => {
    const result = mapPatient(patientResource({ name: [{ use: 'nickname', text: 'Tee' }, { use: 'official', text: 'Tina  M. Tester' }] }), NOW);
    expect('value' in result && result.value.name).toBe('Tina M. Tester');
  });

  it('maps unknown or missing gender to OTHER', () => {
    for (const gender of ['unknown', 'other', undefined]) {
      const result = mapPatient(patientResource({ gender }), NOW);
      expect('value' in result && result.value.sex).toBe(Sex.OTHER);
    }
  });

  it.each([
    [{ identifier: [{ value: 'no-type' }] }, 'no medical record number'],
    [{ name: [] }, 'no name'],
    [{ birthDate: undefined }, 'no birthDate'],
    [{ birthDate: '2030-01-01' }, 'impossible age'],
  ])('refuses %j', (overrides, reason) => {
    const result = mapPatient(patientResource(overrides), NOW);
    expect('reason' in result && result.reason).toContain(reason);
  });
});

describe('mapCondition', () => {
  const condition = (coding: { system: string; code: string }[], status = 'active') => ({
    resourceType: 'Condition' as const,
    clinicalStatus: { coding: [{ system: SYSTEM.CONDITION_CLINICAL, code: status }] },
    code: { coding },
  });

  it('maps SNOMED CT codes', () => {
    expect(mapCondition(condition([{ system: SYSTEM.SNOMED, code: '44054006' }]))).toEqual({ value: 'DIABETES_T2' });
  });

  it('maps ICD-10 codes by their category, so E11.9 means type 2 diabetes', () => {
    expect(mapCondition(condition([{ system: 'http://hl7.org/fhir/sid/icd-10-cm', code: 'E11.9' }]))).toEqual({ value: 'DIABETES_T2' });
  });

  it('skips conditions that are not active', () => {
    expect(mapCondition(condition([{ system: SYSTEM.SNOMED, code: '44054006' }], 'resolved'))).toHaveProperty('reason');
  });

  it('skips codes it does not know instead of guessing', () => {
    expect(mapCondition(condition([{ system: SYSTEM.SNOMED, code: '22298006' }]))).toHaveProperty('reason');
    // A known code in the wrong code system is not trusted either.
    expect(mapCondition(condition([{ system: 'http://example.test/codes', code: '44054006' }]))).toHaveProperty('reason');
  });
});

describe('mapEncounter', () => {
  const encounter = (overrides: Record<string, unknown> = {}) => ({
    resourceType: 'Encounter' as const,
    status: 'finished',
    class: { code: 'IMP' },
    period: { start: '2026-11-20T10:00:00Z', end: '2026-11-25T10:00:00Z' },
    ...overrides,
  });

  it('maps class and period', () => {
    expect(mapEncounter(encounter({ class: { code: 'EMER' } }), 'fhir:Encounter/e1', NOW)).toEqual({
      value: {
        externalId: 'fhir:Encounter/e1',
        type: EncounterType.EMERGENCY,
        admittedAt: new Date('2026-11-20T10:00:00Z'),
        dischargedAt: new Date('2026-11-25T10:00:00Z'),
      },
    });
  });

  it.each([
    [{ status: 'cancelled' }, 'status'],
    [{ class: { code: 'XYZ' } }, 'class'],
    [{ period: {} }, 'period.start'],
    [{ period: { start: '2027-01-01' } }, 'future'],
    [{ period: { start: '2026-11-20', end: '2026-11-19' } }, 'before'],
  ])('refuses %j', (overrides, reason) => {
    const result = mapEncounter(encounter(overrides), 'x', NOW);
    expect('reason' in result && result.reason).toContain(reason);
  });
});

describe('mapObservation', () => {
  const values = (results: ReturnType<typeof mapObservation>) =>
    results.map((r) => ('value' in r ? [r.value.type, r.value.value, r.value.unit] : r.reason));

  it('maps a single vital by its LOINC code', () => {
    const results = mapObservation(obs({ code: loinc('59408-5'), valueQuantity: quantity(91, '%') }), 'id', NOW);
    expect(values(results)).toEqual([[VitalType.SPO2, 91, '%']]);
  });

  it('splits a blood pressure panel into systolic and diastolic, each with its own externalId', () => {
    const results = mapObservation(
      obs({
        code: loinc('85354-9'),
        component: [
          { code: loinc('8480-6'), valueQuantity: quantity(140, 'mm[Hg]') },
          { code: loinc('8462-4'), valueQuantity: quantity(90, 'mm[Hg]') },
        ],
      }),
      'fhir:Observation/bp',
      NOW,
    );
    expect(values(results)).toEqual([
      [VitalType.SYSTOLIC_BP, 140, 'mmHg'],
      [VitalType.DIASTOLIC_BP, 90, 'mmHg'],
    ]);
    expect(results.map((r) => 'value' in r && r.value.externalId)).toEqual([
      'fhir:Observation/bp#SYSTOLIC_BP',
      'fhir:Observation/bp#DIASTOLIC_BP',
    ]);
  });

  it('converts Fahrenheit to Celsius and mmol/L glucose to mg/dL', () => {
    expect(values(mapObservation(obs({ code: loinc('8310-5'), valueQuantity: quantity(100.4, '[degF]') }), 'a', NOW))).toEqual([
      [VitalType.TEMPERATURE, 38, 'C'],
    ]);
    expect(values(mapObservation(obs({ code: loinc('15074-8'), valueQuantity: quantity(10, 'mmol/L') }), 'b', NOW))).toEqual([
      [VitalType.BLOOD_GLUCOSE, 180, 'mg/dL'],
    ]);
  });

  it('refuses a unit it cannot convert, instead of storing a wrong number', () => {
    const [result] = mapObservation(obs({ code: loinc('8310-5'), valueQuantity: quantity(310, 'K') }), 'a', NOW);
    expect('reason' in result && result.reason).toContain('unit "K"');
  });

  it('refuses values outside the plausible range (a typo like SpO2 890)', () => {
    const [result] = mapObservation(obs({ code: loinc('59408-5'), valueQuantity: quantity(890, '%') }), 'a', NOW);
    expect('reason' in result && result.reason).toContain('plausible range');
  });

  it('only imports final results, and never ones dated in the future', () => {
    const base = { code: loinc('59408-5'), valueQuantity: quantity(95, '%') };
    expect(mapObservation(obs({ ...base, status: 'preliminary' }), 'a', NOW)[0]).toHaveProperty('reason');
    expect(mapObservation(obs({ ...base, effectiveDateTime: '2027-01-01' }), 'a', NOW)[0]).toHaveProperty('reason');
  });

  it('skips a LOINC code that is not a vital sign', () => {
    expect(mapObservation(obs({ code: loinc('2093-3'), valueQuantity: quantity(180, 'mg/dL') }), 'a', NOW)[0]).toHaveProperty('reason');
  });
});

describe('resolveReference', () => {
  const map = new Map([['Patient/p1', 'found']]);
  it.each(['Patient/p1', 'https://ehr.example.test/fhir/Patient/p1', 'Patient/p1/_history/3'])('resolves %s', (ref) => {
    expect(resolveReference(ref, map)).toBe('found');
  });
  it('does not resolve another patient', () => {
    expect(resolveReference('Patient/p2', map)).toBeUndefined();
  });
});

describe('planImport', () => {
  it('links resources to their patient, wherever the patient sits in the bundle', () => {
    const plan = planImport(
      bundle(
        obs({ code: loinc('8867-4'), valueQuantity: quantity(80, '/min') }), // before the Patient on purpose
        patientResource(),
      ),
      NOW,
    );
    expect(plan.skipped).toEqual([]);
    expect(plan.patients).toHaveLength(1);
    expect(plan.patients[0].vitals).toHaveLength(1);
  });

  it('reports resources it skips, with type, id and reason only (no patient data)', () => {
    const plan = planImport(
      bundle(patientResource(), { resourceType: 'AllergyIntolerance', id: 'a1' }, obs({ subject: { reference: 'Patient/other' }, code: loinc('8867-4') })),
      NOW,
    );
    expect(plan.skipped).toEqual([
      { resourceType: 'AllergyIntolerance', id: 'a1', reason: 'AllergyIntolerance resources are not imported' },
      { resourceType: 'Observation', id: 'o1', reason: 'subject does not point to a Patient in this bundle' },
    ]);
  });

  it('joins two Patient resources with the same MRN into one patient', () => {
    const plan = planImport(
      bundle(
        patientResource(),
        patientResource({ id: 'p1-copy' }),
        obs({ id: 'o2', subject: { reference: 'Patient/p1-copy' }, code: loinc('8867-4'), valueQuantity: quantity(80, '/min') }),
      ),
      NOW,
    );
    expect(plan.patients).toHaveLength(1);
    expect(plan.patients[0].vitals).toHaveLength(1);
    expect(plan.skipped[0].reason).toContain('same MRN');
  });

  it('skips the same observation sent twice in one bundle', () => {
    const vital = obs({ code: loinc('8867-4'), valueQuantity: quantity(80, '/min') });
    const plan = planImport(bundle(patientResource(), vital, vital), NOW);
    expect(plan.patients[0].vitals).toHaveLength(1);
    expect(plan.skipped[0].reason).toContain('duplicate');
  });

  it('lists each condition once, sorted', () => {
    const condition = (code: string) => ({
      resourceType: 'Condition',
      subject: { reference: 'Patient/p1' },
      code: { coding: [{ system: SYSTEM.SNOMED, code }] },
    });
    const plan = planImport(bundle(patientResource(), condition('44054006'), condition('13645005'), condition('44054006')), NOW);
    expect(plan.patients[0].conditions).toEqual(['COPD', 'DIABETES_T2']);
  });

  it('maps the sample bundle as documented', () => {
    const plan = planImport(bundleSchema.parse(buildSampleBundle(NOW)), NOW);

    expect(plan.patients.map((p) => [p.mrn, p.conditions, p.encounters.length, p.vitals.length])).toEqual([
      ['MRN-F0001', ['CHF', 'COPD'], 1, 5], // SpO2, systolic, diastolic, heart rate, temperature
      ['MRN-F0002', ['HYPERTENSION'], 1, 1],
    ]);
    const temperature = plan.patients[0].vitals.find((v) => v.type === VitalType.TEMPERATURE);
    expect(temperature?.value).toBe(38.3);
    expect(plan.patients[1].vitals[0].value).toBe(106.2);
    expect(plan.skipped.map((s) => s.id)).toEqual(['fhir-sample-obs-6', 'fhir-sample-med-1', 'fhir-sample-cond-4']);
  });
});
