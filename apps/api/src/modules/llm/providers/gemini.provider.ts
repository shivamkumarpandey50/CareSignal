import { GoogleGenAI } from '@google/genai';
import type { LlmProvider, LlmRequest } from '../llm-provider';

export class GeminiProvider implements LlmProvider {
  private readonly client: GoogleGenAI;

  constructor(
    apiKey: string,
    readonly model: string,
    private readonly timeoutMs: number,
  ) {
    this.client = new GoogleGenAI({ apiKey });
  }

  async completeJson({ system, user }: LlmRequest): Promise<string> {
    const response = await this.client.models.generateContent({
      model: this.model,
      contents: user,
      config: {
        systemInstruction: system,
        responseMimeType: 'application/json', // ask for JSON; we still validate it
        temperature: 0, // extraction should be repeatable, not creative
        abortSignal: AbortSignal.timeout(this.timeoutMs),
      },
    });
    return response.text ?? '';
  }
}
