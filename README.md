# grok-mcp-server

A lightweight, strictly typed **Model Context Protocol (MCP)** server for **xAI Grok**, built with TypeScript and the official `@modelcontextprotocol/sdk`.

Connect Claude Desktop, Cursor, Windsurf, VS Code, or any MCP-compatible AI coding agent directly to xAI's **Responses API**, **Chat Completions API**, live **Web & X Search**, **Grok Code Fast**, and live model discovery.

## Features

- **Real-Time Web & X Search (`grok_search`)**: Uses xAI's `/v1/responses` endpoint with native server-side `web_search` and `x_search` tools and automatically extracts deduplicated source citations.
- **Fast Code Review (`grok_code_review`)**: Defaults to `grok-code-fast-1` with structured focus modes (`general`, `bugs`, `security`, `performance`, `refactor`).
- **General Chat (`grok_chat`)**: OpenAI-compatible `/v1/chat/completions` support with configurable model, system prompt, temperature, and token limits.
- **Deep Reasoning & Verification (`grok_reason`)**: Step-by-step problem solving via `/v1/responses` with optional server-side `code_interpreter`.
- **Dynamic Model Discovery (`grok_list_models`)**: Queries `GET /v1/models` live with substring filtering so you always see what models are enabled on your xAI account.
- **MCP Resource & Prompts**: Exposes `grok://config` (non-sensitive runtime status) plus reusable `code-audit` and `realtime-brief` prompt templates.
- **Resilient HTTP Client**: Zero heavy HTTP dependencies (uses native Node.js `fetch`), request timeouts, and automatic backoff retries on transient `429` / `5xx` responses.

## Requirements

- **Node.js** `>= 20.0.0`
- An **xAI API key** from [console.x.ai](https://console.x.ai)

## Quick Start

```bash
git clone https://github.com/xingguangdengta1-ui/grok-mcp-server.git
cd grok-mcp-server
npm install
npm run build
```

Set your API key and verify the CLI:

```bash
export XAI_API_KEY="xai-..."
node dist/index.js --help
```

## Client Configuration

### Claude Desktop / Cursor / VS Code MCP

Add the following entry to your MCP configuration file (e.g. `claude_desktop_config.json` or `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "grok": {
      "command": "node",
      "args": ["/absolute/path/to/grok-mcp-server/dist/index.js"],
      "env": {
        "XAI_API_KEY": "xai-your-api-key-here",
        "XAI_DEFAULT_MODEL": "grok-4-latest",
        "XAI_CODE_MODEL": "grok-code-fast-1"
      }
    }
  }
}
```

## Tools Reference

| Tool | Endpoint | Description |
| --- | --- | --- |
| `grok_chat` | `POST /v1/chat/completions` | Chat with any Grok model with optional system prompt, temperature, and max tokens. |
| `grok_search` | `POST /v1/responses` | Live grounded search across `web`, `x`, or `both` with automatic citation extraction. |
| `grok_code_review` | `POST /v1/chat/completions` | Code review, security audit, and refactoring powered by `grok-code-fast-1`. |
| `grok_reason` | `POST /v1/responses` | Multi-step reasoning with optional server-side `code_interpreter`. |
| `grok_list_models` | `GET /v1/models` | List available xAI models with optional case-insensitive filter. |

### Resources & Prompts

- **Resource `grok://config`**: Returns JSON metadata about the active base URL, default models, timeout, and whether `XAI_API_KEY` is configured (never exposes the secret key).
- **Prompt `code-audit`**: Security and bug review workflow backed by `grok_code_review`.
- **Prompt `realtime-brief`**: Real-time research briefing workflow backed by `grok_search`.

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `XAI_API_KEY` | *(required)* | Bearer token from [console.x.ai](https://console.x.ai). |
| `XAI_BASE_URL` | `https://api.x.ai/v1` | xAI API base URL (set `https://us.api.x.ai/v1` for US regional endpoint). |
| `XAI_DEFAULT_MODEL` | `grok-4-latest` | Default model for `grok_chat`, `grok_search`, and `grok_reason`. |
| `XAI_CODE_MODEL` | `grok-code-fast-1` | Default coding model for `grok_code_review`. |
| `XAI_TIMEOUT_MS` | `60000` | Per-request timeout in milliseconds. |
| `XAI_MAX_RETRIES` | `2` | Maximum retries on `429` / `5xx` or transient network failures (0–5). |

## Development & Testing

```bash
# Typecheck source and tests
npm run typecheck

# Compile TypeScript to dist/
npm run build

# Run unit + end-to-end MCP InMemoryTransport tests
npm test
```

## Architecture

```text
src/
├── config.ts      # Environment parsing & safe public config projection
├── xai-client.ts  # Native fetch xAI API client with retries, timeouts & citation parsing
├── tools.ts       # MCP tool, resource, and prompt registrations (Zod schemas)
├── server.ts      # Reusable McpServer factory for stdio & in-memory testing
└── index.ts       # Stdio CLI entry point (--help, --version, graceful shutdown)
test/
├── xai-client.test.ts
└── tools.test.ts
```

## License

[MIT](./LICENSE)
