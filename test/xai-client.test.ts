import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { loadConfig, getPublicConfig } from "../src/config.js";
import {
  XaiClient,
  XaiApiError,
  extractResponsesOutput,
  type FetchLike,
} from "../src/xai-client.js";

function makeJsonResponse(body: unknown, status = 200, statusText = "OK"): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: { "Content-Type": "application/json" },
  });
}

describe("config", () => {
  it("loads sensible defaults and strips trailing slashes", () => {
    const cfg = loadConfig({
      XAI_API_KEY: "  xai-test-key  ",
      XAI_BASE_URL: "https://us.api.x.ai/v1///",
      XAI_TIMEOUT_MS: "15000",
    });

    assert.equal(cfg.apiKey, "xai-test-key");
    assert.equal(cfg.baseUrl, "https://us.api.x.ai/v1");
    assert.equal(cfg.defaultModel, "grok-4-latest");
    assert.equal(cfg.codeModel, "grok-code-fast-1");
    assert.equal(cfg.timeoutMs, 15_000);
  });

  it("hides apiKey in public config", () => {
    const cfg = loadConfig({ XAI_API_KEY: "xai-secret" });
    const pub = getPublicConfig(cfg);
    assert.equal(pub.apiKeyConfigured, true);
    assert.equal("apiKey" in pub, false);
  });
});

describe("XaiClient", () => {
  it("fails fast with 401 when XAI_API_KEY is missing", async () => {
    const client = new XaiClient(loadConfig({}));
    await assert.rejects(
      () => client.listModels(),
      (err: unknown) => err instanceof XaiApiError && err.status === 401,
    );
  });

  it("lists models via GET /models", async () => {
    let seenUrl = "";
    let seenAuth = "";

    const mockFetch: FetchLike = async (input, init) => {
      seenUrl = String(input);
      seenAuth = new Headers(init?.headers).get("Authorization") ?? "";
      return makeJsonResponse({
        data: [
          { id: "grok-4-latest", owned_by: "xai" },
          { id: "grok-code-fast-1", owned_by: "xai" },
        ],
      });
    };

    const client = new XaiClient(loadConfig({ XAI_API_KEY: "xai-abc" }), {
      fetchImpl: mockFetch,
    });

    const models = await client.listModels();
    assert.equal(seenUrl, "https://api.x.ai/v1/models");
    assert.equal(seenAuth, "Bearer xai-abc");
    assert.equal(models.length, 2);
    assert.equal(models[0].id, "grok-4-latest");
  });

  it("sends chat completion payloads and parses usage", async () => {
    let capturedBody: Record<string, unknown> | undefined;

    const mockFetch: FetchLike = async (_input, init) => {
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return makeJsonResponse({
        id: "chatcmpl-123",
        model: "grok-4-latest",
        choices: [
          {
            message: { content: "Hello from Grok!" },
            finish_reason: "stop",
          },
        ],
        usage: {
          prompt_tokens: 12,
          completion_tokens: 5,
          total_tokens: 17,
        },
      });
    };

    const client = new XaiClient(loadConfig({ XAI_API_KEY: "xai-abc" }), {
      fetchImpl: mockFetch,
    });

    const res = await client.chatCompletion({
      messages: [{ role: "user", content: "Hi" }],
      temperature: 0.3,
      maxTokens: 256,
    });

    assert.equal(capturedBody?.model, "grok-4-latest");
    assert.equal(capturedBody?.temperature, 0.3);
    assert.equal(capturedBody?.max_tokens, 256);
    assert.equal(res.content, "Hello from Grok!");
    assert.deepEqual(res.usage, {
      promptTokens: 12,
      completionTokens: 5,
      totalTokens: 17,
    });
  });

  it("calls /responses with server-side search tools and deduplicates citations", async () => {
    let capturedBody: Record<string, unknown> | undefined;

    const mockFetch: FetchLike = async (_input, init) => {
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return makeJsonResponse({
        id: "resp-456",
        model: "grok-4-latest",
        output: [
          {
            type: "message",
            content: [
              {
                type: "output_text",
                text: "Latest xAI updates summarized.",
                annotations: [
                  {
                    type: "url_citation",
                    url: "https://docs.x.ai/overview",
                    title: "xAI Docs",
                  },
                ],
              },
            ],
          },
        ],
        citations: ["https://docs.x.ai/overview", "https://x.ai/news"],
      });
    };

    const client = new XaiClient(loadConfig({ XAI_API_KEY: "xai-abc" }), {
      fetchImpl: mockFetch,
    });

    const res = await client.createResponse({
      input: "What is new in xAI?",
      tools: ["web_search", "x_search"],
    });

    assert.deepEqual(capturedBody?.tools, [
      { type: "web_search" },
      { type: "x_search" },
    ]);
    assert.equal(res.text, "Latest xAI updates summarized.");
    assert.equal(res.citations.length, 2);
    assert.equal(res.citations[0].title, "xAI Docs");
    assert.equal(res.citations[1].url, "https://x.ai/news");
  });

  it("retries transient 429 responses and succeeds on retry", async () => {
    let attempts = 0;

    const mockFetch: FetchLike = async () => {
      attempts++;
      if (attempts === 1) {
        return makeJsonResponse({ error: { message: "Rate limited" } }, 429, "Too Many Requests");
      }
      return makeJsonResponse({ data: [{ id: "grok-4-latest" }] });
    };

    const client = new XaiClient(loadConfig({ XAI_API_KEY: "xai-abc", XAI_MAX_RETRIES: "2" }), {
      fetchImpl: mockFetch,
      retryDelayMs: 5,
    });

    const models = await client.listModels();
    assert.equal(attempts, 2);
    assert.equal(models.length, 1);
  });
});

describe("extractResponsesOutput", () => {
  it("falls back to output_text when present", () => {
    const parsed = extractResponsesOutput({
      output_text: "Direct summary",
      citations: [{ url: "https://grok.com", title: "Grok" }],
    });
    assert.equal(parsed.text, "Direct summary");
    assert.deepEqual(parsed.citations, [{ url: "https://grok.com", title: "Grok" }]);
  });
});
