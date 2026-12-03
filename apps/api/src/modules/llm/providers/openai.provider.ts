import OpenAI from 'openai';
import type { LlmProvider, LlmRequest } from '../llm-provider';

export class OpenAiProvider implements LlmProvider {
  private readonly client: OpenAI;

  constructor(
    apiKey: string,
    readonly model: string,
    timeoutMs: number,
  ) {
    // maxRetries 0: the queue already retries the whole job with backoff.
    // Two retry layers would multiply into many more calls than we intend.
    this.client = new OpenAI({ apiKey, timeout: timeoutMs, maxRetries: 0 });
  }

  async completeJson({ system, user }: LlmRequest): Promise<string> {
    const completion = await this.client.chat.completions.create({
      model: this.model,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    });
    return completion.choices[0]?.message?.content ?? '';
  }
}
