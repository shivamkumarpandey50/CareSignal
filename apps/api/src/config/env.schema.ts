import { z } from 'zod';
import { CLAIM_LEASE_MS } from '../modules/notes/notes.constants';

// All environment variables the api reads, validated once at startup.
// If anything is missing or wrong, the app refuses to start with a clear message
// instead of failing later in the middle of a request.
export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    API_PORT: z.coerce.number().int().positive().default(4000),

    DATABASE_URL: z.url(),
    REDIS_URL: z.url(),

    JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters'),
    JWT_EXPIRES_IN: z.string().default('1h'),
    CORS_ORIGINS: z.string().default('http://localhost:3000'),

    // ollama = a model running on your own machine (no key, nothing leaves the machine).
    LLM_PROVIDER: z.enum(['mock', 'gemini', 'openai', 'ollama']).default('mock'),
    // Keys and model names are trimmed: a space or line break pasted into a hosting dashboard
    // would otherwise make every model call fail. A key of only spaces counts as missing.
    GEMINI_API_KEY: z.string().trim().optional(),
    GEMINI_MODEL: z.string().trim().min(1).default('gemini-3.5-flash-lite'),
    OPENAI_API_KEY: z.string().trim().optional(),
    OPENAI_MODEL: z.string().trim().min(1).default('gpt-4.1-mini'),
    // Ollama's OpenAI-compatible endpoint. In Docker the api reaches it as http://ollama:11434/v1.
    OLLAMA_BASE_URL: z.url().default('http://localhost:11434/v1'),
    OLLAMA_MODEL: z.string().trim().min(1).default('qwen2.5:3b'),
    LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),

    // How often the api looks for notes that were saved but never queued (or got stuck).
    NOTES_SWEEP_INTERVAL_MS: z.coerce.number().int().positive().default(60_000),

    // Alerts (M5)
    ALERT_COOLDOWN_HOURS: z.coerce.number().positive().default(24),
    DIGEST_CRON: z.string().min(1).default('0 8 * * *'), // every day at 08:00
    DIGEST_TIMEZONE: z.string().min(1).default('Asia/Kolkata'),
    // console = print emails to the api log (no real email is sent); smtp = send through SMTP_URL.
    MAIL_TRANSPORT: z.enum(['console', 'smtp']).default('console'),
    SMTP_URL: z.string().optional(),
    MAIL_FROM: z.string().min(1).default('CareSignal <alerts@caresignal.test>'),
    // Used for links in emails.
    WEB_URL: z.url().default('http://localhost:3000'),
  })
  .superRefine((env, ctx) => {
    if (env.LLM_PROVIDER === 'gemini' && !env.GEMINI_API_KEY) {
      ctx.addIssue({ code: 'custom', path: ['GEMINI_API_KEY'], message: 'required when LLM_PROVIDER=gemini' });
    }
    if (env.LLM_PROVIDER === 'openai' && !env.OPENAI_API_KEY) {
      ctx.addIssue({ code: 'custom', path: ['OPENAI_API_KEY'], message: 'required when LLM_PROVIDER=openai' });
    }
    // One note job makes up to 2 LLM calls. If they could take longer than the claim lease,
    // a second worker might take over a note that is still being processed.
    if (env.LLM_TIMEOUT_MS * 2 >= CLAIM_LEASE_MS) {
      ctx.addIssue({
        code: 'custom',
        path: ['LLM_TIMEOUT_MS'],
        message: `must be below ${CLAIM_LEASE_MS / 2} ms (2 calls per note must fit in the ${CLAIM_LEASE_MS / 60_000}-minute claim lease)`,
      });
    }
    if (env.MAIL_TRANSPORT === 'smtp' && !env.SMTP_URL) {
      ctx.addIssue({ code: 'custom', path: ['SMTP_URL'], message: 'required when MAIL_TRANSPORT=smtp' });
    }
  });

export type Env = z.infer<typeof envSchema>;

/** Used by ConfigModule.forRoot({ validate }). */
export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(`Invalid environment variables:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
