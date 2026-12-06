#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createGrokMcpServer, SERVER_NAME, SERVER_VERSION } from "./server.js";

function printHelp(): void {
  process.stdout.write(
    [
      `${SERVER_NAME} v${SERVER_VERSION}`,
      "",
      "Model Context Protocol (MCP) server for xAI Grok.",
      "",
      "Usage:",
      "  grok-mcp-server [--help | --version]",
      "",
      "Environment Variables:",
      "  XAI_API_KEY         Required xAI API key (https://console.x.ai)",
      "  XAI_BASE_URL        Optional API base URL (default: https://api.x.ai/v1)",
      "  XAI_DEFAULT_MODEL   Optional default model (default: grok-4-latest)",
      "  XAI_CODE_MODEL      Optional coding model (default: grok-code-fast-1)",
      "  XAI_TIMEOUT_MS      Optional request timeout in ms (default: 60000)",
      "",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes("--version") || args.includes("-v")) {
    process.stdout.write(`${SERVER_VERSION}\n`);
    return;
  }
  if (args.includes("--help") || args.includes("-h")) {
    printHelp();
    return;
  }

  const server = createGrokMcpServer();
  const transport = new StdioServerTransport();

  const shutdown = async () => {
    try {
      await server.close();
    } finally {
      process.exit(0);
    }
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  await server.connect(transport);
  console.error(`${SERVER_NAME} v${SERVER_VERSION} running on stdio`);
}

main().catch((err) => {
  console.error("Fatal error starting grok-mcp-server:", err);
  process.exit(1);
});
