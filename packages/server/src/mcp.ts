/**
 * MCP server: how AI agents (Claude Code, Claude Desktop, Codex, Cursor, …)
 * read and edit designs, using the person's own AI subscription.
 *
 * Every tool edit goes through the same operations as manual edits, tagged
 * with the "mcp" origin, so it appears live in the editor.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  AGENT_GUIDE, createFrame, deleteNodes, frameInfo, framesOf, getNode, insertHTML, layerName, moveNode, outline,
  reader, replaceNode, serialize, setAttributes, setStyles, setText, updateFrame, type OpResult,
} from "@design/core";
import { renderLayer } from "./render";
import type { DesignStore } from "./store";
import type { SyncServer } from "./sync";

export const MCP = "mcp";

const text = (t: string): CallToolResult => ({ content: [{ type: "text", text: t }] });

/** Run a tool body, turning thrown errors into tool errors the agent can read. */
const run = (fn: () => Promise<CallToolResult> | CallToolResult) => async (): Promise<CallToolResult> => {
  try {
    return await fn();
  } catch (e) {
    return { isError: true, content: [{ type: "text", text: (e as Error).message }] };
  }
};

const done = (what: string, r: OpResult, extra = "") =>
  text(
    [what + (r.ids.length ? ` ids: ${r.ids.join(", ")}` : ""), ...r.warnings.map((w) => `warning: ${w}`), extra]
      .filter(Boolean)
      .join("\n"),
  );

function buildServer(store: DesignStore, sync: SyncServer, baseUrl: string) {
  const doc = store.doc;
  const server = new McpServer({ name: "design", version: "0.0.1" }, { instructions: AGENT_GUIDE });
  const RENDER_HINT = "Call render on the frame to check how it looks.";

  server.registerTool("get_outline", {
    title: "Get layer outline",
    description: "Compact tree of frames and layers with their ids. Start here. Pass id to expand one frame or layer.",
    inputSchema: { id: z.string().optional(), depth: z.number().int().min(1).max(30).optional() },
    annotations: { readOnlyHint: true },
  }, ({ id, depth }) => run(() => text(outline(doc, id, depth ?? (id ? 12 : 6))))());

  server.registerTool("read_html", {
    title: "Read HTML",
    description: "HTML of a frame or layer, with data-id attributes. Frame CSS (<style>) is included for frames.",
    inputSchema: { id: z.string() },
    annotations: { readOnlyHint: true },
  }, ({ id }) => run(() => {
    const n = getNode(doc, id);
    if (!n) throw new Error(`Unknown layer id "${id}". Call get_outline to see current ids.`);
    const css = n.get("frame") ? frameInfo(doc, id).css : "";
    return text((css ? `<style>\n${css}\n</style>\n` : "") + serialize(reader(doc), id));
  })());

  server.registerTool("get_selection", {
    title: "Get selection",
    description: "What the person has selected in the editor right now, with each layer's HTML. Use it to resolve 'this', 'the selected', 'here'.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, () => run(() => {
    if (sync.editorCount === 0) return text("No editor is open, so nothing is selected.");
    const ids = sync.selection.ids.filter((id) => getNode(doc, id));
    if (!ids.length) return text("Nothing is selected.");
    const parts = ids.map((id) => {
      const html = serialize(reader(doc), id);
      return `#${id} (${layerName(doc, id)}):\n${html.length > 6000 ? html.slice(0, 6000) + "\n… (truncated; use read_html)" : html}`;
    });
    return text(parts.join("\n\n"));
  })());

  server.registerTool("create_frame", {
    title: "Create frame",
    description:
      "Create a new frame (screen/artboard) from HTML. The html is the frame's content. Width is the device width (default 1440). " +
      "Omit height for pages that grow with their content; set it for fixed screens. Placed right of existing frames unless x/y given.",
    inputSchema: {
      name: z.string().describe("Frame name, e.g. 'Home / Desktop'"),
      html: z.string().describe("Frame content HTML (inline styles)"),
      width: z.number().int().min(1).max(10000).optional(),
      height: z.number().int().min(1).max(20000).optional(),
      x: z.number().optional(),
      y: z.number().optional(),
      background: z.string().optional().describe("CSS background, default #ffffff"),
    },
  }, (args) => run(() => done("Created frame.", createFrame(doc, args, MCP), RENDER_HINT))());

  server.registerTool("update_frame", {
    title: "Update frame",
    description: "Rename, move (x/y on the canvas) or resize a frame. Pass height: null to make the frame hug its content.",
    inputSchema: {
      id: z.string(),
      name: z.string().optional(),
      x: z.number().optional(),
      y: z.number().optional(),
      width: z.number().min(1).nullable().optional(),
      height: z.number().min(1).nullable().optional(),
    },
  }, ({ id, ...u }) => run(() => done("Updated frame.", updateFrame(doc, id, u, MCP)))());

  server.registerTool("insert_html", {
    title: "Insert HTML",
    description: "Insert new layers from HTML into a parent layer (or frame), at index (default: end).",
    inputSchema: { parent_id: z.string(), html: z.string(), index: z.number().int().min(0).optional() },
  }, ({ parent_id, html, index }) => run(() => done("Inserted.", insertHTML(doc, parent_id, html, index, MCP), RENDER_HINT))());

  server.registerTool("replace_node", {
    title: "Replace layer",
    description: "Replace a layer and everything inside it with new HTML (exactly one root element; it keeps the layer's id). Keep data-id on children you keep.",
    inputSchema: { id: z.string(), html: z.string() },
  }, ({ id, html }) => run(() => done("Replaced.", replaceNode(doc, id, html, MCP), RENDER_HINT))());

  server.registerTool("set_styles", {
    title: "Set styles",
    description: "Set inline CSS properties on one or more layers. Use null to remove a property. Example: {\"padding\": \"24px\", \"gap\": \"12px\", \"color\": null}",
    inputSchema: {
      ids: z.array(z.string()).min(1),
      styles: z.record(z.string(), z.string().nullable()),
    },
  }, ({ ids, styles }) => run(() => done("Styled.", setStyles(doc, ids, styles, MCP)))());

  server.registerTool("set_text", {
    title: "Set text",
    description: "Replace a layer's content with plain text.",
    inputSchema: { id: z.string(), text: z.string() },
  }, ({ id, text: t }) => run(() => done("Text set.", setText(doc, id, t, MCP)))());

  server.registerTool("set_attributes", {
    title: "Set attributes",
    description: "Set or remove (null) HTML attributes, e.g. src, alt, href, placeholder, data-name (layer name).",
    inputSchema: { id: z.string(), attributes: z.record(z.string(), z.string().nullable()) },
  }, ({ id, attributes }) => run(() => done("Attributes set.", setAttributes(doc, id, attributes, MCP)))());

  server.registerTool("move_node", {
    title: "Move layer",
    description: "Move a layer into another parent (or reorder within the same parent) at index (default: end).",
    inputSchema: { id: z.string(), parent_id: z.string(), index: z.number().int().min(0).optional() },
  }, ({ id, parent_id, index }) => run(() => done("Moved.", moveNode(doc, id, parent_id, index, MCP)))());

  server.registerTool("delete_nodes", {
    title: "Delete layers",
    description: "Delete layers or whole frames.",
    inputSchema: { ids: z.array(z.string()).min(1) },
    annotations: { destructiveHint: true },
  }, ({ ids }) => run(() => done("Deleted.", deleteNodes(doc, ids, MCP)))());

  server.registerTool("render", {
    title: "Render",
    description: "Screenshot a frame or layer as PNG to check your work. Use it after visual changes.",
    inputSchema: { id: z.string(), scale: z.number().min(0.25).max(3).optional().describe("Pixel density, default 1") },
    annotations: { readOnlyHint: true },
  }, ({ id, scale }) => run(async () => {
    const { png, width, height } = await renderLayer(doc, id, store.tokens, scale ?? 1, baseUrl);
    return {
      content: [
        { type: "image", data: png.toString("base64"), mimeType: "image/png" },
        { type: "text", text: `${layerName(doc, id)} #${id}: ${width}×${height}px image` },
      ],
    };
  })());

  server.registerTool("get_tokens", {
    title: "Get design tokens",
    description: "The design tokens file (tokens.css): CSS variables usable in every frame via var(--name).",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, () => run(() => text(store.tokens))());

  server.registerTool("set_tokens", {
    title: "Set design tokens",
    description: "Replace tokens.css with new content. Keep existing variables unless asked to change them: frames may use them.",
    inputSchema: { css: z.string() },
  }, ({ css }) => run(() => {
    store.setTokens(css);
    return text(`Saved tokens.css. ${framesOf(doc).length ? RENDER_HINT : ""}`);
  })());

  return server;
}

/** Stateless Streamable HTTP: a fresh MCP server per request, all sharing one design. */
export function createMcpHandler(store: DesignStore, sync: SyncServer, port: number) {
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  return async (req: IncomingMessage, res: ServerResponse) => {
    const server = buildServer(store, sync, `http://127.0.0.1:${port}/frames/`);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      enableDnsRebindingProtection: true,
      allowedHosts: hosts,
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
  };
}
