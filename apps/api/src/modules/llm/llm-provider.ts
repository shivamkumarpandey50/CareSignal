/** Nest injection token for the active provider (chosen by LLM_PROVIDER at startup). */
export const LLM_PROVIDER = Symbol('LLM_PROVIDER');

export interface LlmRequest {
  system: string;
  user: string;
}

/**
 * The only thing the rest of the app knows about an LLM.
 * Swapping Gemini for OpenAI (or the offline mock) is a config change, not a code change,
 * and tests never need a network or an API key.
 */
export interface LlmProvider {
  /** Model id, stored on each note so we know which model produced its data. */
  readonly model: string;

  /**
   * Returns the model's raw text, which SHOULD be a JSON object.
   * It is not trusted: the caller always parses and validates it.
   * Throws on technical problems (timeout, network, 5xx), so the queue can retry the job.
   */
  completeJson(request: LlmRequest): Promise<string>;
}
