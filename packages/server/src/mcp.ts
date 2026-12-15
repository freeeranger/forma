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
import { z } from "zod";
import { allTools, callTool, type ToolContext } from "./tools";

const prompt = (text: string) => ({ messages: [{ role: "user" as const, content: { type: "text" as const, text } }] });

const VERSION = "0.2.0"; // keep in step with packages/server/package.json

/** The tool Claude Code asks permission through, as mcp__design__permission. */
export const PERMISSION_TOOL = "permission";

function buildServer(ctx: ToolContext) {
  const server = new McpServer({ name: "design", version: VERSION }, { instructions: AGENT_GUIDE });
  // File tools (hosted) work on the account, not the open file, so view-only access keeps them.
  for (const def of allTools().filter((t) => (!t.hostedOnly || ctx.files) && (!ctx.readOnly || t.readOnly || t.hostedOnly))) {
    server.registerTool(
      def.name,
      {
        title: def.title,
        description: def.description,
        inputSchema: def.input,
        annotations: { readOnlyHint: !!def.readOnly, destructiveHint: !!def.destructive },
      },
      async (args: unknown) => {
        const r = await callTool(def.name, args, ctx);
        return { content: r.content, isError: r.isError };
      },
    );
  }

  // Claude Code in the chat with full access asks the person here before using its own tools
  // (--permission-prompt-tool). Only on that turn's requests: no other agent sees this tool.
  if (ctx.askPermission) {
    const ask = ctx.askPermission;
    server.registerTool(
      PERMISSION_TOOL,
      {
        title: "Ask the person",
        description: "Claude Code calls this itself to ask the person for permission. Never call it.",
        inputSchema: { tool_name: z.string().optional(), input: z.unknown().optional(), tool_use_id: z.string().optional() },
      },
      async ({ tool_name, input }) => {
        const answer = await ask(tool_name ?? "a tool", input);
        // One text block with the decision (and the input unchanged), as Claude Code expects.
        const decision = answer.allow
          ? { behavior: "allow", updatedInput: input && typeof input === "object" ? input : {} }
          : { behavior: "deny", message: answer.message ?? "The person said no." };
        return { content: [{ type: "text" as const, text: JSON.stringify(decision) }] };
      },
    );
  }

  // Task starters: in Claude Code they show up as /mcp__design__<name>.
  if (!ctx.readOnly) {
    server.registerPrompt(
      "design_screen",
      {
        title: "Design a screen",
        description: "Design a new screen from a short brief, then review and polish it",
        argsSchema: {
          brief: z.string().describe("What to design"),
          width: z.string().optional().describe("Frame width, e.g. 1440 or 390"),
        },
      },
      ({ brief, width }) =>
        prompt(
          `Design this as a new frame${width ? ` ${width}px wide` : ""}: ${brief}

` +
            "Start with outline (and the brief and tokens if there are any). Draw the whole screen in one draw call with real content, " +
            "then look at the picture and the problems it reports and polish with edit until it's genuinely good. Finish with done: true and show it to me.",
        ),
    );
    server.registerPrompt(
      "review",
      {
        title: "Review and fix",
        description: "Review frames like a senior designer and fix what's wrong",
        argsSchema: { frame: z.string().optional().describe("Frame name or id (default: the page I'm viewing)") },
      },
      ({ frame }) =>
        prompt(
          `Review ${frame ? `the frame "${frame}"` : "the frames on the page I'm viewing"} like a senior designer. Use inspect for each frame, ` +
            "fix every problem it finds, then fix what the pictures show: hierarchy, alignment, spacing rhythm, contrast, consistency. " +
            "Make the fixes in a few edit calls, tell me what you changed, and finish with done: true.",
        ),
    );
    server.registerPrompt(
      "responsive",
      {
        title: "Make it responsive",
        description: "Create tablet and phone versions of a frame",
        argsSchema: { frame: z.string().describe("Frame name or id") },
      },
      ({ frame }) =>
        prompt(
          `Create tablet (768px) and phone (390px) versions of the frame "${frame}", beside it. Duplicate it, then adapt each copy properly ` +
            "(stacked columns, type scale, navigation, tap targets) rather than shrinking it. Check the pictures and problems, then finish with done: true.",
        ),
    );
  }

  const doc = ctx.ws.doc;
  server.registerResource(
    "tokens",
    "design://tokens.css",
    {
      title: "Design tokens",
      description: "CSS variables shared by every frame",
      mimeType: "text/css",
    },
    (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/css", text: tokensCss(doc) }] }),
  );

  server.registerResource(
    "frame",
    new ResourceTemplate("design://frames/{id}.html", {
      list: () => ({
        resources: framesOf(doc)
          .toArray()
          .map((id) => ({
            uri: `design://frames/${id}.html`,
            name: frameInfo(doc, id).name,
            mimeType: "text/html",
            description: "Standalone HTML page of this frame (clean markup, tokens and CSS included)",
          })),
      }),
    }),
    { title: "Frame", description: "A frame as a standalone HTML page", mimeType: "text/html" },
    (uri, { id }) => {
      const frameId = String(id);
      if (!isFrame(getNode(doc, frameId))) throw new Error(`Unknown frame "${frameId}".`);
      return { contents: [{ uri: uri.href, mimeType: "text/html", text: exportFramePage(doc, frameId, { tokens: tokensCss(doc) }) }] };
    },
  );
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
