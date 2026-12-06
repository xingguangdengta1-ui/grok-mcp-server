import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { GrokConfig } from "./config.js";
import { loadConfig } from "./config.js";
import { registerGrokCapabilities } from "./tools.js";
import { XaiClient } from "./xai-client.js";

export const SERVER_NAME = "grok-mcp-server";
export const SERVER_VERSION = "1.0.0";

export function createGrokMcpServer(options?: {
  config?: GrokConfig;
  client?: XaiClient;
}): McpServer {
  const config = options?.config ?? loadConfig();
  const client = options?.client ?? new XaiClient(config);

  const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION,
  });

  registerGrokCapabilities(server, client, config);

  return server;
}
