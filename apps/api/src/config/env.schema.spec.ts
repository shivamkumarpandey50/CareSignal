import { validateEnv } from './env.schema';

// The smallest set of variables the api needs to start.
const base = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5434/caresignal',
  REDIS_URL: 'redis://localhost:6379',
  JWT_SECRET: 'a-test-secret-of-32-characters!!',
};

describe('validateEnv', () => {
  it('fills safe defaults for everything optional', () => {
    const env = validateEnv(base);
    expect(env).toMatchObject({
      NODE_ENV: 'development',
      API_PORT: 4000,
      LLM_PROVIDER: 'mock',
      MAIL_TRANSPORT: 'console',
      ALERT_COOLDOWN_HOURS: 24,
      DIGEST_TIMEZONE: 'Asia/Kolkata',
    });
  });

  it('turns numbers from the environment (always strings) into numbers', () => {
    const env = validateEnv({ ...base, API_PORT: '8080', ALERT_COOLDOWN_HOURS: '6' });
    expect(env.API_PORT).toBe(8080);
    expect(env.ALERT_COOLDOWN_HOURS).toBe(6);
  });

  it('refuses to start with a short JWT secret or a missing database URL', () => {
    expect(() => validateEnv({ ...base, JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
    const { DATABASE_URL: _missing, ...withoutDb } = base;
    expect(() => validateEnv(withoutDb)).toThrow(/DATABASE_URL/);
  });

  it('runs a local Ollama model without any key, at localhost by default', () => {
    const env = validateEnv({ ...base, LLM_PROVIDER: 'ollama' });
    expect(env).toMatchObject({ OLLAMA_BASE_URL: 'http://localhost:11434/v1', OLLAMA_MODEL: 'qwen2.5:3b' });
    expect(validateEnv({ ...base, LLM_PROVIDER: 'ollama', OLLAMA_BASE_URL: 'http://ollama:11434/v1' }).OLLAMA_BASE_URL).toBe(
      'http://ollama:11434/v1',
    );
  });

  it('refuses an LLM timeout so long that two calls would not fit in the note claim lease', () => {
    expect(validateEnv({ ...base, LLM_TIMEOUT_MS: '140000' }).LLM_TIMEOUT_MS).toBe(140_000);
    expect(() => validateEnv({ ...base, LLM_TIMEOUT_MS: '150000' })).toThrow(/LLM_TIMEOUT_MS/);
  });

  it('needs the API key of the LLM provider that is chosen', () => {
    expect(() => validateEnv({ ...base, LLM_PROVIDER: 'gemini' })).toThrow(/GEMINI_API_KEY/);
    expect(() => validateEnv({ ...base, LLM_PROVIDER: 'openai' })).toThrow(/OPENAI_API_KEY/);
    expect(validateEnv({ ...base, LLM_PROVIDER: 'openai', OPENAI_API_KEY: 'test-key' }).LLM_PROVIDER).toBe('openai');
  });

  it('trims spaces and line breaks pasted around API keys and model names', () => {
    const env = validateEnv({
      ...base,
      LLM_PROVIDER: 'gemini',
      GEMINI_API_KEY: '  test-key\r\n',
      GEMINI_MODEL: ' gemini-3.5-flash-lite\n',
    });
    expect(env.GEMINI_API_KEY).toBe('test-key');
    expect(env.GEMINI_MODEL).toBe('gemini-3.5-flash-lite');
    // A key of only spaces is no key at all.
    expect(() => validateEnv({ ...base, LLM_PROVIDER: 'gemini', GEMINI_API_KEY: '   ' })).toThrow(/GEMINI_API_KEY/);
  });

  it('needs SMTP_URL only when real email is switched on', () => {
    expect(() => validateEnv({ ...base, MAIL_TRANSPORT: 'smtp' })).toThrow(/SMTP_URL/);
    expect(validateEnv({ ...base, MAIL_TRANSPORT: 'smtp', SMTP_URL: 'smtp://localhost:1025' }).MAIL_TRANSPORT).toBe('smtp');
  });

  it('rejects unknown values for choices', () => {
    expect(() => validateEnv({ ...base, LLM_PROVIDER: 'gpt' })).toThrow(/LLM_PROVIDER/);
  });
});
