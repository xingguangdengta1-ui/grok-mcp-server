import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { loadConfig } from "../src/config.js";
import { createGrokMcpServer } from "../src/server.js";
import { XaiClient, type FetchLike } from "../src/xai-client.js";

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function setupMcpPair(fetchImpl: FetchLike) {
  const config = loadConfig({ XAI_API_KEY: "xai-test-key" });
  const xaiClient = new XaiClient(config, { fetchImpl, retryDelayMs: 1 });
  const server = createGrokMcpServer({ config, client: xaiClient });
  const client = new Client({ name: "test-client", version: "1.0.0" });

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);

  return {
    client,
    server,
    async close() {
      await client.close();
      await server.close();
    },
  };
}

describe("MCP Server end-to-end", () => {
  it("exposes all 5 tools, 1 resource, and 2 prompts", async () => {
    const pair = await setupMcpPair(async () => makeJsonResponse({}));
    try {
      const { tools } = await pair.client.listTools();
      const toolNames = tools.map((t) => t.name).sort();
      assert.deepEqual(toolNames, [
        "grok_chat",
        "grok_code_review",
        "grok_list_models",
        "grok_reason",
        "grok_search",
      ]);

      const { resources } = await pair.client.listResources();
      assert.equal(resources.length, 1);
      assert.equal(resources[0].uri, "grok://config");

      const { prompts } = await pair.client.listPrompts();
      assert.deepEqual(
        prompts.map((p) => p.name).sort(),
        ["code-audit", "realtime-brief"],
      );
    } finally {
      await pair.close();
    }
  });

  it("executes grok_search and formats citations", async () => {
    const pair = await setupMcpPair(async () =>
      makeJsonResponse({
        id: "resp-1",
        model: "grok-4-latest",
        output_text: "Grok for Builders grants eligible developers Ultra access.",
        citations: [{ url: "https://grok.com/builders", title: "Grok for Builders" }],
      }),
    );

    try {
      const res = await pair.client.callTool({
        name: "grok_search",
        arguments: { query: "Grok for Builders", sources: "both" },
      });

      assert.notEqual(res.isError, true);
      const content = res.content as Array<{ type: string; text?: string }>;
      assert.match(content[0].text ?? "", /Grok for Builders grants/);
      assert.match(content[0].text ?? "", /https:\/\/grok\.com\/builders/);
    } finally {
      await pair.close();
    }
  });

  it("executes grok_code_review with grok-code-fast-1 by default", async () => {
    let usedModel = "";
    const pair = await setupMcpPair(async (_url, init) => {
      const parsed = JSON.parse(String(init?.body)) as { model?: string };
      usedModel = parsed.model ?? "";
      return makeJsonResponse({
        id: "chat-2",
        model: usedModel,
        choices: [
          {
            message: { content: "1. Avoid SQL string concatenation." },
            finish_reason: "stop",
          },
        ],
      });
    });

    try {
      const res = await pair.client.callTool({
        name: "grok_code_review",
        arguments: {
          language: "typescript",
          focus: "security",
          code: "db.query('SELECT * FROM users WHERE id=' + userId);",
        },
      });

      assert.equal(usedModel, "grok-code-fast-1");
      const content = res.content as Array<{ type: string; text?: string }>;
      assert.match(content[0].text ?? "", /SQL string concatenation/);
    } finally {
      await pair.close();
    }
  });

  it("reads grok://config resource without leaking API keys", async () => {
    const pair = await setupMcpPair(async () => makeJsonResponse({}));
    try {
      const res = await pair.client.readResource({ uri: "grok://config" });
      const text = "text" in res.contents[0] ? res.contents[0].text : "";
      const parsed = JSON.parse(text) as Record<string, unknown>;
      assert.equal(parsed.apiKeyConfigured, true);
      assert.equal(parsed.baseUrl, "https://api.x.ai/v1");
      assert.equal(text.includes("xai-test-key"), false);
    } finally {
      await pair.close();
    }
  });
});
