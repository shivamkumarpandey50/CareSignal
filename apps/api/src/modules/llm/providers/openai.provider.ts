import OpenAI from 'openai';
import type {
  ChatCompletionMessage,
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from 'openai/resources/chat/completions';
import type { ChatMessage, ChatRequest, ChatResult, LlmProvider, LlmRequest, ToolCall } from '../llm-provider';

/**
 * OpenAI, and anything that speaks the same API. Ollama does (at <host>/v1), so a local model
 * needs only a different baseURL: the prompts, tools and Zod checks stay exactly the same.
 */
export class OpenAiProvider implements LlmProvider {
  private readonly client: OpenAI;

  constructor(
    apiKey: string,
    readonly model: string,
    timeoutMs: number,
    baseURL?: string,
  ) {
    // maxRetries 0: the queue already retries the whole job with backoff.
    // Two retry layers would multiply into many more calls than we intend.
    this.client = new OpenAI({ apiKey, baseURL, timeout: timeoutMs, maxRetries: 0 });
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

  async chat({ system, messages, tools }: ChatRequest): Promise<ChatResult> {
    const completion = await this.client.chat.completions.create({
      model: this.model,
      temperature: 0,
      messages: [{ role: 'system', content: system }, ...messages.map(toOpenAiMessage)],
      tools: tools.map(
        (tool): ChatCompletionTool => ({
          type: 'function',
          function: { name: tool.name, description: tool.description, parameters: tool.parameters },
        }),
      ),
    });

    const message = completion.choices[0]?.message;
    const toolCalls: ToolCall[] = (message?.tool_calls ?? [])
      .filter((call) => call.type === 'function')
      .map((call) => ({ id: call.id, name: call.function.name, arguments: parseArguments(call.function.arguments) }));

    return { text: toolCalls.length ? null : (message?.content ?? ''), toolCalls, providerData: message };
  }
}

function toOpenAiMessage(message: ChatMessage): ChatCompletionMessageParam {
  switch (message.role) {
    case 'user':
      return { role: 'user', content: message.content };
    case 'tool':
      return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
    case 'assistant': {
      // Send the model's own tool_calls back unchanged, so the ids match the tool results.
      const original = message.providerData as ChatCompletionMessage | undefined;
      return { role: 'assistant', content: message.content, tool_calls: original?.tool_calls ?? undefined };
    }
  }
}

/** OpenAI sends arguments as a JSON string; a broken string becomes {} and fails validation later. */
function parseArguments(raw: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
