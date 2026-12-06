import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { GrokConfig } from "./config.js";
import { getPublicConfig } from "./config.js";
import type { ServerSideToolType, XaiClient } from "./xai-client.js";
import { XaiApiError } from "./xai-client.js";

function formatError(err: unknown): {
  isError: true;
  content: Array<{ type: "text"; text: string }>;
} {
  if (err instanceof XaiApiError) {
    return {
      isError: true,
      content: [{ type: "text", text: `Error (${err.status}): ${err.message}` }],
    };
  }
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [{ type: "text", text: `Error: ${message}` }],
  };
}

export function registerGrokCapabilities(
  server: McpServer,
  client: XaiClient,
  config: GrokConfig,
): void {
  // 1. grok_chat
  server.tool(
    "grok_chat",
    "Send a prompt to an xAI Grok model via /v1/chat/completions.",
    {
      prompt: z.string().min(1).describe("The user prompt to send to Grok."),
      systemPrompt: z
        .string()
        .optional()
        .describe("Optional system instructions to guide Grok's behavior."),
      model: z
        .string()
        .optional()
        .describe(
          `Optional Grok model ID (defaults to ${config.defaultModel}).`,
        ),
      temperature: z
        .number()
        .min(0)
        .max(2)
        .optional()
        .describe("Sampling temperature between 0 and 2."),
      maxTokens: z
        .number()
        .int()
        .positive()
        .max(131072)
        .optional()
        .describe("Maximum number of completion tokens to generate."),
    },
    async ({ prompt, systemPrompt, model, temperature, maxTokens }) => {
      try {
        const messages = [
          ...(systemPrompt
            ? [{ role: "system" as const, content: systemPrompt }]
            : []),
          { role: "user" as const, content: prompt },
        ];

        const result = await client.chatCompletion({
          model,
          messages,
          temperature,
          maxTokens,
        });

        const footer = result.usage
          ? `\n\n---\nModel: ${result.model} | Tokens: ${result.usage.promptTokens} in / ${result.usage.completionTokens} out (${result.usage.totalTokens} total)`
          : `\n\n---\nModel: ${result.model}`;

        return {
          content: [{ type: "text", text: `${result.content}${footer}` }],
        };
      } catch (err) {
        return formatError(err);
      }
    },
  );

  // 2. grok_search
  server.tool(
    "grok_search",
    "Search real-time Web and/or X (Twitter) information using xAI's Responses API with server-side search tools and return citations.",
    {
      query: z.string().min(1).describe("The research query or question."),
      sources: z
        .enum(["both", "web", "x"])
        .default("both")
        .describe("Search sources: 'web', 'x' (Twitter), or 'both' (default)."),
      model: z
        .string()
        .optional()
        .describe(`Optional Grok model ID (defaults to ${config.defaultModel}).`),
      instructions: z
        .string()
        .optional()
        .describe("Optional instructions controlling format, depth, or language."),
    },
    async ({ query, sources, model, instructions }) => {
      try {
        const tools: ServerSideToolType[] =
          sources === "web"
            ? ["web_search"]
            : sources === "x"
              ? ["x_search"]
              : ["web_search", "x_search"];

        const result = await client.createResponse({
          model,
          input: query,
          instructions:
            instructions ??
            "Provide an accurate, well-structured, up-to-date answer grounded in the search results.",
          tools,
        });

        const citationSection =
          result.citations.length > 0
            ? `\n\n### Sources\n${result.citations
                .map((c, idx) =>
                  c.title ? `${idx + 1}. [${c.title}](${c.url})` : `${idx + 1}. ${c.url}`,
                )
                .join("\n")}`
            : "";

        return {
          content: [
            {
              type: "text",
              text: `${result.text}${citationSection}\n\n---\nModel: ${result.model} | Tools: ${tools.join(", ")}`,
            },
          ],
        };
      } catch (err) {
        return formatError(err);
      }
    },
  );

  // 3. grok_code_review
  server.tool(
    "grok_code_review",
    "Review, debug, or refactor code using Grok's fast coding model (defaults to grok-code-fast-1).",
    {
      code: z.string().min(1).describe("Source code snippet or file contents to inspect."),
      language: z
        .string()
        .optional()
        .describe("Programming language (e.g. typescript, python, rust, go)."),
      focus: z
        .enum(["general", "bugs", "security", "performance", "refactor"])
        .default("general")
        .describe("Primary review focus area."),
      context: z
        .string()
        .optional()
        .describe("Optional context about the codebase, constraints, or desired behavior."),
      model: z
        .string()
        .optional()
        .describe(`Optional coding model ID (defaults to ${config.codeModel}).`),
    },
    async ({ code, language, focus, context, model }) => {
      try {
        const systemPrompt = [
          "You are a senior software engineer performing a concise, actionable code review.",
          `Focus area: ${focus}.`,
          "Structure your response into: (1) Key Findings ordered by severity, (2) Concrete Fix Suggestions with minimal diffs or snippets, and (3) Edge Cases / Tests to consider.",
        ].join(" ");

        const fenceLang = language ? language.trim() : "";
        const userPrompt = [
          context ? `Context: ${context}\n` : "",
          `\`\`\`${fenceLang}\n${code}\n\`\`\``,
        ]
          .filter(Boolean)
          .join("\n");

        const result = await client.chatCompletion({
          model: model ?? config.codeModel,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
          temperature: 0.2,
        });

        return {
          content: [
            {
              type: "text",
              text: `${result.content}\n\n---\nModel: ${result.model} | Focus: ${focus}`,
            },
          ],
        };
      } catch (err) {
        return formatError(err);
      }
    },
  );

  // 4. grok_reason
  server.tool(
    "grok_reason",
    "Solve complex engineering, math, or architecture problems via xAI's Responses API with optional server-side code execution.",
    {
      problem: z.string().min(1).describe("The problem statement or architectural question."),
      enableCodeExecution: z
        .boolean()
        .default(false)
        .describe("Enable xAI server-side code_interpreter for numerical/logic verification."),
      model: z
        .string()
        .optional()
        .describe(`Optional Grok model ID (defaults to ${config.defaultModel}).`),
    },
    async ({ problem, enableCodeExecution, model }) => {
      try {
        const tools: ServerSideToolType[] = enableCodeExecution
          ? ["code_interpreter"]
          : [];

        const result = await client.createResponse({
          model,
          input: problem,
          instructions:
            "Reason step by step, verify edge cases, and present a clear, decisive conclusion.",
          tools,
        });

        return {
          content: [
            {
              type: "text",
              text: `${result.text}\n\n---\nModel: ${result.model}${enableCodeExecution ? " | Tools: code_interpreter" : ""}`,
            },
          ],
        };
      } catch (err) {
        return formatError(err);
      }
    },
  );

  // 5. grok_list_models
  server.tool(
    "grok_list_models",
    "List currently available Grok models from your xAI API account (GET /v1/models).",
    {
      filter: z
        .string()
        .optional()
        .describe("Optional case-insensitive substring filter on model IDs (e.g. 'grok-4', 'code')."),
    },
    async ({ filter }) => {
      try {
        const models = await client.listModels();
        const normalizedFilter = filter?.trim().toLowerCase();
        const filtered = normalizedFilter
          ? models.filter((m) => m.id.toLowerCase().includes(normalizedFilter))
          : models;

        if (filtered.length === 0) {
          return {
            content: [
              {
                type: "text",
                text: normalizedFilter
                  ? `No models matched filter "${filter}".`
                  : "No models returned by xAI API.",
              },
            ],
          };
        }

        const lines = filtered
          .sort((a, b) => a.id.localeCompare(b.id))
          .map((m) => `- \`${m.id}\`${m.owned_by ? ` (${m.owned_by})` : ""}`);

        return {
          content: [
            {
              type: "text",
              text: `Available xAI models (${filtered.length}):\n${lines.join("\n")}`,
            },
          ],
        };
      } catch (err) {
        return formatError(err);
      }
    },
  );

  // Resource: grok://config
  server.resource(
    "grok-config",
    "grok://config",
    {
      description: "Active non-sensitive configuration for grok-mcp-server.",
      mimeType: "application/json",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify(getPublicConfig(config), null, 2),
        },
      ],
    }),
  );

  // Prompt 1: code-audit
  server.prompt(
    "code-audit",
    "Structured security and bug audit workflow using grok_code_review.",
    {
      language: z.string().describe("Programming language of the code."),
      code: z.string().describe("Code snippet to audit."),
    },
    ({ language, code }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Use the grok_code_review tool with language="${language}" and focus="security" to audit this code, then summarize concrete fixes:\n\n\`\`\`${language}\n${code}\n\`\`\``,
          },
        },
      ],
    }),
  );

  // Prompt 2: realtime-brief
  server.prompt(
    "realtime-brief",
    "Generate a real-time briefing on any topic across both Web and X via grok_search.",
    {
      topic: z.string().describe("Topic or event to research."),
    },
    ({ topic }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Use the grok_search tool with sources="both" to research "${topic}" and synthesize key developments, developer sentiment on X, and cited links.`,
          },
        },
      ],
    }),
  );
}
