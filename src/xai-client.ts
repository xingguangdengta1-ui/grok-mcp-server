import type { GrokConfig } from "./config.js";

export type FetchLike = typeof fetch;

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatCompletionRequest {
  model?: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
}

export interface ChatCompletionResult {
  id: string;
  model: string;
  content: string;
  finishReason: string | null;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}

export type ServerSideToolType = "web_search" | "x_search" | "code_interpreter";

export interface ResponsesRequest {
  model?: string;
  input: string;
  instructions?: string;
  tools?: ServerSideToolType[];
  temperature?: number;
  maxOutputTokens?: number;
}

export interface Citation {
  title?: string;
  url: string;
}

export interface ResponsesResult {
  id: string;
  model: string;
  text: string;
  citations: Citation[];
  usage?: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
  };
}

export interface XaiModelInfo {
  id: string;
  object?: string;
  created?: number;
  owned_by?: string;
}

export class XaiApiError extends Error {
  readonly status: number;
  readonly body: string;

  constructor(message: string, status: number, body = "") {
    super(message);
    this.name = "XaiApiError";
    this.status = status;
    this.body = body;
  }
}

interface RawChatCompletionResponse {
  id?: string;
  model?: string;
  choices?: Array<{
    message?: { content?: string | null };
    finish_reason?: string | null;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

interface RawResponseOutputContent {
  type?: string;
  text?: string;
  annotations?: Array<{
    type?: string;
    url?: string;
    title?: string;
  }>;
}

interface RawResponsesApiResponse {
  id?: string;
  model?: string;
  output_text?: string;
  output?: Array<{
    type?: string;
    content?: RawResponseOutputContent[];
  }>;
  citations?: Array<string | { url?: string; title?: string }>;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    total_tokens?: number;
  };
}

interface RawModelsListResponse {
  data?: XaiModelInfo[];
}

export class XaiClient {
  private readonly config: GrokConfig;
  private readonly fetchImpl: FetchLike;
  private readonly retryDelayMs: number;

  constructor(
    config: GrokConfig,
    options: { fetchImpl?: FetchLike; retryDelayMs?: number } = {},
  ) {
    this.config = config;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.retryDelayMs = options.retryDelayMs ?? 300;
  }

  private assertApiKey(): void {
    if (!this.config.apiKey) {
      throw new XaiApiError(
        "XAI_API_KEY is not set. Create an API key at https://console.x.ai and set the XAI_API_KEY environment variable.",
        401,
      );
    }
  }

  private async request<T>(
    path: string,
    init: { method: "GET" | "POST"; body?: unknown },
  ): Promise<T> {
    this.assertApiKey();

    const url = `${this.config.baseUrl}${path}`;
    let lastError: unknown;

    for (let attempt = 0; attempt <= this.config.maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);

      try {
        const response = await this.fetchImpl(url, {
          method: init.method,
          headers: {
            Authorization: `Bearer ${this.config.apiKey}`,
            "Content-Type": "application/json",
            "User-Agent": "grok-mcp-server/1.0.0",
          },
          body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
          signal: controller.signal,
        });

        const rawText = await response.text();

        if (!response.ok) {
          const retryable = response.status === 429 || response.status >= 500;
          const error = new XaiApiError(
            `xAI API request failed (${response.status} ${response.statusText}): ${extractErrorMessage(rawText)}`,
            response.status,
            rawText,
          );
          if (retryable && attempt < this.config.maxRetries) {
            lastError = error;
            await sleep(this.retryDelayMs * (attempt + 1));
            continue;
          }
          throw error;
        }

        return JSON.parse(rawText) as T;
      } catch (err) {
        if (err instanceof XaiApiError) {
          throw err;
        }
        if (err instanceof Error && err.name === "AbortError") {
          const timeoutError = new XaiApiError(
            `xAI API request timed out after ${this.config.timeoutMs}ms`,
            408,
          );
          if (attempt < this.config.maxRetries) {
            lastError = timeoutError;
            await sleep(this.retryDelayMs * (attempt + 1));
            continue;
          }
          throw timeoutError;
        }
        lastError = err;
        if (attempt < this.config.maxRetries) {
          await sleep(this.retryDelayMs * (attempt + 1));
          continue;
        }
        throw new XaiApiError(
          `Network error calling xAI API: ${err instanceof Error ? err.message : String(err)}`,
          0,
        );
      } finally {
        clearTimeout(timer);
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new XaiApiError("xAI API request failed after retries", 0);
  }

  async listModels(): Promise<XaiModelInfo[]> {
    const data = await this.request<RawModelsListResponse>("/models", {
      method: "GET",
    });
    return Array.isArray(data.data) ? data.data : [];
  }

  async chatCompletion(req: ChatCompletionRequest): Promise<ChatCompletionResult> {
    const payload: Record<string, unknown> = {
      model: req.model ?? this.config.defaultModel,
      messages: req.messages,
    };
    if (req.temperature !== undefined) {
      payload.temperature = req.temperature;
    }
    if (req.maxTokens !== undefined) {
      payload.max_tokens = req.maxTokens;
    }

    const raw = await this.request<RawChatCompletionResponse>("/chat/completions", {
      method: "POST",
      body: payload,
    });

    const firstChoice = raw.choices?.[0];
    const content = firstChoice?.message?.content ?? "";

    return {
      id: raw.id ?? "",
      model: raw.model ?? String(payload.model),
      content,
      finishReason: firstChoice?.finish_reason ?? null,
      usage: raw.usage
        ? {
            promptTokens: raw.usage.prompt_tokens ?? 0,
            completionTokens: raw.usage.completion_tokens ?? 0,
            totalTokens: raw.usage.total_tokens ?? 0,
          }
        : undefined,
    };
  }

  async createResponse(req: ResponsesRequest): Promise<ResponsesResult> {
    const payload: Record<string, unknown> = {
      model: req.model ?? this.config.defaultModel,
      input: req.input,
    };
    if (req.instructions) {
      payload.instructions = req.instructions;
    }
    if (req.tools && req.tools.length > 0) {
      payload.tools = req.tools.map((type) => ({ type }));
    }
    if (req.temperature !== undefined) {
      payload.temperature = req.temperature;
    }
    if (req.maxOutputTokens !== undefined) {
      payload.max_output_tokens = req.maxOutputTokens;
    }

    const raw = await this.request<RawResponsesApiResponse>("/responses", {
      method: "POST",
      body: payload,
    });

    const { text, citations } = extractResponsesOutput(raw);

    return {
      id: raw.id ?? "",
      model: raw.model ?? String(payload.model),
      text,
      citations,
      usage: raw.usage
        ? {
            inputTokens: raw.usage.input_tokens ?? 0,
            outputTokens: raw.usage.output_tokens ?? 0,
            totalTokens: raw.usage.total_tokens ?? 0,
          }
        : undefined,
    };
  }
}

export function extractResponsesOutput(raw: RawResponsesApiResponse): {
  text: string;
  citations: Citation[];
} {
  const textParts: string[] = [];
  const citationMap = new Map<string, Citation>();

  if (typeof raw.output_text === "string" && raw.output_text.trim().length > 0) {
    textParts.push(raw.output_text.trim());
  }

  if (Array.isArray(raw.output)) {
    for (const item of raw.output) {
      if (!Array.isArray(item.content)) continue;
      for (const block of item.content) {
        if (
          textParts.length === 0 &&
          typeof block.text === "string" &&
          block.text.trim().length > 0
        ) {
          textParts.push(block.text.trim());
        }
        if (Array.isArray(block.annotations)) {
          for (const ann of block.annotations) {
            if (typeof ann.url === "string" && ann.url.trim().length > 0) {
              const url = ann.url.trim();
              if (!citationMap.has(url)) {
                citationMap.set(url, { url, title: ann.title });
              }
            }
          }
        }
      }
    }
  }

  if (Array.isArray(raw.citations)) {
    for (const c of raw.citations) {
      if (typeof c === "string" && c.trim().length > 0) {
        const url = c.trim();
        if (!citationMap.has(url)) {
          citationMap.set(url, { url });
        }
      } else if (c && typeof c === "object" && typeof c.url === "string" && c.url.trim()) {
        const url = c.url.trim();
        if (!citationMap.has(url)) {
          citationMap.set(url, { url, title: c.title });
        }
      }
    }
  }

  return {
    text: textParts.join("\n\n"),
    citations: Array.from(citationMap.values()),
  };
}

function extractErrorMessage(rawText: string): string {
  try {
    const parsed = JSON.parse(rawText) as {
      error?: string | { message?: string };
      message?: string;
    };
    if (typeof parsed.error === "string") return parsed.error;
    if (parsed.error && typeof parsed.error.message === "string") {
      return parsed.error.message;
    }
    if (typeof parsed.message === "string") return parsed.message;
  } catch {
    // Fallback to raw text
  }
  return rawText.slice(0, 300) || "Unknown error";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
