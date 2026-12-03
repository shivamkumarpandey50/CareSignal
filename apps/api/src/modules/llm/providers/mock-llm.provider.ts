import type { Extraction } from '../extraction.schema';
import { noteFromPrompt } from '../extraction.prompts';
import type { ChatRequest, ChatResult, LlmProvider, LlmRequest } from '../llm-provider';
import { mockAssistantStep } from './mock-assistant';

/** Put one of these in a note to test the failure paths without a real model. */
export const MOCK_ALWAYS_INVALID = '[[MOCK_INVALID]]';
export const MOCK_INVALID_ONCE = '[[MOCK_INVALID_ONCE]]';

const MONTHS: Record<string, string> = {
  jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
  jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
};

/**
 * Offline stand-in for a real LLM: reads the note with regular expressions and returns
 * JSON in the same shape a model would. Deterministic, free, and needs no API key,
 * so tests and demos work anywhere. It is good enough for our sample notes, not for real notes.
 */
export class MockLlmProvider implements LlmProvider {
  readonly model = 'mock-extractor-v1';

  async completeJson(request: LlmRequest): Promise<string> {
    const note = noteFromPrompt(request.user);
    const isRetry = request.user.includes('Your previous answer was invalid');

    if (note.includes(MOCK_ALWAYS_INVALID) || (note.includes(MOCK_INVALID_ONCE) && !isRetry)) {
      // Valid JSON, wrong shape: exercises schema validation, not just JSON parsing.
      return JSON.stringify({ diagnoses: 'not a list', confidence: 7 });
    }
    return JSON.stringify(extractFromNote(note));
  }

  /** Tool calling without a model: picks tools by keywords (see mock-assistant.ts). */
  async chat(request: ChatRequest): Promise<ChatResult> {
    return mockAssistantStep(request);
  }
}

export function extractFromNote(note: string): Extraction {
  return {
    diagnoses: sentences(section(note, 'Diagnosis')),
    medications: listItems(section(note, 'Discharge medications')).map(parseMedication),
    vitals: parseVitals(section(note, 'Vitals at discharge')),
    followUpDate: parseDate(section(note, 'Follow-up')),
    redFlags: sentences(section(note, 'Concerns')),
    confidence: 0.9,
  };
}

/** Text after "Heading:" up to the next blank line. */
function section(note: string, heading: string): string {
  const match = new RegExp(`${heading}:([\\s\\S]*?)(?:\\n\\s*\\n|$)`, 'i').exec(note);
  return match ? match[1].trim() : '';
}

function sentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/\.\s+|\.$/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function listItems(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('- '))
    .map((line) => line.slice(2).trim());
}

/** "Furosemide 40 mg twice daily" -> name "Furosemide", dose "40 mg", frequency "twice daily". */
function parseMedication(line: string): Extraction['medications'][number] {
  const dose = /\d[\d./]*\s*(?:mg|mcg|g|units|ml|L\/min)\b/i.exec(line);
  if (!dose) return { name: line, dose: null, frequency: null };
  const name = line.slice(0, dose.index).trim() || line;
  const frequency = line.slice(dose.index + dose[0].length).trim() || null;
  return { name, dose: dose[0], frequency };
}

function parseVitals(text: string): Extraction['vitals'] {
  const vitals: Extraction['vitals'] = [];
  const number = (pattern: RegExp) => {
    const match = pattern.exec(text);
    return match ? Number(match[1]) : null;
  };

  const spo2 = number(/SpO2\s+(\d+)%/i);
  if (spo2 !== null) vitals.push({ type: 'SPO2', value: spo2, unit: '%' });

  const bp = /BP\s+(\d+)\/(\d+)/i.exec(text);
  if (bp) {
    vitals.push({ type: 'SYSTOLIC_BP', value: Number(bp[1]), unit: 'mmHg' });
    vitals.push({ type: 'DIASTOLIC_BP', value: Number(bp[2]), unit: 'mmHg' });
  }

  const hr = number(/HR\s+(\d+)/i);
  if (hr !== null) vitals.push({ type: 'HEART_RATE', value: hr, unit: 'bpm' });

  const rr = number(/RR\s+(\d+)/i);
  if (rr !== null) vitals.push({ type: 'RESPIRATORY_RATE', value: rr, unit: 'breaths/min' });

  const temp = number(/Temp\s+([\d.]+)/i);
  if (temp !== null) vitals.push({ type: 'TEMPERATURE', value: temp, unit: 'C' });

  const glucose = number(/glucose\s+(\d+)\s*mg\/dL/i);
  if (glucose !== null) vitals.push({ type: 'BLOOD_GLUCOSE', value: glucose, unit: 'mg/dL' });

  return vitals;
}

/** "10 Dec 2026" -> "2026-12-10". Parsed by hand so the server's timezone cannot shift the day. */
function parseDate(text: string): string | null {
  const match = /(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})/.exec(text);
  if (!match) return null;
  const month = MONTHS[match[2].toLowerCase()];
  return month ? `${match[3]}-${month}-${match[1].padStart(2, '0')}` : null;
}
