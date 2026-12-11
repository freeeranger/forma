/**
 * MCP server: how AI agents (Claude Code, Claude Desktop, Codex, Cursor,
 * claude.ai and ChatGPT connectors…) read and edit designs, using the
 * person's own AI subscription.
 *
 * Tools come from the shared registry (tools.ts). Frames and tokens are also
 * exposed as resources, so coding agents can pull a design into a codebase.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { AGENT_GUIDE, exportFramePage, frameInfo, framesOf, getNode, isFrame, tokensCss } from "@design/core";
import { allTools, callTool, type ToolContext } from "./tools";

const VERSION = "0.1.0"; // keep in step with packages/server/package.json

function buildServer(ctx: ToolContext) {
  const server = new McpServer({ name: "design", version: VERSION }, { instructions: AGENT_GUIDE });
  // File tools (hosted) work on the account, not the open file, so view-only access keeps them.
  for (const def of allTools().filter((t) => (!t.hostedOnly || ctx.files) && (!ctx.readOnly || t.readOnly || t.hostedOnly))) {
    server.registerTool(def.name, {
      title: def.title,
      description: def.description,
      inputSchema: def.input,
      annotations: { readOnlyHint: !!def.readOnly, destructiveHint: !!def.destructive },
    }, async (args: unknown) => {
      const r = await callTool(def.name, args, ctx);
      return { content: r.content, isError: r.isError };
    });
  }

  const doc = ctx.ws.doc;
  server.registerResource("tokens", "design://tokens.css", {
    title: "Design tokens",
    description: "CSS variables shared by every frame",
    mimeType: "text/css",
  }, (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/css", text: tokensCss(doc) }] }));

  server.registerResource("frame", new ResourceTemplate("design://frames/{id}.html", {
    list: () => ({
      resources: framesOf(doc).toArray().map((id) => ({
        uri: `design://frames/${id}.html`,
        name: frameInfo(doc, id).name,
        mimeType: "text/html",
        description: "Standalone HTML page of this frame (clean markup, tokens and CSS included)",
      })),
    }),
  }), { title: "Frame", description: "A frame as a standalone HTML page", mimeType: "text/html" }, (uri, { id }) => {
    const frameId = String(id);
    if (!isFrame(getNode(doc, frameId))) throw new Error(`Unknown frame "${frameId}".`);
    return { contents: [{ uri: uri.href, mimeType: "text/html", text: exportFramePage(doc, frameId, { tokens: tokensCss(doc) }) }] };
  });
  return server;
}

/** A readable agent name from the client's User-Agent, for highlights and the undo button. */
export function agentName(userAgent: string | undefined): string {
  const ua = (userAgent ?? "").toLowerCase();
  if (ua.includes("claude-code") || ua.includes("claude code")) return "Claude Code";
  if (ua.includes("claude")) return "Claude";
  if (ua.includes("codex")) return "Codex";
  if (ua.includes("cursor")) return "Cursor";
  if (ua.includes("openai") || ua.includes("chatgpt")) return "ChatGPT";
  return "Agent";
}

/**
 * Answer one MCP request. Stateless Streamable HTTP: a fresh MCP server per
 * request, all sharing one design. `allowedHosts` turns on DNS rebinding protection.
 */
export async function serveMcp(ctx: ToolContext, req: IncomingMessage, res: ServerResponse, allowedHosts?: string[]) {
  const server = buildServer(ctx);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    enableDnsRebindingProtection: !!allowedHosts,
    allowedHosts,
  });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res);
  } catch (e) {
    console.error("[design] MCP error:", e);
    if (!res.headersSent) res.writeHead(500).end();
  }
}
