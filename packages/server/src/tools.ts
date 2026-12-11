/**
 * The tools agents use to read and edit a design. One registry serves the
 * MCP server (Claude Code, Claude Desktop, Codex, Cursor, claude.ai…), the
 * built-in chat panel and plugins, so they all behave the same.
 *
 * Every edit runs as an AgentOrigin transaction: it shows up live in open
 * editors, gets highlighted, and can be undone as "the agent's last change".
 */
import { z } from "zod";
import {
  addComment, createComponent, createFrame, createInstance, createPage, deleteNodes, deletePage, deleteToken,
  detachInstance, exportCode, frameInfo, framesOnPage, getNode, hasPage, insertHTML, isFrame, layerName,
  listComments, listComponents, listPages, moveFramesToPage, moveNode, outline, reader, renamePage,
  replaceNode, replyToComment, resetInstance, resolveComment, serialize, setAttributes, setStyles, setText, setToken,
  setTokensCss, tokensCss, updateFrame, type Comment, type OpResult,
} from "@design/core";
import { AgentOrigin } from "./agent";
import { iconSvg, searchIcons } from "./icons";
import { captureToFrame, importFigma } from "./imports";
import { fetchPublic } from "./net";
import { renderLayer } from "./render";
import type { User } from "./sync";
import type { Workspace } from "./workspace";

export type ToolContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export type ToolOutput = { content: ToolContent[]; isError?: boolean };

export type ToolContext = {
  ws: Workspace;
  /** Shown to people: "Claude Code", "Chat", … */
  agent: string;
  /** The person the agent acts for, when known (hosted mode). */
  user?: User;
  /** A chat turn passes one origin so the whole turn is one undo step. */
  origin?: AgentOrigin;
  /** Local mode may fetch from localhost and private networks; hosted mode may not. */
  allowPrivateUrls: boolean;
  /** The Figma personal access token for import_figma, if the person saved one. */
  figmaToken?: () => string | undefined;
  /** View-only access: only read-only tools are offered. */
  readOnly?: boolean;
  /** Hosted mode's account-level MCP endpoint: the person's files, to pick which one to work on. */
  files?: FileAccess;
};

export type FileAccess = {
  list: () => { id: string; name: string; role: "edit" | "view"; active: boolean; url: string }[];
  open: (id: string) => Promise<void>;
  create: (name: string) => Promise<string>;
};

type Shape = z.ZodRawShape;
export type ToolDef<S extends Shape = Shape> = {
  name: string;
  title: string;
  description: string;
  input: S;
  readOnly?: boolean;
  destructive?: boolean;
  /** Only on hosted mode's account-level endpoint (needs ctx.files). */
  hostedOnly?: boolean;
  run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext, origin: AgentOrigin) => Promise<ToolOutput> | ToolOutput;
};

const tools: ToolDef[] = [];
function tool<S extends Shape>(def: ToolDef<S>) {
  tools.push(def as unknown as ToolDef);
}
export const allTools = (): readonly ToolDef[] => tools;
export const findTool = (name: string) => tools.find((t) => t.name === name);

export const text = (t: string): ToolOutput => ({ content: [{ type: "text", text: t }] });
const RENDER_HINT = "Call render on the frame to check how it looks.";

const done = (what: string, r: OpResult, extra = "") =>
  text([what + (r.ids.length ? ` ids: ${r.ids.join(", ")}` : ""), ...r.warnings.map((w) => `warning: ${w}`), extra].filter(Boolean).join("\n"));

/** Run a tool: validate input, attribute edits to the agent, turn errors into readable tool errors. */
export async function callTool(name: string, rawArgs: unknown, ctx: ToolContext): Promise<ToolOutput> {
  const def = findTool(name);
  if (!def) return { isError: true, content: [{ type: "text", text: `Unknown tool "${name}".` }] };
  try {
    if (ctx.readOnly && !def.readOnly && !def.hostedOnly) throw new Error("You have view-only access to this file.");
    const args = z.object(def.input).parse(rawArgs ?? {});
    const origin = ctx.origin ?? new AgentOrigin(ctx.agent, def.name);
    if (def.readOnly || ctx.origin) return await def.run(args, ctx, origin);
    return await ctx.ws.agents.step(() => def.run(args, ctx, origin));
  } catch (e) {
    const message = e instanceof z.ZodError
      ? e.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ")
      : (e as Error).message;
    return { isError: true, content: [{ type: "text", text: message }] };
  }
}

/** The page agents work on when they don't say: the one the person is looking at. */
function defaultPage(ctx: ToolContext): string | undefined {
  const page = ctx.ws.sync.currentPage(ctx.user?.id);
  return page && hasPage(ctx.ws.doc, page) ? page : undefined;
}

function requireLayer(ctx: ToolContext, id: string) {
  const n = getNode(ctx.ws.doc, id);
  if (!n) throw new Error(`Unknown layer id "${id}". Call get_outline to see current ids.`);
  return n;
}

// ---------- reading ----------

tool({
  name: "get_outline",
  title: "Get layer outline",
  description:
    "Compact tree of pages, frames and layers with their ids. Start here. Pass id to expand one frame or layer, or page to list one page.",
  input: {
    id: z.string().optional(),
    page: z.string().optional().describe("Page id (from list_pages)"),
    depth: z.number().int().min(1).max(30).optional(),
  },
  readOnly: true,
  run: ({ id, page, depth }, { ws }) => {
    if (page) {
      if (!hasPage(ws.doc, page)) throw new Error(`Unknown page "${page}".`);
      const frames = framesOnPage(ws.doc, page);
      return text(frames.length ? frames.map((f) => outline(ws.doc, f, depth ?? 6)).join("\n") : "(no frames on this page)");
    }
    return text(outline(ws.doc, id, depth ?? (id ? 12 : 6)));
  },
});

tool({
  name: "read_html",
  title: "Read HTML",
  description: "HTML of a frame or layer, with data-id attributes. Frame CSS (<style>) is included for frames.",
  input: { id: z.string() },
  readOnly: true,
  run: ({ id }, ctx) => {
    const n = requireLayer(ctx, id);
    const css = isFrame(n) ? frameInfo(ctx.ws.doc, id).css : "";
    return text((css ? `<style>\n${css}\n</style>\n` : "") + serialize(reader(ctx.ws.doc), id));
  },
});

tool({
  name: "get_selection",
  title: "Get selection",
  description: "What the person has selected in the editor right now, with each layer's HTML. Use it to resolve 'this', 'the selected', 'here'.",
  input: {},
  readOnly: true,
  run: (_args, { ws, user }) => {
    if (ws.sync.editorCount === 0) return text("No editor is open, so nothing is selected.");
    const ids = ws.sync.selection(user?.id).filter((id) => getNode(ws.doc, id));
    if (!ids.length) return text("Nothing is selected.");
    const parts = ids.map((id) => {
      const html = serialize(reader(ws.doc), id);
      return `#${id} (${layerName(ws.doc, id)}):\n${html.length > 6000 ? html.slice(0, 6000) + "\n… (truncated; use read_html)" : html}`;
    });
    return text(parts.join("\n\n"));
  },
});

tool({
  name: "render",
  title: "Render",
  description: "Screenshot a frame or layer as PNG to check your work. Use it after visual changes.",
  input: { id: z.string(), scale: z.number().min(0.25).max(3).optional().describe("Pixel density, default 1") },
  readOnly: true,
  run: async ({ id, scale }, { ws, allowPrivateUrls }) => {
    const { png, width, height } = await renderLayer(ws.doc, id, scale ?? 1, (name) => ws.readAsset(name), allowPrivateUrls);
    return {
      content: [
        { type: "image", data: png.toString("base64"), mimeType: "image/png" },
        { type: "text", text: `${layerName(ws.doc, id)} #${id}: ${width}×${height}px image` },
      ],
    };
  },
});

tool({
  name: "export_code",
  title: "Export code",
  description:
    "Clean HTML and CSS for a frame or layer, for building it in a codebase: no editor ids, tokens included. " +
    "mode 'inline' keeps inline styles (exactly as designed); 'classes' moves styles into named CSS classes.",
  input: { id: z.string(), mode: z.enum(["inline", "classes"]).optional() },
  readOnly: true,
  run: ({ id, mode }, { ws }) => {
    const { html, css } = exportCode(ws.doc, id, mode ?? "classes", tokensCss(ws.doc));
    return text(`<!-- HTML -->\n${html}\n\n/* CSS */\n${css || "/* (none) */"}`);
  },
});

// ---------- frames and layers ----------

tool({
  name: "create_frame",
  title: "Create frame",
  description:
    "Create a new frame (screen/artboard) from HTML. The html is the frame's content. Width is the device width (default 1440). " +
    "Omit height for pages that grow with their content; set it for fixed screens. Placed right of existing frames unless x/y given. " +
    "Goes on the page the person is viewing unless page is given.",
  input: {
    name: z.string().describe("Frame name, e.g. 'Home / Desktop'"),
    html: z.string().describe("Frame content HTML (inline styles)"),
    width: z.number().int().min(1).max(10000).optional(),
    height: z.number().int().min(1).max(20000).optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    background: z.string().optional().describe("CSS background, default #ffffff"),
    page: z.string().optional().describe("Page id (from list_pages)"),
  },
  run: (args, ctx, origin) =>
    done("Created frame.", createFrame(ctx.ws.doc, { ...args, page: args.page ?? defaultPage(ctx) }, origin), RENDER_HINT),
});

tool({
  name: "update_frame",
  title: "Update frame",
  description: "Rename, move (x/y on the canvas), resize, or move to another page. Pass height: null to make the frame hug its content.",
  input: {
    id: z.string(),
    name: z.string().optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    width: z.number().min(1).nullable().optional(),
    height: z.number().min(1).nullable().optional(),
    page: z.string().optional().describe("Move the frame to this page"),
  },
  run: ({ id, page, ...u }, { ws }, origin) => {
    const r = updateFrame(ws.doc, id, u, origin);
    if (page) moveFramesToPage(ws.doc, [id], page, origin);
    return done("Updated frame.", r);
  },
});

tool({
  name: "insert_html",
  title: "Insert HTML",
  description: "Insert new layers from HTML into a parent layer (or frame), at index (default: end).",
  input: { parent_id: z.string(), html: z.string(), index: z.number().int().min(0).optional() },
  run: ({ parent_id, html, index }, { ws }, origin) => done("Inserted.", insertHTML(ws.doc, parent_id, html, index, origin), RENDER_HINT),
});

tool({
  name: "replace_node",
  title: "Replace layer",
  description: "Replace a layer and everything inside it with new HTML (exactly one root element; it keeps the layer's id). Keep data-id on children you keep.",
  input: { id: z.string(), html: z.string() },
  run: ({ id, html }, { ws }, origin) => done("Replaced.", replaceNode(ws.doc, id, html, origin), RENDER_HINT),
});

tool({
  name: "set_styles",
  title: "Set styles",
  description: "Set inline CSS properties on one or more layers. Use null to remove a property. Example: {\"padding\": \"24px\", \"gap\": \"12px\", \"color\": null}",
  input: { ids: z.array(z.string()).min(1), styles: z.record(z.string(), z.string().nullable()) },
  run: ({ ids, styles }, { ws }, origin) => done("Styled.", setStyles(ws.doc, ids, styles, origin)),
});

tool({
  name: "set_text",
  title: "Set text",
  description: "Replace a layer's content with plain text.",
  input: { id: z.string(), text: z.string() },
  run: ({ id, text: t }, { ws }, origin) => done("Text set.", setText(ws.doc, id, t, origin)),
});

tool({
  name: "set_attributes",
  title: "Set attributes",
  description: "Set or remove (null) HTML attributes, e.g. src, alt, href, placeholder, data-name (layer name).",
  input: { id: z.string(), attributes: z.record(z.string(), z.string().nullable()) },
  run: ({ id, attributes }, { ws }, origin) => done("Attributes set.", setAttributes(ws.doc, id, attributes, origin)),
});

tool({
  name: "move_node",
  title: "Move layer",
  description: "Move a layer into another parent (or reorder within the same parent) at index (default: end).",
  input: { id: z.string(), parent_id: z.string(), index: z.number().int().min(0).optional() },
  run: ({ id, parent_id, index }, { ws }, origin) => done("Moved.", moveNode(ws.doc, id, parent_id, index, origin)),
});

tool({
  name: "delete_nodes",
  title: "Delete layers",
  description: "Delete layers or whole frames.",
  input: { ids: z.array(z.string()).min(1) },
  destructive: true,
  run: ({ ids }, { ws }, origin) => done("Deleted.", deleteNodes(ws.doc, ids, origin)),
});

tool({
  name: "set_link",
  title: "Set prototype link",
  description:
    "Prototype: clicking this layer in preview goes to another frame. Pass frame_id null to remove the link. " +
    "transition: instant (default), dissolve, slide-left, slide-right, slide-up.",
  input: {
    id: z.string(),
    frame_id: z.string().nullable(),
    transition: z.enum(["instant", "dissolve", "slide-left", "slide-right", "slide-up"]).optional(),
  },
  run: ({ id, frame_id, transition }, ctx, origin) => {
    if (frame_id && !isFrame(getNode(ctx.ws.doc, frame_id))) throw new Error(`"${frame_id}" is not a frame.`);
    requireLayer(ctx, id);
    return done(frame_id ? "Linked." : "Link removed.", setAttributes(ctx.ws.doc, id, {
      "data-link": frame_id,
      "data-link-transition": frame_id && transition && transition !== "instant" ? transition : null,
    }, origin));
  },
});

// ---------- pages ----------

tool({
  name: "list_pages",
  title: "List pages",
  description: "Pages in this design, with their ids and frame counts. The person's current page is marked.",
  input: {},
  readOnly: true,
  run: (_args, ctx) => {
    const current = defaultPage(ctx);
    return text(listPages(ctx.ws.doc).map((p) =>
      `page "${p.name}" #${p.id}: ${framesOnPage(ctx.ws.doc, p.id).length} frames${p.id === current ? " (person is viewing)" : ""}`,
    ).join("\n"));
  },
});

tool({
  name: "create_page",
  title: "Create page",
  description: "Add a page (e.g. 'Mobile', 'Components', 'Explorations').",
  input: { name: z.string() },
  run: ({ name }, { ws }, origin) => done("Created page.", createPage(ws.doc, name, origin)),
});

tool({
  name: "rename_page",
  title: "Rename page",
  description: "Rename a page (ids stay the same, so links and outlines keep working).",
  input: { id: z.string(), name: z.string() },
  run: ({ id, name }, { ws }, origin) => done("Renamed page.", renamePage(ws.doc, id, name, origin)),
});

tool({
  name: "delete_page",
  title: "Delete page",
  description: "Delete a page and all frames on it.",
  input: { id: z.string() },
  destructive: true,
  run: ({ id }, { ws }, origin) => done("Deleted page.", deletePage(ws.doc, id, origin)),
});

// ---------- components ----------

tool({
  name: "list_components",
  title: "List components",
  description: "Main components in this design with their ids and instance counts.",
  input: {},
  readOnly: true,
  run: (_args, { ws }) => {
    const list = listComponents(ws.doc);
    if (!list.length) return text("No components yet. Make one with create_component.");
    return text(list.map((c) => `component "${c.name}" #${c.id} (${c.instances} instances${c.frame ? `, in frame #${c.frame}` : ""})`).join("\n"));
  },
});

tool({
  name: "create_component",
  title: "Create component",
  description:
    "Turn a layer into a main component. Then use insert_instance for copies: changes to the main update every instance, " +
    "while changes made inside an instance stay as overrides. Keep mains together, e.g. on a 'Components' page.",
  input: { id: z.string(), name: z.string().optional() },
  run: ({ id, name }, { ws }, origin) => done("Component created.", createComponent(ws.doc, id, origin, name)),
});

tool({
  name: "insert_instance",
  title: "Insert instance",
  description:
    "Insert an instance of a component into a parent layer at index (default: end). It flows in the parent's layout; " +
    "pass x/y to place it absolutely instead. Edit an instance's layers to override text, styles or images.",
  input: {
    component_id: z.string(),
    parent_id: z.string(),
    index: z.number().int().min(0).optional(),
    x: z.number().optional(),
    y: z.number().optional(),
  },
  run: ({ component_id, parent_id, index, x, y }, { ws }, origin) => {
    const placed = x !== undefined && y !== undefined;
    const style: Record<string, string | null> = {
      position: placed ? "absolute" : null, left: placed ? `${Math.round(x)}px` : null, top: placed ? `${Math.round(y)}px` : null,
      right: null, bottom: null, margin: null,
    };
    return done("Inserted instance.", createInstance(ws.doc, component_id, parent_id, index, origin, { style }), RENDER_HINT);
  },
});

tool({
  name: "detach_instance",
  title: "Detach instance",
  description: "Turn an instance into ordinary layers that no longer follow the main component.",
  input: { id: z.string() },
  run: ({ id }, { ws }, origin) => done("Detached.", detachInstance(ws.doc, id, origin)),
});

tool({
  name: "reset_instance",
  title: "Reset instance",
  description: "Drop all overrides on an instance so it matches its main component again (its placement is kept).",
  input: { id: z.string() },
  run: ({ id }, { ws }, origin) => done("Reset.", resetInstance(ws.doc, id, origin)),
});

// ---------- tokens ----------

tool({
  name: "get_tokens",
  title: "Get design tokens",
  description: "The design tokens file (tokens.css): CSS variables usable in every frame via var(--name).",
  input: {},
  readOnly: true,
  run: (_args, { ws }) => text(tokensCss(ws.doc)),
});

tool({
  name: "set_tokens",
  title: "Set design tokens",
  description: "Replace tokens.css with new content. Keep existing variables unless asked to change them: frames may use them. To change one variable use set_token.",
  input: { css: z.string() },
  run: ({ css }, { ws }, origin) => {
    setTokensCss(ws.doc, css, origin);
    return text(`Saved tokens.css. ${RENDER_HINT}`);
  },
});

tool({
  name: "set_token",
  title: "Set one token",
  description: "Set (or with value null, delete) one CSS variable in tokens.css, e.g. name '--color-primary', value '#4f46e5'.",
  input: { name: z.string(), value: z.string().nullable() },
  run: ({ name, value }, { ws }, origin) => {
    if (value === null) deleteToken(ws.doc, name, origin);
    else setToken(ws.doc, name, value, origin);
    return text(`${value === null ? "Deleted" : "Set"} ${name}.`);
  },
});

// ---------- comments ----------

function formatComment(ctx: ToolContext, c: Comment): string {
  const about = c.target && getNode(ctx.ws.doc, c.target) ? ` about #${c.target} (${layerName(ctx.ws.doc, c.target)})` : "";
  const where = c.frame && getNode(ctx.ws.doc, c.frame) ? ` on frame #${c.frame} (${layerName(ctx.ws.doc, c.frame)})` : "";
  const lines = [`comment #${c.id}${where}${about}${c.resolved ? " [resolved]" : ""}`, `  ${c.author}: ${c.text}`];
  for (const r of c.replies) lines.push(`  ${r.author}${r.ai ? " (AI)" : ""}: ${r.text}`);
  return lines.join("\n");
}

tool({
  name: "get_comments",
  title: "Get comments",
  description:
    "Comments people left on the canvas. filter 'ai' (default) = open threads addressed to you with @ai that await a reply; " +
    "'open' = all unresolved; 'all' = including resolved. For @ai requests: make the change, then reply_to_comment (with resolve: true when done).",
  input: { filter: z.enum(["ai", "open", "all"]).optional() },
  readOnly: true,
  run: ({ filter }, ctx) => {
    const f = filter ?? "ai";
    const list = listComments(ctx.ws.doc, { includeResolved: f === "all", aiOnly: f === "ai" });
    if (!list.length) return text(f === "ai" ? "No open @ai comments." : "No comments.");
    return text(list.map((c) => formatComment(ctx, c)).join("\n\n"));
  },
});

tool({
  name: "reply_to_comment",
  title: "Reply to comment",
  description: "Reply in a comment thread, e.g. to say what you changed. resolve: true closes the thread.",
  input: { id: z.string(), text: z.string(), resolve: z.boolean().optional() },
  run: ({ id, text: t, resolve }, ctx, origin) => {
    replyToComment(ctx.ws.doc, id, { author: ctx.agent, text: t, ai: true }, origin);
    if (resolve) resolveComment(ctx.ws.doc, id, true, origin);
    return text(resolve ? "Replied and resolved." : "Replied.");
  },
});

tool({
  name: "resolve_comment",
  title: "Resolve comment",
  description: "Mark a comment thread as resolved.",
  input: { id: z.string() },
  run: ({ id }, { ws }, origin) => {
    resolveComment(ws.doc, id, true, origin);
    return text("Resolved.");
  },
});

tool({
  name: "add_comment",
  title: "Add comment",
  description: "Leave a comment pinned to a frame (optionally about a layer), e.g. a question for the person or a note on a decision.",
  input: { frame_id: z.string(), text: z.string(), target_id: z.string().optional(), x: z.number().optional(), y: z.number().optional() },
  run: ({ frame_id, text: t, target_id, x, y }, ctx, origin) => {
    const id = addComment(ctx.ws.doc, { frame: frame_id, target: target_id ?? null, x: x ?? 24, y: y ?? 24, author: ctx.agent, text: t, ai: true }, origin);
    return text(`Comment added. id: ${id}`);
  },
});

// ---------- icons and images ----------

tool({
  name: "search_icons",
  title: "Search icons",
  description: "Search 200,000+ open-source icons (Iconify). Returns names like lucide:arrow-right for insert_icon. prefix limits to one set (lucide, tabler, ph, mdi, heroicons…).",
  input: { query: z.string(), limit: z.number().int().min(1).max(100).optional(), prefix: z.string().optional() },
  readOnly: true,
  run: async ({ query, limit, prefix }) => {
    const r = await searchIcons(query, { limit: limit ?? 24, prefixes: prefix ? [prefix] : undefined });
    return text(r.icons.length ? r.icons.join("\n") : `No icons for "${query}".`);
  },
});

tool({
  name: "insert_icon",
  title: "Insert icon",
  description: "Insert an icon (from search_icons) as inline SVG into a parent layer. It uses currentColor, so set color on it or its parent.",
  input: {
    name: z.string().describe("e.g. lucide:arrow-right"),
    parent_id: z.string(),
    index: z.number().int().min(0).optional(),
    size: z.number().int().min(8).max(512).optional(),
    color: z.string().optional(),
  },
  run: async ({ name, parent_id, index, size, color }, { ws }, origin) => {
    let svg = await iconSvg(name, size ?? 24);
    svg = svg.replace("<svg", `<svg style="flex-shrink: 0${color ? `; color: ${color.replace(/"/g, "'")}` : ""}"`);
    return done("Inserted icon.", insertHTML(ws.doc, parent_id, svg, index, origin), RENDER_HINT);
  },
});

tool({
  name: "list_assets",
  title: "List images",
  description: "Images in the design's assets folder. Use their src in <img src> or background-image: url(...).",
  input: {},
  readOnly: true,
  run: async (_args, { ws }) => {
    const list = await ws.listAssets();
    return text(list.length ? list.map((a) => `${a.src} (${Math.round(a.size / 1024)} KB)`).join("\n") : "No images yet.");
  },
});

tool({
  name: "add_image",
  title: "Add image from URL",
  description: "Download an image into the design's assets folder (so it keeps working offline). Returns the src to use in <img src>.",
  input: { url: z.string() },
  run: async ({ url }, ctx) => {
    const { data, contentType } = await fetchPublic(url, { allowPrivate: ctx.allowPrivateUrls, accept: "image/*" });
    const type = contentType.split(";")[0].trim() || "application/octet-stream";
    if (!type.startsWith("image/")) throw new Error(`That URL is ${type || "not an image"}, not an image.`);
    const src = await ctx.ws.saveAsset(data, type);
    return text(`Saved. Use src="${src}"`);
  },
});

// ---------- versions ----------

tool({
  name: "save_version",
  title: "Save version",
  description: "Save a named version of the whole design to version history (e.g. before a big change). People can restore it from the editor.",
  input: { name: z.string() },
  run: async ({ name }, ctx) => {
    const v = await ctx.ws.versions.create({ name, author: ctx.agent });
    return text(`Saved version "${v?.name ?? name}".`);
  },
});

// ---------- imports ----------

tool({
  name: "capture_url",
  title: "Capture web page",
  description:
    "Capture a live web page into a new frame of editable layers (HTML with inline styles), e.g. to redesign an existing site. " +
    "width is the browser width (default 1440).",
  input: { url: z.string(), width: z.number().int().min(320).max(3840).optional(), name: z.string().optional(), page: z.string().optional() },
  run: async ({ url, width, name, page }, ctx, origin) => {
    const r = await captureToFrame(ctx.ws, url, { width, name, page: page ?? defaultPage(ctx), allowPrivate: ctx.allowPrivateUrls }, origin);
    return done("Captured into a new frame.", { ids: [r.id], warnings: r.warnings.slice(0, 10) }, RENDER_HINT);
  },
});

tool({
  name: "import_figma",
  title: "Import from Figma",
  description:
    "Import a Figma file (or one node, if the URL has node-id) as new pages and frames, with auto layout, styles, text, images, vectors and components. " +
    "Needs a Figma personal access token, saved by the person in settings or passed as token.",
  input: { url: z.string().describe("figma.com/design/… or file key"), token: z.string().optional() },
  run: async ({ url, token }, ctx, origin) => {
    const r = await importFigma(ctx.ws, url, token ?? ctx.figmaToken?.() ?? "", origin);
    return text([
      `Imported ${r.frames.length} frames on ${r.pages.length} new page${r.pages.length === 1 ? "" : "s"} (${r.pages.join(", ")}).`,
      ...r.warnings.slice(0, 15).map((w) => `warning: ${w}`),
    ].join("\n"));
  },
});

// ---------- files (hosted, account-level endpoint) ----------

tool({
  name: "list_files",
  title: "List files",
  description: "Design files you can open. Tools work on the active file: the one marked active (the person's open file, or the one you opened).",
  input: {},
  readOnly: true,
  hostedOnly: true,
  run: (_args, ctx) =>
    text(ctx.files!.list().map((f) => `file "${f.name}" #${f.id}${f.role === "view" ? " (view only)" : ""}${f.active ? " [active]" : ""} ${f.url}`).join("\n") || "No files yet."),
});

tool({
  name: "open_file",
  title: "Open file",
  description: "Make a file the active one; following tool calls work on it.",
  input: { id: z.string() },
  hostedOnly: true,
  readOnly: true,
  run: async ({ id }, ctx) => {
    await ctx.files!.open(id);
    return text(`Opened #${id}. Call get_outline to see it.`);
  },
});

tool({
  name: "create_file",
  title: "Create file",
  description: "Create a new design file and make it active.",
  input: { name: z.string() },
  hostedOnly: true,
  run: async ({ name }, ctx) => {
    const id = await ctx.files!.create(name);
    return text(`Created and opened file #${id}.`);
  },
});
