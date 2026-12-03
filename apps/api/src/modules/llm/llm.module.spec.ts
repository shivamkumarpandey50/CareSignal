import type { ConfigService } from '@nestjs/config';
import { type Env, validateEnv } from '../../config/env.schema';
import { createLlmProvider } from './llm.module';
import { MockLlmProvider } from './providers/mock-llm.provider';
import { OpenAiProvider } from './providers/openai.provider';

const configFor = (raw: Record<string, string>) => {
  const env = validateEnv({
    DATABASE_URL: 'postgresql://user:pass@localhost:5434/caresignal',
    REDIS_URL: 'redis://localhost:6379',
    JWT_SECRET: 'a-test-secret-of-32-characters!!',
    ...raw,
  });
  return { get: (key: keyof Env) => env[key] } as unknown as ConfigService<Env, true>;
};

describe('createLlmProvider', () => {
  it('uses the offline mock by default', () => {
    expect(createLlmProvider(configFor({}))).toBeInstanceOf(MockLlmProvider);
  });

  it('talks to Ollama through its OpenAI-compatible endpoint, with no real key', () => {
    const llm = createLlmProvider(
      configFor({ LLM_PROVIDER: 'ollama', OLLAMA_BASE_URL: 'http://ollama:11434/v1', OLLAMA_MODEL: 'llama3.2:3b' }),
    );
    expect(llm).toBeInstanceOf(OpenAiProvider);
    expect(llm.model).toBe('llama3.2:3b'); // shown under each assistant answer
    // The OpenAI client keeps the address it calls; it must be Ollama, never api.openai.com.
    expect((llm as unknown as { client: { baseURL: string } }).client.baseURL).toBe('http://ollama:11434/v1');
  });
});
