import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.schema';
import { ExtractionService } from './extraction.service';
import { LLM_PROVIDER, type LlmProvider } from './llm-provider';
import { GeminiProvider } from './providers/gemini.provider';
import { MockLlmProvider } from './providers/mock-llm.provider';
import { OpenAiProvider } from './providers/openai.provider';

/** Picks the provider once at startup. Env validation already ensured the needed key exists. */
export function createLlmProvider(config: ConfigService<Env, true>): LlmProvider {
  const timeout = config.get('LLM_TIMEOUT_MS', { infer: true });
  const provider = config.get('LLM_PROVIDER', { infer: true });

  let llm: LlmProvider;
  switch (provider) {
    case 'gemini':
      llm = new GeminiProvider(config.get('GEMINI_API_KEY', { infer: true })!, config.get('GEMINI_MODEL', { infer: true }), timeout);
      break;
    case 'openai':
      llm = new OpenAiProvider(config.get('OPENAI_API_KEY', { infer: true })!, config.get('OPENAI_MODEL', { infer: true }), timeout);
      break;
    case 'ollama':
      // Ollama needs no key, but the OpenAI client refuses an empty one.
      llm = new OpenAiProvider(
        'ollama',
        config.get('OLLAMA_MODEL', { infer: true }),
        timeout,
        config.get('OLLAMA_BASE_URL', { infer: true }),
      );
      break;
    default:
      llm = new MockLlmProvider();
  }
  new Logger('LlmModule').log(`LLM provider: ${provider} (${llm.model})`);
  return llm;
}

@Module({
  providers: [
    { provide: LLM_PROVIDER, inject: [ConfigService], useFactory: createLlmProvider },
    ExtractionService,
  ],
  exports: [LLM_PROVIDER, ExtractionService],
})
export class LlmModule {}
