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

  /**
   * One step of a tool-calling conversation: the model either asks to call tools,
   * or gives its final text answer. Our code runs the tools, adds the results to
   * `messages` and calls chat() again (see AssistantService).
   */
  chat(request: ChatRequest): Promise<ChatResult>;
}

// ─── Tool calling (M6) ────────────────────────────────────────────────────────
// Our own small format. Each provider translates it to and from its own API,
// so the assistant code is the same for Gemini, OpenAI and the mock.

export interface ToolDefinition {
  name: string;
  description: string;
  /** JSON Schema of the arguments (made from a Zod schema). */
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  /** Links a tool result to the call it answers. */
  id: string;
  name: string;
  /** Not trusted: always validated with the tool's Zod schema before use. */
  arguments: Record<string, unknown>;
}

export type ChatMessage =
  | { role: 'user'; content: string }
  | {
      role: 'assistant';
      content: string | null;
      toolCalls: ToolCall[];
      /** The provider's own message object, sent back unchanged (Gemini needs its thought signatures). */
      providerData?: unknown;
    }
  | { role: 'tool'; toolCallId: string; name: string; content: string };

export interface ChatRequest {
  system: string;
  messages: ChatMessage[];
  tools: ToolDefinition[];
}

export interface ChatResult {
  /** The final answer; null when the model asked for tools instead. */
  text: string | null;
  toolCalls: ToolCall[];
  providerData?: unknown;
}
