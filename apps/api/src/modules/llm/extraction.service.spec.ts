import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ExtractionService, parseExtraction } from './extraction.service';
import type { LlmProvider, LlmRequest } from './llm-provider';
import { extractFromNote, MockLlmProvider } from './providers/mock-llm.provider';

const valid = {
  diagnoses: ['COPD exacerbation'],
  medications: [{ name: 'Tiotropium', dose: '18 mcg', frequency: 'once daily' }],
  vitals: [{ type: 'SPO2', value: 89, unit: '%' }],
  followUpDate: '2026-12-10',
  redFlags: ['lives alone'],
  confidence: 0.85,
};

/** A fake provider that returns the given answers in order and remembers every prompt. */
function scriptedProvider(...answers: string[]): LlmProvider & { prompts: LlmRequest[] } {
  const prompts: LlmRequest[] = [];
  return {
    model: 'fake-model',
    prompts,
    completeJson: async (request) => {
      prompts.push(request);
      return answers[prompts.length - 1] ?? answers[answers.length - 1];
    },
    chat: notUsedHere,
  };
}

/** Extraction never uses tool calling. */
const notUsedHere = () => Promise.reject(new Error('chat() is not used by extraction'));

describe('parseExtraction', () => {
  it('accepts valid output', () => {
    expect(parseExtraction(JSON.stringify(valid))).toEqual({ ok: true, data: valid });
  });

  it('strips ```json fences', () => {
    expect(parseExtraction('```json\n' + JSON.stringify(valid) + '\n```').ok).toBe(true);
  });

  it('rejects text that is not JSON', () => {
    expect(parseExtraction('Sure! Here is the data you asked for')).toEqual({
      ok: false,
      error: 'The answer was not valid JSON.',
    });
  });

  it('rejects an implausible vital value and says why', () => {
    const result = parseExtraction(JSON.stringify({ ...valid, vitals: [{ type: 'SPO2', value: 890, unit: '%' }] }));
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toContain('plausible range');
  });

  it('rejects an unknown vital type and a badly formatted date', () => {
    const result = parseExtraction(
      JSON.stringify({ ...valid, vitals: [{ type: 'PULSE', value: 80, unit: 'bpm' }], followUpDate: '10/12/2026' }),
    );
    expect(result.ok).toBe(false);
  });
});

describe('ExtractionService', () => {
  it('returns the data after one call when the first answer is valid', async () => {
    const llm = scriptedProvider(JSON.stringify(valid));
    const result = await new ExtractionService(llm).extract('note text');

    expect(result).toMatchObject({ ok: true, attempts: 1, model: 'fake-model' });
    expect(llm.prompts).toHaveLength(1);
  });

  it('retries once with the validation error in the prompt, then succeeds', async () => {
    const llm = scriptedProvider('{"diagnoses": "oops"}', JSON.stringify(valid));
    const result = await new ExtractionService(llm).extract('note text');

    expect(result).toMatchObject({ ok: true, attempts: 2 });
    expect(llm.prompts[1].user).toContain('Your previous answer was invalid');
    expect(llm.prompts[1].user).toContain('{"diagnoses": "oops"}');
    expect(llm.prompts[1].user).toContain('diagnoses');
  });

  it('gives up after two invalid answers (the note goes to NEEDS_REVIEW)', async () => {
    const llm = scriptedProvider('not json', 'still not json');
    const result = await new ExtractionService(llm).extract('note text');

    expect(result).toMatchObject({ ok: false, attempts: 2, lastOutput: 'still not json' });
    expect(llm.prompts).toHaveLength(2);
  });

  it('lets technical errors bubble up so the queue can retry the job', async () => {
    const llm: LlmProvider = {
      model: 'x',
      completeJson: () => Promise.reject(new Error('ETIMEDOUT')),
      chat: notUsedHere,
    };
    await expect(new ExtractionService(llm).extract('note')).rejects.toThrow('ETIMEDOUT');
  });
});

describe('MockLlmProvider', () => {
  const sample = readFileSync(path.join(__dirname, '../../../prisma/seed/notes/01-copd-exacerbation.txt'), 'utf8')
    .replace('{{FOLLOWUP_DATE}}', '10 Dec 2026');

  it('extracts vitals, medications, follow-up date and red flags from a sample note', () => {
    const data = extractFromNote(sample);

    expect(data.vitals).toEqual(
      expect.arrayContaining([
        { type: 'SPO2', value: 89, unit: '%' },
        { type: 'SYSTOLIC_BP', value: 148, unit: 'mmHg' },
        { type: 'HEART_RATE', value: 98, unit: 'bpm' },
      ]),
    );
    expect(data.medications).toContainEqual({ name: 'Tiotropium', dose: '18 mcg', frequency: 'inhaled once daily' });
    expect(data.followUpDate).toBe('2026-12-10');
    expect(data.redFlags).toContain('New home oxygen requirement');
  });

  it('produces output that passes the real schema for every sample note', async () => {
    const dir = path.join(__dirname, '../../../prisma/seed/notes');
    const files = ['01-copd-exacerbation.txt', '02-heart-failure.txt', '07-hyperglycemia.txt', '11-appendectomy.txt'];
    const service = new ExtractionService(new MockLlmProvider());

    for (const file of files) {
      const note = readFileSync(path.join(dir, file), 'utf8').replace('{{FOLLOWUP_DATE}}', '05 Jan 2027');
      const result = await service.extract(note);
      expect(result).toMatchObject({ ok: true, attempts: 1 });
    }
  });
});
