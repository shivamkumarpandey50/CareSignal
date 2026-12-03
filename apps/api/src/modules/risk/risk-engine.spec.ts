import { RiskTier } from '../../generated/prisma/enums';
import { calculateRisk, tierForScore } from './risk-engine';
import { RISK_CONFIG, type RiskConfig } from './risk.config';
import type { RiskFactorCode, RiskInput } from './risk.types';

// These tests are the specification of the risk engine (M4).
// They all fail until calculateRisk and tierForScore are written.

/** A healthy patient: no factor applies. Each test changes only what it needs. */
function input(overrides: Partial<RiskInput> = {}): RiskInput {
  return {
    age: 40,
    conditions: [],
    latestVitals: {},
    admissionsLast30Days: 0,
    overdueFollowUps: 0,
    redFlags: [],
    ...overrides,
  };
}

const codes = (overrides: Partial<RiskInput>) => calculateRisk(input(overrides)).factors.map((f) => f.code);

describe('tierForScore', () => {
  it.each([
    [0, RiskTier.LOW],
    [3, RiskTier.LOW],
    [4, RiskTier.MEDIUM],
    [6, RiskTier.MEDIUM],
    [7, RiskTier.HIGH],
    [25, RiskTier.HIGH],
  ])('score %i is %s', (score, tier) => {
    expect(tierForScore(score)).toBe(tier);
  });

  it('uses the tier limits from the config', () => {
    const config: RiskConfig = { ...RISK_CONFIG, tiers: { mediumFrom: 2, highFrom: 3 } };
    expect(tierForScore(1, config)).toBe(RiskTier.LOW);
    expect(tierForScore(2, config)).toBe(RiskTier.MEDIUM);
    expect(tierForScore(3, config)).toBe(RiskTier.HIGH);
  });
});

describe('calculateRisk', () => {
  describe('no risk', () => {
    it('gives a healthy patient with no measurements score 0, LOW, no factors', () => {
      expect(calculateRisk(input())).toEqual({ score: 0, tier: RiskTier.LOW, factors: [] });
    });

    it('adds nothing for normal vitals', () => {
      const result = calculateRisk(
        input({
          latestVitals: {
            SPO2: 97,
            RESPIRATORY_RATE: 16,
            SYSTOLIC_BP: 120,
            DIASTOLIC_BP: 80,
            HEART_RATE: 72,
            TEMPERATURE: 36.8,
            BLOOD_GLUCOSE: 110,
          },
        }),
      );
      expect(result.factors).toEqual([]);
      expect(result.score).toBe(0);
    });
  });

  describe('vitals', () => {
    it.each<[string, RiskInput['latestVitals'], RiskFactorCode, number, string]>([
      ['low oxygen', { SPO2: 89 }, 'LOW_SPO2', 3, '89'],
      ['fast breathing', { RESPIRATORY_RATE: 22 }, 'HIGH_RESPIRATORY_RATE', 2, '22'],
      ['low blood pressure', { SYSTOLIC_BP: 95 }, 'LOW_SYSTOLIC_BP', 2, '95'],
      ['very high blood pressure', { SYSTOLIC_BP: 185 }, 'HIGH_SYSTOLIC_BP', 1, '185'],
      ['fast heart rate', { HEART_RATE: 110 }, 'HIGH_HEART_RATE', 1, '110'],
      ['fever', { TEMPERATURE: 38.4 }, 'FEVER', 1, '38.4'],
      ['high blood sugar', { BLOOD_GLUCOSE: 300 }, 'HIGH_BLOOD_GLUCOSE', 1, '300'],
    ])('%s adds %s', (_name, latestVitals, code, weight, value) => {
      const result = calculateRisk(input({ latestVitals }));
      expect(result.factors).toEqual([{ code, weight, detail: expect.stringContaining(value) }]);
      expect(result.score).toBe(weight);
    });

    // Exactly on the limit, on the safe side: no factor. These catch "<" written as "<=".
    it.each<[string, RiskInput['latestVitals']]>([
      ['SpO2 92', { SPO2: 92 }],
      ['respiratory rate 21', { RESPIRATORY_RATE: 21 }],
      ['systolic BP 100', { SYSTOLIC_BP: 100 }],
      ['systolic BP 179', { SYSTOLIC_BP: 179 }],
      ['heart rate 100', { HEART_RATE: 100 }],
      ['temperature 37.9', { TEMPERATURE: 37.9 }],
      ['blood glucose 249', { BLOOD_GLUCOSE: 249 }],
    ])('%s is still normal', (_name, latestVitals) => {
      expect(calculateRisk(input({ latestVitals })).factors).toEqual([]);
    });

    it('ignores a vital that was not measured, even if the key is present', () => {
      expect(calculateRisk(input({ latestVitals: { SPO2: undefined } })).factors).toEqual([]);
    });
  });

  describe('age', () => {
    it.each<[number, RiskFactorCode[]]>([
      [64, []],
      [65, ['AGE_65_PLUS']],
      [74, ['AGE_65_PLUS']],
      [75, ['AGE_75_PLUS']], // only the higher age factor, never both
      [90, ['AGE_75_PLUS']],
    ])('age %i gives %j', (age, expected) => {
      expect(codes({ age })).toEqual(expected);
    });

    it('puts the age in the detail', () => {
      expect(calculateRisk(input({ age: 78 })).factors[0]).toEqual({
        code: 'AGE_75_PLUS',
        weight: 2,
        detail: expect.stringContaining('78'),
      });
    });
  });

  describe('conditions', () => {
    it('adds nothing for one condition', () => {
      expect(codes({ conditions: ['CHF'] })).toEqual([]);
    });

    it('adds MULTIPLE_CONDITIONS for two different conditions', () => {
      expect(calculateRisk(input({ conditions: ['CHF', 'CKD'] })).factors).toEqual([
        { code: 'MULTIPLE_CONDITIONS', weight: 1, detail: expect.any(String) },
      ]);
    });

    it('counts a repeated condition only once', () => {
      expect(codes({ conditions: ['CHF', 'CHF'] })).toEqual([]);
    });
  });

  describe('admissions and follow-ups', () => {
    it.each<[number, RiskFactorCode[]]>([
      [0, []],
      [1, ['RECENT_ADMISSION']],
      [2, ['REPEATED_ADMISSIONS']],
      [4, ['REPEATED_ADMISSIONS']], // only the higher factor, never both
    ])('%i admissions in 30 days gives %j', (admissionsLast30Days, expected) => {
      expect(codes({ admissionsLast30Days })).toEqual(expected);
    });

    it('adds OVERDUE_FOLLOW_UP once, however many follow-ups are overdue', () => {
      const result = calculateRisk(input({ overdueFollowUps: 3 }));
      expect(result.factors).toEqual([{ code: 'OVERDUE_FOLLOW_UP', weight: 2, detail: expect.stringContaining('3') }]);
      expect(result.score).toBe(2);
    });
  });

  describe('red flags from the note', () => {
    it('adds the weight once per flag', () => {
      const result = calculateRisk(input({ redFlags: ['Lives alone'] }));
      expect(result.factors).toEqual([
        { code: 'RED_FLAGS', weight: 1, detail: expect.stringContaining('Lives alone') },
      ]);
    });

    it('counts at most maxRedFlags flags', () => {
      const result = calculateRisk(input({ redFlags: ['Lives alone', 'Low oxygen', 'Missed doses', 'Fall risk'] }));
      expect(result.factors).toEqual([{ code: 'RED_FLAGS', weight: 2, detail: expect.any(String) }]);
      expect(result.score).toBe(2);
    });
  });

  describe('the full result', () => {
    // The discharge note used in the notes e2e test, for an older patient.
    const sickPatient = input({
      age: 78,
      conditions: ['DIABETES_T2', 'CHF'],
      latestVitals: { SPO2: 90, SYSTOLIC_BP: 150, HEART_RATE: 101, RESPIRATORY_RATE: 22, TEMPERATURE: 37.8 },
      admissionsLast30Days: 1,
      overdueFollowUps: 1,
      redFlags: ['Low oxygen at discharge', 'Lives alone'],
    });

    it('sums the weights and picks HIGH', () => {
      const result = calculateRisk(sickPatient);
      expect(result.score).toBe(14);
      expect(result.tier).toBe(RiskTier.HIGH);
      expect(result.score).toBe(result.factors.reduce((sum, f) => sum + f.weight, 0));
    });

    it('sorts factors by weight (highest first), then by code', () => {
      expect(calculateRisk(sickPatient).factors.map((f) => [f.code, f.weight])).toEqual([
        ['LOW_SPO2', 3],
        ['AGE_75_PLUS', 2],
        ['HIGH_RESPIRATORY_RATE', 2],
        ['OVERDUE_FOLLOW_UP', 2],
        ['RED_FLAGS', 2],
        ['HIGH_HEART_RATE', 1],
        ['MULTIPLE_CONDITIONS', 1],
        ['RECENT_ADMISSION', 1],
      ]);
    });

    it('gives every factor a readable detail', () => {
      for (const factor of calculateRisk(sickPatient).factors) {
        expect(factor.detail.trim().length).toBeGreaterThan(0);
      }
    });

    it('picks MEDIUM for a middle score', () => {
      const result = calculateRisk(input({ age: 50, latestVitals: { SPO2: 91, HEART_RATE: 105 } }));
      expect(result.score).toBe(4);
      expect(result.tier).toBe(RiskTier.MEDIUM);
    });

    it('is pure: does not change the input and returns the same result every time', () => {
      const before = structuredClone(sickPatient);
      const first = calculateRisk(sickPatient);
      const second = calculateRisk(sickPatient);
      expect(sickPatient).toEqual(before);
      expect(second).toEqual(first);
    });
  });

  it('takes weights and limits from the config, not from hard-coded numbers', () => {
    const config: RiskConfig = {
      ...RISK_CONFIG,
      weights: { ...RISK_CONFIG.weights, LOW_SPO2: 10 },
      limits: { ...RISK_CONFIG.limits, spo2Below: 95 },
    };
    const result = calculateRisk(input({ latestVitals: { SPO2: 94 } }), config);
    expect(result.factors).toEqual([{ code: 'LOW_SPO2', weight: 10, detail: expect.stringContaining('94') }]);
    expect(result.tier).toBe(RiskTier.HIGH);
  });
});
