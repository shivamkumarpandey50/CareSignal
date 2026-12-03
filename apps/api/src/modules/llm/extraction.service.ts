import { Inject, Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { buildExtractionPrompt, buildRetryPrompt, EXTRACTION_SYSTEM_PROMPT } from './extraction.prompts';
import { type Extraction, extractionSchema } from './extraction.schema';
import { LLM_PROVIDER, type LlmProvider } from './llm-provider';

export type ExtractionResult =
  | { ok: true; data: Extraction; model: string; attempts: number }
  | { ok: false; error: string; lastOutput: string; model: string; attempts: number };

/** One normal try plus one retry that includes the validation error. */
const MAX_ATTEMPTS = 2;

/**
 * Two kinds of failure are handled differently:
 *  - Technical (timeout, network, 5xx): the provider throws, we let it bubble up,
 *    and the queue retries the whole job later with backoff.
 *  - Content (not JSON, or fails the schema): retrying later would give the same answer,
 *    so we retry once now with the error in the prompt, then give up -> NEEDS_REVIEW.
 */
@Injectable()
export class ExtractionService {
  private readonly logger = new Logger(ExtractionService.name);

  constructor(@Inject(LLM_PROVIDER) private readonly llm: LlmProvider) {}

  async extract(maskedNote: string): Promise<ExtractionResult> {
    let prompt = buildExtractionPrompt(maskedNote);
    let lastOutput = '';
    let lastError = '';

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      lastOutput = await this.llm.completeJson({ system: EXTRACTION_SYSTEM_PROMPT, user: prompt });
      const result = parseExtraction(lastOutput);

      if (result.ok) return { ok: true, data: result.data, model: this.llm.model, attempts: attempt };

      lastError = result.error;
      this.logger.warn(`Extraction attempt ${attempt} invalid: ${lastError.split('\n')[0]}`);
      prompt = buildRetryPrompt(maskedNote, lastOutput, lastError);
    }

    return { ok: false, error: lastError, lastOutput, model: this.llm.model, attempts: MAX_ATTEMPTS };
  }
}

/** Never trust model output: parse it as JSON, then validate it against the schema. */
export function parseExtraction(raw: string): { ok: true; data: Extraction } | { ok: false; error: string } {
  // Models sometimes wrap JSON in ```json fences even when told not to.
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');

  let json: unknown;
  try {
    json = JSON.parse(cleaned);
  } catch {
    return { ok: false, error: 'The answer was not valid JSON.' };
  }

  const parsed = extractionSchema.safeParse(json);
  return parsed.success ? { ok: true, data: parsed.data } : { ok: false, error: z.prettifyError(parsed.error) };
}
