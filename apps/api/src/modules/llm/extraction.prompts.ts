import { EXTRACTION_JSON_SCHEMA, VITAL_UNITS } from './extraction.schema';

const unitList = Object.entries(VITAL_UNITS)
  .map(([type, unit]) => `${type} in ${unit}`)
  .join(', ');

export const EXTRACTION_SYSTEM_PROMPT = `You extract structured clinical data from hospital discharge notes.

Rules:
- Use only facts written in the note. Never guess or add medical knowledge.
- If something is not in the note, use an empty list or null.
- Patient identifiers were replaced with tokens like [PATIENT_NAME_1]. Do not guess them and do not copy them into the output.
- vitals: the values recorded at discharge. Allowed types and units: ${unitList}. Split blood pressure "148/90" into SYSTOLIC_BP 148 and DIASTOLIC_BP 90.
- followUpDate: the date of the first follow-up appointment as YYYY-MM-DD, or null.
- redFlags: short phrases for warning signs and risk concerns written in the note (for example "readmission within 30 days", "new home oxygen", "missed medication doses", "lives alone").
- confidence: a number from 0 to 1 for how complete and correct your extraction is.

Return ONLY one JSON object, with no extra text, that matches this JSON Schema:
${EXTRACTION_JSON_SCHEMA}`;

const NOTE_START = '<<<NOTE';
const NOTE_END = 'NOTE>>>';

export function buildExtractionPrompt(maskedNote: string): string {
  return `Extract the data from this discharge note.\n${NOTE_START}\n${maskedNote}\n${NOTE_END}`;
}

/** Second attempt: show the model its own output and exactly what was wrong with it. */
export function buildRetryPrompt(maskedNote: string, previousOutput: string, validationError: string): string {
  return `${buildExtractionPrompt(maskedNote)}

Your previous answer was invalid.
Previous answer:
${previousOutput.slice(0, 4000)}

Problems found:
${validationError}

Return a corrected JSON object only.`;
}

/** Used by the mock provider to read the note back out of a prompt. */
export function noteFromPrompt(prompt: string): string {
  const start = prompt.indexOf(NOTE_START);
  const end = prompt.indexOf(NOTE_END);
  return start >= 0 && end > start ? prompt.slice(start + NOTE_START.length, end).trim() : prompt;
}
