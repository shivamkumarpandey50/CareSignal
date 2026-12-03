import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { extractionSchema } from '../extraction.schema';
import { extractFromNote } from './mock-llm.provider';

// The offline demo depends on the mock reading every seed note correctly.
// This test runs the mock on all 15 synthetic templates and checks the output against
// the SAME Zod schema the pipeline uses, so a template change cannot silently break the demo.
const NOTES_DIR = path.resolve(__dirname, '../../../../prisma/seed/notes');

const fill = (template: string) =>
  template
    .replace(/\{\{NAME\}\}/g, 'Test Patient')
    .replace(/\{\{MRN\}\}/g, 'MRN-000000')
    .replace(/\{\{AGE\}\}/g, '70')
    .replace(/\{\{SEX\}\}/g, 'Female')
    .replace(/\{\{PHONE\}\}/g, '+91 00000 00000')
    .replace(/\{\{\w+_DATE\}\}/g, '10 Dec 2026');

const templates = readdirSync(NOTES_DIR).filter((file) => file.endsWith('.txt'));

describe('mock extractor on the seed notes', () => {
  it('finds all 15 templates', () => {
    expect(templates).toHaveLength(15);
  });

  it.each(templates)('%s gives schema-valid output with diagnoses, vitals and a follow-up date', (file) => {
    const note = fill(readFileSync(path.join(NOTES_DIR, file), 'utf8'));
    const result = extractionSchema.safeParse(extractFromNote(note));

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.diagnoses.length).toBeGreaterThan(0);
    expect(result.data.vitals.length).toBeGreaterThan(0);
    expect(result.data.followUpDate).toBe('2026-12-10');
  });
});

describe('extractFromNote details', () => {
  const note = `Diagnosis: Pneumonia. Type 2 diabetes.

Vitals at discharge: SpO2 90% on room air, BP 104/68 mmHg, HR 106 bpm, RR 23/min, Temp 38.2 C, glucose 260 mg/dL.

Discharge medications:
- Metformin 500 mg twice daily
- Home oxygen as needed

Concerns: Lives alone.

Follow-up: Clinic on 3 Jan 2027.`;

  it('splits blood pressure into systolic and diastolic, and reads every vital', () => {
    const { vitals } = extractFromNote(note);
    expect(vitals).toEqual(
      expect.arrayContaining([
        { type: 'SPO2', value: 90, unit: '%' },
        { type: 'SYSTOLIC_BP', value: 104, unit: 'mmHg' },
        { type: 'DIASTOLIC_BP', value: 68, unit: 'mmHg' },
        { type: 'HEART_RATE', value: 106, unit: 'bpm' },
        { type: 'RESPIRATORY_RATE', value: 23, unit: 'breaths/min' },
        { type: 'TEMPERATURE', value: 38.2, unit: 'C' },
        { type: 'BLOOD_GLUCOSE', value: 260, unit: 'mg/dL' },
      ]),
    );
  });

  it('separates medicine name, dose and frequency; keeps lines without a dose', () => {
    expect(extractFromNote(note).medications).toEqual([
      { name: 'Metformin', dose: '500 mg', frequency: 'twice daily' },
      { name: 'Home oxygen as needed', dose: null, frequency: null },
    ]);
  });

  it('parses the date by hand, so the server time zone cannot move the day', () => {
    expect(extractFromNote(note).followUpDate).toBe('2027-01-03');
    expect(extractFromNote('Diagnosis: x.').followUpDate).toBeNull();
  });
});
