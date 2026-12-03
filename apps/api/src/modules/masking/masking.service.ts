import { Injectable } from '@nestjs/common';

export interface PatientIdentifiers {
  name: string;
  mrn: string;
  phone?: string | null;
}

export interface MaskResult {
  /** The text with every identifier replaced by a token such as [PATIENT_NAME_1]. */
  text: string;
  /** token -> original value, used to put the identifiers back after the LLM call. */
  tokens: Map<string, string>;
}

// Generic patterns, for identifiers we were not told about (e.g. a relative's phone number).
const MRN_PATTERN = /\bMRN[-\s]?\d{4,10}\b/gi;
// 8 to 15 digits, optionally separated by single spaces or dashes, optional leading +.
// Doses ("40 mg"), BP ("148/90") and decimals ("37.1") never contain 8 digits in a row like this.
const PHONE_PATTERN = /\+?\d(?:[ -]?\d){7,14}\b/g;
const EMAIL_PATTERN = /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g;

/**
 * Replaces direct identifiers with tokens before text leaves our system (to an LLM API),
 * and puts them back afterwards. The LLM never needs a name or phone number to extract
 * diagnoses or vitals, so it should never see them.
 *
 * Dates are NOT masked: the follow-up date is something we need the LLM to extract.
 */
@Injectable()
export class MaskingService {
  mask(text: string, patient: PatientIdentifiers): MaskResult {
    const tokens = new Map<string, string>();
    const tokenByOriginal = new Map<string, string>();
    const counters = new Map<string, number>();

    // Same original value -> same token, so the masked text stays consistent.
    const tokenFor = (original: string, label: string): string => {
      const existing = tokenByOriginal.get(original);
      if (existing) return existing;
      const n = (counters.get(label) ?? 0) + 1;
      counters.set(label, n);
      const token = `[${label}_${n}]`;
      tokens.set(token, original);
      tokenByOriginal.set(original, token);
      return token;
    };

    const replace = (input: string, pattern: RegExp, label: string) =>
      input.replace(pattern, (match) => tokenFor(match, label));

    let masked = text;

    // 1. The identifiers we know exactly. Longest first, so the full name is replaced before its parts.
    const known: Array<[string | null | undefined, string]> = [
      [patient.name, 'PATIENT_NAME'],
      [patient.mrn, 'PATIENT_MRN'],
      [patient.phone, 'PATIENT_PHONE'],
    ];
    for (const [value, label] of known) {
      if (value && value.trim()) masked = replace(masked, exactWord(value.trim()), label);
    }

    // 2. Parts of the name on their own ("Mrs. Sharma", "Ramesh said ...").
    for (const part of patient.name.split(/\s+/)) {
      if (part.length >= 3) masked = replace(masked, exactWord(part), 'PATIENT_NAME');
    }

    // 3. Anything else that looks like an identifier.
    masked = replace(masked, MRN_PATTERN, 'MRN');
    masked = replace(masked, EMAIL_PATTERN, 'EMAIL');
    masked = replace(masked, PHONE_PATTERN, 'PHONE');

    return { text: masked, tokens };
  }

  /** Puts the original values back into every string inside any JSON-like value. */
  unmask<T>(value: T, tokens: Map<string, string>): T {
    if (tokens.size === 0) return value;
    const restore = (input: unknown): unknown => {
      if (typeof input === 'string') {
        return input.replace(/\[[A-Z_]+_\d+\]/g, (token) => tokens.get(token) ?? token);
      }
      if (Array.isArray(input)) return input.map(restore);
      if (input && typeof input === 'object') {
        return Object.fromEntries(Object.entries(input).map(([key, v]) => [key, restore(v)]));
      }
      return input;
    };
    return restore(value) as T;
  }
}

/** Whole-word, case-insensitive match of a literal string. */
export function exactWord(value: string): RegExp {
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'giu');
}
