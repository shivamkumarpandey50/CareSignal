import { randomUUID } from 'node:crypto';
import { type Content, GoogleGenAI, type Part } from '@google/genai';
import type { ChatMessage, ChatRequest, ChatResult, LlmProvider, LlmRequest } from '../llm-provider';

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

  async chat({ system, messages, tools }: ChatRequest): Promise<ChatResult> {
    const response = await this.client.models.generateContent({
      model: this.model,
      contents: toGeminiContents(messages),
      config: {
        systemInstruction: system,
        temperature: 0,
        tools: [
          {
            functionDeclarations: tools.map((tool) => ({
              name: tool.name,
              description: tool.description,
              parametersJsonSchema: tool.parameters,
            })),
          },
        ],
        abortSignal: AbortSignal.timeout(this.timeoutMs),
      },
    });

    const toolCalls = (response.functionCalls ?? []).map((call) => ({
      // Gemini does not always send an id; we make one so results can still be matched to calls.
      id: call.id ?? randomUUID(),
      name: call.name ?? '',
      arguments: call.args ?? {},
    }));

    return {
      text: toolCalls.length ? null : (response.text ?? ''),
      toolCalls,
      // The whole model turn, including thought signatures, which Gemini wants back unchanged.
      providerData: response.candidates?.[0]?.content,
    };
  }
}

function toGeminiContents(messages: ChatMessage[]): Content[] {
  const contents: Content[] = [];
  for (const message of messages) {
    if (message.role === 'user') {
      contents.push({ role: 'user', parts: [{ text: message.content }] });
    } else if (message.role === 'assistant') {
      contents.push(
        (message.providerData as Content | undefined) ?? {
          role: 'model',
          parts: message.toolCalls.length
            ? message.toolCalls.map((call) => ({ functionCall: { id: call.id, name: call.name, args: call.arguments } }))
            : [{ text: message.content ?? '' }],
        },
      );
    } else {
      // Tool results go back as a "user" turn made of functionResponse parts.
      const part: Part = {
        functionResponse: { id: message.toolCallId, name: message.name, response: { output: message.content } },
      };
      const last = contents.at(-1);
      // All results for one model turn belong in the same content.
      if (last?.role === 'user' && last.parts?.every((p) => p.functionResponse)) last.parts.push(part);
      else contents.push({ role: 'user', parts: [part] });
    }
  }
  return contents;
}
