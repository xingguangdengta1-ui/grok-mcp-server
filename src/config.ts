export interface GrokConfig {
  apiKey: string;
  baseUrl: string;
  defaultModel: string;
  codeModel: string;
  timeoutMs: number;
  maxRetries: number;
}

export const DEFAULT_BASE_URL = "https://api.x.ai/v1";
export const DEFAULT_MODEL = "grok-4-latest";
export const DEFAULT_CODE_MODEL = "grok-code-fast-1";
export const DEFAULT_TIMEOUT_MS = 60_000;
export const DEFAULT_MAX_RETRIES = 2;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): GrokConfig {
  const apiKey = (env.XAI_API_KEY ?? "").trim();
  const rawBaseUrl = (env.XAI_BASE_URL ?? DEFAULT_BASE_URL).trim();
  const baseUrl = rawBaseUrl.replace(/\/+$/, "");

  const defaultModel = (env.XAI_DEFAULT_MODEL ?? DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  const codeModel = (env.XAI_CODE_MODEL ?? DEFAULT_CODE_MODEL).trim() || DEFAULT_CODE_MODEL;

  const parsedTimeout = Number.parseInt(env.XAI_TIMEOUT_MS ?? "", 10);
  const timeoutMs =
    Number.isFinite(parsedTimeout) && parsedTimeout >= 1_000
      ? parsedTimeout
      : DEFAULT_TIMEOUT_MS;

  const parsedRetries = Number.parseInt(env.XAI_MAX_RETRIES ?? "", 10);
  const maxRetries =
    Number.isFinite(parsedRetries) && parsedRetries >= 0 && parsedRetries <= 5
      ? parsedRetries
      : DEFAULT_MAX_RETRIES;

  return {
    apiKey,
    baseUrl,
    defaultModel,
    codeModel,
    timeoutMs,
    maxRetries,
  };
}

export function getPublicConfig(config: GrokConfig): Record<string, unknown> {
  return {
    baseUrl: config.baseUrl,
    defaultModel: config.defaultModel,
    codeModel: config.codeModel,
    timeoutMs: config.timeoutMs,
    maxRetries: config.maxRetries,
    apiKeyConfigured: config.apiKey.length > 0,
  };
}
