/**
 * The tools agents use to read and edit a design. One registry serves the
 * MCP server (Claude Code, Claude Desktop, Codex, Cursor, claude.ai…), the
 * built-in chat and imports, so they all behave the same.
 *
 * Shaped for fast, good iteration: a few big verbs (draw HTML, edit many
 * layers at once) that answer with a picture and the problems a reviewer
 * would catch, so an agent sees what it did without extra calls. Every call
 * can carry `context` (what the person asked for): it labels the agent's
 * task in the editor and makes the task one "Undo AI" step; `done` ends it.
 */
import { z } from "zod";
import {
  addComment, BREAKPOINTS, briefText, createComponent, createPage, deleteNodes, deletePage, deleteToken, draw, editLayers, exportCode,
  frameInfo, frameOf, framesOnPage, getNode, GUIDE_TOPICS, hasPage, isFrame, isInside, layerName, listComments, listComponents, listPages,
  normColor, outline, parentOf, parseTokenModes, reader, renamePage, replyToComment, resolveComment, searchLayers, serialize, setBrief,
  setToken, setTokensCss, styleOf, childrenOf, pageOf, pasteHTML, serializeForClipboard, swapStyles, tokensCss,
  addVariant, componentProps, createComponentSet, formatVariant, isComponent, listComponentSets, parseVariant, setOfMain,
  variantOf, variantProps, variantsOf,
  attrsOf, discardVariations, keepVariation, makeVariations, variationOf, variationSetOf,
  type Comment, type LayerChange, type OpResult,
} from "@design/core";
import { AgentOrigin } from "./agent";
import { findFonts, importUsedFonts } from "./fonts";
import { searchIcons } from "./icons";
import { captureToFrame, importFigma } from "./imports";
import { findImages, resolveIcons } from "./media";
import { fetchPublic } from "./net";
import type { User } from "./sync";
import { View, withView, type Inspection, type Problem } from "./view";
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
  /** Where agents report capabilities they missed (report_gap). */
  reportGap?: (text: string) => void;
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

/** Accepted by every tool: what the person asked for. Writes also take done. */
const COMMON = {
  context: z.string().max(300).optional().describe("One sentence: what the person asked for (the same for every call of this task). Shown to them; labels the undo step."),
};
const WRITE = {
  ...COMMON,
  done: z.boolean().optional().describe("true on your last change of the task."),
};

const tools: ToolDef[] = [];
function tool<S extends Shape>(def: ToolDef<S>) {
  const input = { ...def.input, ...(def.readOnly ? COMMON : WRITE) };
  tools.push({ ...def, input } as unknown as ToolDef);
}
export const allTools = (): readonly ToolDef[] => tools;
export const findTool = (name: string) => tools.find((t) => t.name === name);

export const text = (t: string): ToolOutput => ({ content: [{ type: "text", text: t }] });
const lines = (...ls: (string | number | false | null | undefined)[]) => text(ls.filter((l): l is string => typeof l === "string" && !!l).join("\n"));

/** Run a tool: validate input, attribute edits to the agent's task, turn errors into readable tool errors. */
export async function callTool(name: string, rawArgs: unknown, ctx: ToolContext): Promise<ToolOutput> {
  const def = findTool(name);
  if (!def) return { isError: true, content: [{ type: "text", text: `Unknown tool "${name}". Call guide for how to work here.` }] };
  try {
    if (ctx.readOnly && !def.readOnly && !def.hostedOnly) throw new Error("You have view-only access to this file.");
    const args = z.object(def.input).parse(rawArgs ?? {}) as Record<string, unknown>;
    const context = typeof args.context === "string" ? args.context : undefined;
    if (ctx.origin) return await def.run(args as never, ctx, ctx.origin); // a chat turn: it groups its own edits
    const label = ctx.ws.tasks.touch(ctx.agent, context, !def.readOnly);
    if (def.readOnly && def.name !== "finish") return await def.run(args as never, ctx, new AgentOrigin(ctx.agent, label || def.title));
    const out = await def.run(args as never, ctx, new AgentOrigin(ctx.agent, label || def.title));
    if (args.done === true || def.name === "finish") {
      // A last look before the task closes: what's still wrong anywhere it changed.
      const review = await taskReview(ctx);
      ctx.ws.tasks.end(ctx.agent);
      if (review) out.content.splice(1, 0, { type: "text", text: review });
    }
    return out;
  } catch (e) {
    const message = e instanceof z.ZodError
      ? e.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ")
      : (e as Error).message;
    return { isError: true, content: [{ type: "text", text: message }] };
  }
}

// ---------- shared helpers ----------

/** The page agents work on when they don't say: the one the person is looking at. */
function defaultPage(ctx: ToolContext): string | undefined {
  const page = ctx.ws.sync.currentPage(ctx.user?.id);
  return page && hasPage(ctx.ws.doc, page) ? page : undefined;
}

/** Frames whose styles or CSS use any of these variables (for feedback after token changes), else the page in view. */
function framesUsing(ctx: ToolContext, names: string[], max = 2): string[] {
  const doc = ctx.ws.doc;
  const pages = defaultPage(ctx) ? [defaultPage(ctx)!, ...listPages(doc).map((p) => p.id)] : listPages(doc).map((p) => p.id);
  const all = [...new Set(pages.flatMap((p) => framesOnPage(doc, p)))];
  if (!names.length) return all.slice(0, max);
  const uses = (frame: string) => {
    let hit = names.some((n) => frameInfo(doc, frame).css.includes(`var(${n}`));
    const walk = (id: string) => {
      if (hit) return;
      const n = getNode(doc, id);
      if (!n || n.get("type") !== "element") return;
      for (const [, v] of styleOf(n)?.entries() ?? []) if (names.some((name) => v.includes(`var(${name}`))) hit = true;
      for (const c of childrenOf(n)?.toArray() ?? []) walk(c);
    };
    walk(frame);
    return hit;
  };
  const using = all.filter(uses);
  return (using.length ? using : all).slice(0, max);
}

function requireLayer(ctx: ToolContext, id: string) {
  const n = getNode(ctx.ws.doc, id);
  if (!n) throw new Error(`No layer #${id} (deleted, or a typo). Call outline or search for current ids.`);
  return n;
}

const viewSource = (ctx: ToolContext) => ({ doc: ctx.ws.doc, assets: (name: string) => ctx.ws.readAsset(name), allowPrivate: ctx.allowPrivateUrls });

// Rendered layout per frame, reused until the design changes.
const layoutCache = new WeakMap<Workspace, { version: number; frames: Map<string, Inspection> }>();
function cacheFor(ws: Workspace) {
  let c = layoutCache.get(ws);
  if (!c || c.version !== ws.version) layoutCache.set(ws, (c = { version: ws.version, frames: new Map() }));
  return c.frames;
}

/** Layout and review for frames, rendering the ones not cached. Returns null when rendering isn't possible. */
async function layoutOf(ctx: ToolContext, frames: string[]): Promise<Map<string, Inspection> | null> {
  const cache = cacheFor(ctx.ws);
  const missing = frames.filter((f) => !cache.has(f));
  if (missing.length) {
    try {
      await withView(viewSource(ctx), missing, { scale: 0.25 }, async (v) => {
        for (const f of missing) cache.set(f, await v.inspect(f));
      });
    } catch {
      return null;
    }
  }
  return new Map(frames.map((f) => [f, cache.get(f)!]));
}

const PICTURE_WIDTH = 800;

/** Problems left in every frame this agent's task changed, or "" when there are none. */
async function taskReview(ctx: ToolContext): Promise<string> {
  const doc = ctx.ws.doc;
  const frames = ctx.ws.tasks.framesOf(ctx.agent).filter((f) => isFrame(getNode(doc, f)));
  if (!frames.length) return "";
  const layout = await layoutOf(ctx, frames.slice(0, 8));
  if (!layout) return "";
  const parts = [...layout].filter(([, i]) => i.problems.some((p) => p.severity === "error"))
    .map(([f, i]) => `"${layerName(doc, f)}":\n${formatProblems(doc, i.problems.filter((p) => p.severity === "error"), [], 6).join("\n")}`);
  return parts.length
    ? `Before you call it done, problems remain in frames this task changed:\n${parts.join("\n")}\nFix them (edit), unless they're deliberate.`
    : `Final check: no problems in the ${frames.length} frame${frames.length === 1 ? "" : "s"} this task changed.`;
}

function formatProblems(doc: ToolContext["ws"]["doc"], problems: Problem[], focus: string[], max: number): string[] {
  if (!problems.length) return [];
  const inFocus = (p: Problem) => focus.some((f) => p.id === f || isInside(doc, p.id, f) || isInside(doc, f, p.id));
  const sorted = [...problems].sort((a, b) =>
    Number(!inFocus(a)) - Number(!inFocus(b)) || Number(a.severity !== "error") - Number(b.severity !== "error"));
  const shown = sorted.slice(0, max).map((p) => `- ${p.severity === "error" ? "" : "(minor) "}#${p.id} "${p.name}": ${p.message}`);
  const rest = sorted.length - shown.length;
  return [...shown, ...(rest > 0 ? [`- … and ${rest} more (inspect for all)`] : [])];
}

/** The section of a frame a change is in (its child of the frame), for a closer picture; the frame itself when it spans sections. */
function pictureTarget(doc: ToolContext["ws"]["doc"], frame: string, focus: string[], insp: Inspection | undefined): string {
  const tops = new Set<string>();
  for (const id of focus) {
    if (!getNode(doc, id) || frameOf(doc, id) !== frame) continue;
    if (id === frame) return frame;
    let cur = id;
    for (let p = parentOf(getNode(doc, cur)!); p && p !== frame; p = parentOf(getNode(doc, p)!)) cur = p;
    tops.add(cur);
  }
  if (tops.size !== 1) return frame;
  const [top] = tops;
  const fb = insp?.boxes.get(frame);
  const tb = insp?.boxes.get(top);
  // A section that's most of the frame anyway: show the frame.
  return fb && tb && tb.h * tb.w < 0.6 * fb.h * fb.w ? top : frame;
}

/**
 * What a change answers with: a picture of where it happened and the
 * problems the review finds there. look: false skips rendering (for quick
 * batches; look on the last one).
 */
async function feedback(ctx: ToolContext, frames: string[], focus: string[], look: boolean | undefined): Promise<ToolContent[]> {
  const doc = ctx.ws.doc;
  const live = [...new Set(frames)].filter((f) => isFrame(getNode(doc, f)));
  if (!ctx.origin) ctx.ws.tasks.noteFrames(ctx.agent, live);
  if (!live.length) return [];
  const shown = live.slice(0, 3);
  const out: ToolContent[] = [];
  const notes: string[] = [];
  try {
    await withView(viewSource(ctx), shown, look === false ? { scale: 0.25 } : { pictureWidth: PICTURE_WIDTH }, async (v: View) => {
      const cache = cacheFor(ctx.ws);
      for (const f of shown) {
        const insp = await v.inspect(f);
        cache.set(f, insp);
        // The review always comes back (it's cheap text); the picture only with look.
        if (look !== false) {
          const target = pictureTarget(doc, f, focus, insp);
          const b = insp.boxes.get(target);
          const pic = await v.picture(target, target === f ? 3 : 2);
          const what = target === f ? `frame "${layerName(doc, f)}"` : `"${layerName(doc, target)}" in "${layerName(doc, f)}"`;
          notes.push(`Picture: ${what}${b ? ` (${b.w}×${b.h})` : ""}${pic.cut ? ", top part only (render a section to see the rest)" : ""}.`);
          for (const c of pic.chunks) out.push({ type: "image", data: c.png.toString("base64"), mimeType: "image/png" });
        }
        const problems = formatProblems(doc, insp.problems, focus, 8);
        notes.push(problems.length ? `Problems in "${layerName(doc, f)}":\n${problems.join("\n")}` : `No problems found in "${layerName(doc, f)}".`);
      }
    });
  } catch (e) {
    notes.push(`(Couldn't render for a picture: ${(e as Error).message.split("\n")[0]})`);
  }
  if (live.length > shown.length) notes.push(`${live.length - shown.length} more frames changed (render them to check).`);
  return [{ type: "text", text: notes.join("\n") }, ...out];
}

const fmtIds = (named: { id: string; name: string }[], max = 40) =>
  named.slice(0, max).map((n) => `${n.name} #${n.id}`).join(", ") + (named.length > max ? `, … ${named.length - max} more` : "");

// ---------- orienting ----------

tool({
  name: "outline",
  title: "Outline",
  description:
    "Start here. The design's pages, frames and layers (ids, names, tags, real sizes, layout, text), plus what the person is " +
    "viewing and has selected, and whether there's a brief. Pass id to expand one frame or layer, page for one page.",
  input: {
    id: z.string().optional().describe("A frame or layer to expand"),
    page: z.string().optional().describe("Only this page (page id)"),
    depth: z.number().int().min(1).max(30).optional().describe("Levels of nesting (default 6; 12 with id)"),
  },
  readOnly: true,
  run: async ({ id, page, depth }, ctx) => {
    const doc = ctx.ws.doc;
    if (id) requireLayer(ctx, id);
    if (page && !hasPage(doc, page)) throw new Error(`No page #${page}. pages lists them.`);
    const frames = id ? [frameOf(doc, id)].filter((f): f is string => !!f) : (page ? framesOnPage(doc, page) : listPages(doc).flatMap((p) => framesOnPage(doc, p.id)));
    const layout = await layoutOf(ctx, frames.slice(0, 16));
    const boxes = new Map([...(layout?.values() ?? [])].flatMap((i) => [...i.boxes]));
    const head: string[] = [];
    if (!id) {
      const viewing = defaultPage(ctx);
      const sel = ctx.ws.sync.editorCount ? ctx.ws.sync.selection(ctx.user?.id).filter((s) => getNode(doc, s)) : [];
      if (viewing) head.push(`The person is viewing page "${listPages(doc).find((p) => p.id === viewing)?.name}" #${viewing}${sel.length ? `; selected: ${sel.slice(0, 8).map((s) => `"${layerName(doc, s)}" #${s}`).join(", ")}` : ""}.`);
      else if (!ctx.ws.sync.editorCount) head.push("No editor is open right now.");
      const brief = briefText(doc).trim();
      head.push(brief ? `Design brief: ${brief.split("\n").length} lines (read it with brief before designing).` : "No design brief yet (set_brief records one).");
      const tk = parseTokenModes(tokensCss(doc));
      const comps = listComponents(doc);
      head.push(`${tk.tokens.length} tokens${tk.modes.length ? ` (modes: ${tk.modes.join(", ")})` : ""}; ${comps.length} components.`);
      const ai = listComments(doc, { aiOnly: true }).length;
      if (ai) head.push(`${ai} comment${ai === 1 ? "" : "s"} addressed to AI (comments).`);
      head.push("");
    }
    const body = outline(doc, id, depth ?? (id ? 12 : 6), { boxes, pages: page ? [page] : undefined, maxLines: 400 });
    return text(head.join("\n") + body + (layout ? "" : "\n(Sizes unavailable: rendering isn't set up.)"));
  },
});

tool({
  name: "search",
  title: "Search layers",
  description:
    "Find layers by words (name, text, tag, id, alt, link), kind, or style: e.g. every layer using a color " +
    "({ property: \"color\", value: \"#2563eb\" } matches it in any spelling and in backgrounds and borders), every font, every image.",
  input: {
    query: z.string().optional(),
    kind: z.enum(["frame", "text", "image", "icon", "component", "instance", "container"]).optional(),
    style: z.object({ property: z.string().optional(), value: z.string().optional() }).optional(),
    within: z.string().optional().describe("Only inside this frame or layer"),
    page: z.string().optional(),
    limit: z.number().int().min(1).max(200).optional(),
  },
  readOnly: true,
  run: ({ query, kind, style, within, page, limit }, ctx) => {
    if (!query && !kind && !style) throw new Error("Give query, kind or style.");
    const doc = ctx.ws.doc;
    const { hits, total } = searchLayers(doc, { query, kind, style, within, page, limit });
    if (!hits.length) return text("Nothing matches.");
    return lines(
      `${total} match${total === 1 ? "" : "es"}${total > hits.length ? ` (first ${hits.length})` : ""}:`,
      ...hits.map((h) => `${h.kind} "${h.name}" #${h.id} <${h.tag}>${h.frame && h.frame !== h.id ? ` in "${layerName(doc, h.frame)}"` : ""}${h.text ? ` “${h.text}”` : ""}${h.match ? ` [${h.match}]` : ""}`),
    );
  },
});

tool({
  name: "read",
  title: "Read HTML",
  description: "A frame's or layer's HTML with data-id attributes (layer ids), and a frame's <style> CSS. For rewriting part of a design with draw replace.",
  input: { id: z.string() },
  readOnly: true,
  run: ({ id }, ctx) => {
    const n = requireLayer(ctx, id);
    const css = isFrame(n) ? frameInfo(ctx.ws.doc, id).css : "";
    return text((css ? `<style>\n${css}\n</style>\n` : "") + serialize(reader(ctx.ws.doc), id));
  },
});

tool({
  name: "inspect",
  title: "Inspect",
  description:
    "Review a frame (or the frame holding a layer) as rendered: every problem found (text cut off or spilling out, layers outside " +
    "the frame or their parent, overlapping text, contrast, small text and targets, broken images, fonts not loading), the fonts and " +
    "colors in use, and the layers with their real sizes.",
  input: { id: z.string() },
  readOnly: true,
  run: async ({ id }, ctx) => {
    const doc = ctx.ws.doc;
    requireLayer(ctx, id);
    const frame = frameOf(doc, id);
    if (!frame) throw new Error(`#${id} isn't in a frame.`);
    const layout = await layoutOf(ctx, [frame]);
    if (!layout) throw new Error("Rendering isn't available here (run `npx playwright install chromium` once).");
    const insp = layout.get(frame)!;
    const scoped = id === frame ? insp.problems : insp.problems.filter((p) => p.id === id || isInside(doc, p.id, id));
    const problems = formatProblems(doc, scoped, [id], 40);
    // Colors written as literals where tokens exist: candidates for var(--…).
    const literal = new Map<string, number>();
    const walk = (nid: string) => {
      const n = getNode(doc, nid);
      if (!n || n.get("type") !== "element") return;
      for (const [, v] of styleOf(n)?.entries() ?? []) {
        for (const c of v.match(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g) ?? []) {
          const k = normColor(c) ?? c;
          literal.set(k, (literal.get(k) ?? 0) + 1);
        }
      }
      for (const c of childrenOf(n)?.toArray() ?? []) walk(c);
    };
    walk(id);
    const colorTokens = parseTokenModes(tokensCss(doc)).tokens.filter((t) => t.kind === "color").length;
    const colors = [...literal].sort((a, b) => b[1] - a[1]);
    return lines(
      problems.length ? `Problems (${scoped.length}):\n${problems.join("\n")}` : "No problems found.",
      `Fonts: ${insp.fonts.map((f) => `${f.family}${f.loaded ? "" : " (NOT loaded)"}`).join(", ") || "none"}.`,
      colors.length && `Colors written directly${colorTokens ? " (not tokens)" : ""}: ${colors.slice(0, 12).map(([c, n]) => `${c} ×${n}`).join(", ")}${colors.length > 12 ? ", …" : ""}.`,
      "",
      outline(doc, id, 10, { boxes: insp.boxes, maxLines: 250 }),
    );
  },
});

tool({
  name: "render",
  title: "Render",
  description: "A picture of any frame or layer, e.g. a close-up of a section, or a frame you haven't changed. scale 2 for fine detail. at: see a responsive frame at tablet (768) or phone (390) width, with its data-style-tablet/phone styles.",
  input: {
    id: z.string(),
    scale: z.number().min(0.25).max(3).optional().describe("Default: fits ~800px wide"),
    at: z.enum(["tablet", "phone"]).optional().describe("Draw the frame at this breakpoint's width"),
  },
  readOnly: true,
  run: async ({ id, scale, at }, ctx) => {
    requireLayer(ctx, id);
    const doc = ctx.ws.doc;
    const width = at ? BREAKPOINTS.find((b) => b.key === at)!.preview : undefined;
    return withView(viewSource(ctx), [id], { ...(scale ? { scale } : { pictureWidth: PICTURE_WIDTH }), width }, async (v) => {
      const pic = await v.picture(id, 4);
      const frame = frameOf(doc, id)!;
      const insp = await v.inspect(frame);
      cacheFor(ctx.ws).set(frame, insp);
      const mine = insp.problems.filter((p) => p.id === id || isInside(doc, p.id, id));
      const problems = formatProblems(doc, mine, [id], 8);
      return {
        content: [
          { type: "text", text: [
            `"${layerName(doc, id)}" #${id}${at ? ` at ${at} width (${width}px)` : ""}${pic.cut ? " (top part; render a section for the rest)" : ""}.`,
            problems.length ? `Problems:\n${problems.join("\n")}` : "No problems found in it.",
          ].join("\n") },
          ...pic.chunks.map((c): ToolContent => ({ type: "image", data: c.png.toString("base64"), mimeType: "image/png" })),
        ],
      };
    });
  },
});

tool({
  name: "selection",
  title: "Selection",
  description: "What the person has selected in the editor right now, with each layer's HTML: what \"this\" and \"the selected\" mean.",
  input: {},
  readOnly: true,
  run: (_args, { ws, user }) => {
    if (ws.sync.editorCount === 0) return text("No editor is open, so nothing is selected.");
    const ids = ws.sync.selection(user?.id).filter((id) => getNode(ws.doc, id));
    if (!ids.length) return text("Nothing is selected.");
    return text(ids.map((id) => {
      const html = serialize(reader(ws.doc), id);
      return `#${id} "${layerName(ws.doc, id)}"${frameOf(ws.doc, id) && frameOf(ws.doc, id) !== id ? ` in "${layerName(ws.doc, frameOf(ws.doc, id)!)}"` : ""}:\n${html.length > 6000 ? html.slice(0, 6000) + "\n… (truncated; read it for all)" : html}`;
    }).join("\n\n"));
  },
});

tool({
  name: "guide",
  title: "Guide",
  description: `How to do things well here, by topic: ${Object.keys(GUIDE_TOPICS).join(", ")}.`,
  input: { topic: z.string() },
  readOnly: true,
  run: ({ topic }) => {
    const t = GUIDE_TOPICS[topic.toLowerCase().trim()];
    if (!t) throw new Error(`No topic "${topic}". Topics: ${Object.keys(GUIDE_TOPICS).join(", ")}.`);
    return text(t);
  },
});

// ---------- drawing and editing ----------

const pageArg = z.string().optional().describe("New frames: page id (default: the page the person is viewing)");
const lookArg = z.boolean().optional().describe("false: no picture (the problem list still comes back), for quick intermediate steps");

tool({
  name: "draw",
  title: "Draw",
  description:
    "Create from HTML with inline styles. Each top-level element becomes a frame (data-name names it, style width sizes it: 1440 by default; " +
    "leave out height so it grows with its content). With parent, the HTML goes inside that layer (at index); with replace, it takes that " +
    "layer's place (keeping its id). Placeholders: <span data-icon=\"lucide:star\"></span> icons, <div data-instance=\"<component id>\"></div>, " +
    "<div data-copy=\"<id>\"></div>, <div data-move=\"<id>\"></div>. Google fonts load by name. Answers with ids of named layers, a picture and problems.",
  input: {
    html: z.string().min(1).max(400_000),
    parent: z.string().optional(),
    index: z.number().int().min(0).optional(),
    replace: z.string().optional(),
    page: pageArg,
    x: z.number().optional().describe("New frame position on the canvas (default: right of the others)"),
    y: z.number().optional(),
    look: lookArg,
  },
  run: async ({ html, parent, index, replace, page, x, y, look }, ctx, origin) => {
    const doc = ctx.ws.doc;
    const icons = await resolveIcons(html);
    const r = draw(doc, icons.html, { parent, index, replace, page: page ?? (parent || replace ? undefined : defaultPage(ctx)), x, y }, origin);
    const fonts = await importUsedFonts(doc, r.frames, origin);
    const what = parent || replace
      ? `${replace ? "Replaced" : `Added ${r.roots.length} layer${r.roots.length === 1 ? "" : "s"} to`} "${layerName(doc, replace ?? parent!)}"${replace ? ` #${replace}` : ""}.`
      : `Drew ${r.roots.length} frame${r.roots.length === 1 ? "" : "s"}: ${r.roots.map((f) => `"${layerName(doc, f)}" #${f}`).join(", ")}.`;
    const fb = await feedback(ctx, r.frames, r.roots, look);
    return {
      content: [
        { type: "text", text: [what, r.named.length && `Layers: ${fmtIds(r.named)}`, ...icons.warnings, ...r.warnings.map((w) => `Note: ${w}`), ...fonts].filter(Boolean).join("\n") },
        ...fb,
      ],
    };
  },
});

const changeSchema = z.object({
  id: z.string(),
  style: z.record(z.string(), z.string().nullable()).optional().describe("CSS (kebab-case); null removes a property"),
  // An object with optional keys: z.record with enum keys would require every key.
  at: z.object(Object.fromEntries(["tablet", "phone", "hover", "active", "focus"].map((k) => [k, z.record(z.string(), z.string().nullable()).optional()]))).optional()
    .describe("CSS for one breakpoint or state only, over style: { phone: { \"flex-direction\": \"column\" }, hover: { background: \"#1d4ed8\" } }. tablet ≤1023px, phone ≤767px, active = pressed, focus = keyboard focus"),
  text: z.string().optional().describe("Replace the layer's content with plain text"),
  attrs: z.record(z.string(), z.string().nullable()).optional().describe("HTML attributes: src, href, alt, placeholder…; null removes"),
  name: z.string().nullable().optional(),
  visible: z.boolean().optional(),
  locked: z.boolean().optional(),
  theme: z.string().nullable().optional().describe("Token mode for this layer and everything inside, e.g. \"dark\"; null follows its parent"),
  link: z.object({
    to: z.string().nullable(),
    transition: z.enum(["instant", "dissolve", "slide-left", "slide-right", "slide-up"]).optional(),
  }).optional().describe("Prototype link to a frame (to: null removes it)"),
  x: z.number().optional().describe("Frames: canvas position. Absolute layers: left in their parent"),
  y: z.number().optional(),
  width: z.number().min(1).nullable().optional().describe("Pixels; null hugs the content"),
  height: z.number().min(1).nullable().optional(),
  page: z.string().optional().describe("Frames: move to this page"),
  parent: z.string().optional().describe("Move into this layer"),
  index: z.number().int().min(0).optional().describe("Position among its (new) siblings"),
  instance_of: z.string().optional().describe("Make this layer an instance of a component (keeps its placement)"),
  detach: z.boolean().optional().describe("Turn an instance into ordinary layers"),
  reset: z.boolean().optional().describe("Drop an instance's overrides"),
  props: z.record(z.string(), z.union([z.string(), z.boolean()])).optional()
    .describe("Instances: set properties by name, e.g. { Size: \"Large\", \"Show icon\": false, Label: \"Buy\" } (variant properties switch variant)"),
  bind: z.object({ visible: z.string().nullable().optional(), text: z.string().nullable().optional() }).optional()
    .describe("A layer inside a main: make its visibility (boolean) or its text a component property with this name; null unbinds"),
  variant: z.string().optional().describe("A variant main's values, e.g. \"Size=Large, State=Hover\""),
});

tool({
  name: "edit",
  title: "Edit",
  description:
    "Change many layers in one call (one undo step): style, text, attrs, name, visible, locked, theme, link, position and size, page, " +
    "moving (parent/index), and components (instance_of, detach, reset, props, bind, variant). swap re-brands everywhere at once: colors (any spelling, also " +
    "in backgrounds, borders and SVGs), fonts and corner radii, in a frame or the whole file. Answers with a picture and problems.",
  input: {
    changes: z.array(changeSchema).max(500).optional(),
    swap: z.object({
      colors: z.record(z.string(), z.string()).optional().describe("Old color → new color or var(--token)"),
      fonts: z.record(z.string(), z.string()).optional().describe("Old family → new; \"*\" for every font"),
      radii: z.record(z.string(), z.string()).optional().describe("Old radius → new; \"*\" for every rounded corner"),
      within: z.string().optional().describe("A frame or layer; default the whole file"),
    }).optional(),
    look: lookArg,
  },
  run: async ({ changes, swap, look }, ctx, origin) => {
    const doc = ctx.ws.doc;
    if (!changes?.length && !swap) throw new Error("Give changes (a list of { id, … }) and/or swap.");
    const notes: string[] = [];
    const frames: string[] = [];
    const focus: string[] = [];
    if (swap) {
      const n = swapStyles(doc, swap, origin);
      notes.push(`Swapped ${n} value${n === 1 ? "" : "s"}${swap.within ? ` in "${layerName(doc, swap.within)}"` : " across the file"}.`);
      if (swap.within) {
        const f = frameOf(doc, swap.within);
        if (f) frames.push(f);
        focus.push(swap.within);
      } else frames.push(...framesUsing(ctx, []));
    }
    if (changes?.length) {
      const r = editLayers(doc, changes as LayerChange[], origin);
      notes.push(`Changed ${r.changed.length} layer${r.changed.length === 1 ? "" : "s"}.`, ...r.warnings.map((w) => `Note: ${w}`));
      frames.push(...r.frames);
      focus.push(...r.changed);
    }
    notes.push(...await importUsedFonts(doc, [...new Set(frames)], origin));
    return { content: [{ type: "text", text: notes.join("\n") }, ...await feedback(ctx, frames, focus, look)] };
  },
});

tool({
  name: "remove",
  title: "Remove",
  description: "Delete layers or whole frames.",
  input: { ids: z.array(z.string()).min(1), look: lookArg },
  destructive: true,
  run: async ({ ids, look }, ctx, origin) => {
    const doc = ctx.ws.doc;
    ids.forEach((id) => requireLayer(ctx, id));
    const frames = [...new Set(ids.map((id) => (isFrame(getNode(doc, id)) ? null : frameOf(doc, id))).filter((f): f is string => !!f))];
    const names = ids.map((id) => `"${layerName(doc, id)}"`).join(", ");
    deleteNodes(doc, ids, origin);
    return { content: [{ type: "text", text: `Removed ${names}.` }, ...await feedback(ctx, frames.filter((f) => getNode(doc, f)), [], look)] };
  },
});

tool({
  name: "duplicate",
  title: "Duplicate",
  description:
    "Copy layers (placed right after each original) or whole frames (beside the page's frames, or onto page) in one step; count makes " +
    "several copies. For options to compare and pick from, use variations. Answers with the new ids.",
  input: {
    ids: z.array(z.string()).min(1),
    count: z.number().int().min(1).max(10).optional(),
    page: z.string().optional().describe("Page for frame copies"),
  },
  run: async ({ ids, count, page }, ctx, origin) => {
    const doc = ctx.ws.doc;
    ids.forEach((id) => requireLayer(ctx, id));
    if (page && !hasPage(doc, page)) throw new Error(`No page #${page}.`);
    const out: string[] = [];
    const warnings: string[] = [];
    doc.transact(() => {
      for (let i = 0; i < (count ?? 1); i++) {
        for (const id of ids) {
          const html = serializeForClipboard(doc, [id]);
          const parent = isFrame(getNode(doc, id)) ? null : parentOf(getNode(doc, id)!);
          const r: OpResult = parent
            ? pasteHTML(doc, html, { parentId: parent, index: childrenOf(getNode(doc, parent)!)!.toArray().indexOf(id) + 1 }, origin)
            : pasteHTML(doc, html, null, origin, { page: page ?? pageOf(doc, id) ?? defaultPage(ctx) });
          out.push(...r.ids);
          warnings.push(...r.warnings);
        }
      }
    }, origin);
    return lines(`Duplicated: ${out.map((id) => `"${layerName(doc, id)}" #${id}`).join(", ")}.`, ...warnings.map((w) => `Note: ${w}`));
  },
});

/** Named layers inside a layer, as "Name #id", for editing an option's copy. */
function namedInside(doc: ToolContext["ws"]["doc"], id: string, max: number): string {
  const out: { id: string; name: string }[] = [];
  const walk = (nid: string) => {
    for (const c of childrenOf(getNode(doc, nid)!)?.toArray() ?? []) {
      const n = getNode(doc, c);
      if (n?.get("type") !== "element") continue;
      if (attrsOf(n)?.get("data-name")) out.push({ id: c, name: layerName(doc, c) });
      walk(c);
    }
  };
  walk(id);
  return out.length ? fmtIds(out, max) : "no named layers (outline it for ids)";
}

tool({
  name: "variations",
  title: "Variations",
  description:
    "Options to compare: copies of a frame (or of a layer, each in its own frame) side by side to the right of it, marked as a set the " +
    "person compares in the editor and keeps one of. Then make each option genuinely different. keep: an option's id replaces the " +
    "original (its place, id and name); discard: an original's id removes its options.",
  input: {
    id: z.string().optional().describe("Make options of this frame or layer"),
    count: z.number().int().min(1).max(6).optional().describe("How many options (default 3)"),
    keep: z.string().optional().describe("An option's id: it replaces the original; the other options go"),
    discard: z.string().optional().describe("An original's (or option's) id: remove its options, keep the original"),
  },
  run: async ({ id, count, keep, discard }, ctx, origin) => {
    const doc = ctx.ws.doc;
    if ([id, keep, discard].filter(Boolean).length !== 1) throw new Error("Give one of id (make options), keep or discard.");
    if (keep) {
      requireLayer(ctx, keep);
      const set = variationSetOf(doc, keep);
      const letter = set?.options.find((o) => o.id === keep)?.letter;
      if (!set) throw new Error(`#${keep} isn't an option. Option frames are named "… — Option A".`);
      const [kept] = keepVariation(doc, keep, origin).ids;
      return text(`Kept option ${letter}: "${layerName(doc, kept)}" #${kept} now has it (same place${kept === set.original ? ", id" : ""} and name); the other options are gone.`);
    }
    if (discard) {
      requireLayer(ctx, discard);
      const r = discardVariations(doc, discard, origin);
      const set = variationOf(doc, discard) ?? discard;
      return text(`Removed ${r.ids.length} option${r.ids.length === 1 ? "" : "s"}${getNode(doc, set) ? `; "${layerName(doc, set)}" #${set} stays as it was` : ""}.`);
    }
    const src = requireLayer(ctx, id!);
    const original = variationOf(doc, id!) ?? id!;
    const anchor = getNode(doc, original) ? frameOf(doc, original)! : id!;
    // Real sizes (frames that hug their content, the layer's rendered box) for placing the options clear of other frames.
    const page = pageOf(doc, anchor);
    const onPage = page ? framesOnPage(doc, page) : [anchor];
    const layout = await layoutOf(ctx, [anchor, ...onPage.filter((f) => f !== anchor)].slice(0, 16));
    const boxes = new Map([...(layout?.values() ?? [])].flatMap((i) => [...i.boxes]));
    const r = makeVariations(doc, id!, count ?? 3, origin, {
      sizeOf: (lid) => boxes.get(lid),
      layerTop: isFrame(src) ? undefined : boxes.get(id!)?.y,
    });
    if (!ctx.origin) ctx.ws.tasks.noteFrames(ctx.agent, r.ids);
    const what = isFrame(getNode(doc, original)) || !getNode(doc, original) ? "" : `layer `;
    return lines(
      `Made ${r.ids.length} option${r.ids.length === 1 ? "" : "s"} of ${what}"${layerName(doc, original)}" #${original}, side by side${what ? " (each in its own frame)" : ""}. Each starts as a copy with new layer ids:`,
      ...r.ids.map((f) => `- "${layerName(doc, f)}" #${f}: ${namedInside(doc, f, 12)}`),
      ...r.warnings.map((w) => `Note: ${w}`),
      "Next: make each option genuinely different (layout, type, color, imagery; not small tweaks) with edit, or draw { replace } to redo one, " +
        "then say in a sentence or two how they differ. The person compares them and keeps one in the editor; if they tell you which, variations { keep: \"<option id>\" }.",
    );
  },
});

// ---------- components ----------

tool({
  name: "components",
  title: "Components",
  description: "Main components and component sets (variants) with their ids, properties, where they are and how many instances use them.",
  input: {},
  readOnly: true,
  run: (_args, { ws }) => {
    const doc = ws.doc;
    const list = listComponents(doc);
    if (!list.length) return text("No components yet. make_component turns a layer into one.");
    const count = (n: number) => `${n} instance${n === 1 ? "" : "s"}`;
    const where = (f: string | undefined) => (f ? `, in frame "${layerName(doc, f)}"` : "");
    const props = (id: string) => {
      const p = componentProps(doc, id);
      return p.length ? `; props: ${p.map((x) => `${x.name} (${x.type})`).join(", ")}` : "";
    };
    const out: string[] = [];
    for (const s of listComponentSets(doc)) {
      out.push(`set "${s.name}" #${s.id} (${s.props.map((p) => `${p.name}: ${p.values.join("|")}`).join("; ")}): ${count(s.instances)}${where(s.frame)}${s.variants[0] ? props(s.variants[0].id) : ""}`);
      s.variants.forEach((v, i) => out.push(`  variant "${formatVariant(v.values)}" #${v.id}${i ? "" : " (default)"}: ${count(v.instances)}`));
    }
    for (const c of list) if (!c.set) out.push(`component "${c.name}" #${c.id}: ${count(c.instances)}${where(c.frame)}${props(c.id)}`);
    return text(out.join("\n"));
  },
});

tool({
  name: "make_component",
  title: "Make component",
  description:
    "Turn a layer into a main component. Place instances with <div data-instance=\"<id>\"></div> in draw, or turn existing " +
    "layers into instances with edit { id, instance_of }. Editing the main updates every instance; edits inside an instance are overrides. " +
    "Variants: variants combines layers into one component set ({ \"<id>\": \"Size=Small\", \"<id2>\": \"Size=Large\" }); add_variants " +
    "duplicates main id as new variants. A set's id places its default (first) variant.",
  input: {
    id: z.string().optional().describe("The layer to make a main; with add_variants, the main to copy"),
    name: z.string().optional().describe("Component (or set) name"),
    variants: z.record(z.string(), z.string()).optional().describe("Layer id → its variant values, e.g. \"Size=Small, State=Default\": combined into one set"),
    add_variants: z.array(z.string()).min(1).max(20).optional().describe("New variants copied from main id, one per values string, e.g. [\"Size=Large\"]"),
  },
  run: ({ id, name, variants, add_variants }, ctx, origin) => {
    const doc = ctx.ws.doc;
    if (!id && !variants) throw new Error("Give id (a layer to make a component) or variants (layers to combine into a set).");
    const notes: string[] = [];
    let main = id;
    if (variants) {
      const ids = Object.keys(variants);
      ids.forEach((v) => requireLayer(ctx, v));
      const r = createComponentSet(doc, ids, origin, { name, values: variants });
      notes.push(...r.warnings.map((w) => `Note: ${w}`));
      main = main ?? ids[0];
    } else if (id) {
      requireLayer(ctx, id);
      if (!isComponent(doc, id) || !add_variants) createComponent(doc, id, origin, name);
    }
    if (add_variants && main) {
      for (const v of add_variants) notes.push(...addVariant(doc, main, origin, Object.fromEntries(parseVariant(v))).warnings.map((w) => `Note: ${w}`));
    }
    const set = main ? setOfMain(doc, main) : undefined;
    if (!set) return lines(`"${layerName(doc, main!)}" #${main} is now a component.`, ...notes);
    const props = variantProps(doc, set).map((p) => `${p.name}: ${p.values.join("|")}`).join("; ");
    return lines(
      `Component set "${layerName(doc, set)}" #${set} (${props}):`,
      ...variantsOf(doc, set).map((m, i) => `  variant "${formatVariant(variantOf(doc, m))}" #${m}${i ? "" : " (default)"}`),
      ...notes,
      `Place it with <div data-instance="${set}"></div>; switch with edit { id: <instance>, props: { ${variantProps(doc, set)[0]?.name ?? "Size"}: "…" } }.`,
    );
  },
});

// ---------- tokens and brief ----------

tool({
  name: "tokens",
  title: "Tokens",
  description: "The design tokens (CSS variables in tokens.css, usable in any frame as var(--name)), with their value in each mode.",
  input: {},
  readOnly: true,
  run: (_args, { ws }) => {
    const { modes, tokens } = parseTokenModes(tokensCss(ws.doc));
    if (!tokens.length) return text("No tokens yet. set_tokens adds them.");
    const kinds = [...new Set(tokens.map((t) => t.kind))];
    return lines(
      modes.length ? `Modes: ${modes.join(", ")} (set theme on a frame to use one).` : "",
      ...kinds.flatMap((k) => [
        `${k}:`,
        ...tokens.filter((t) => t.kind === k).map((t) => `  ${t.name}: ${t.value || "(not set)"}${Object.entries(t.modes).map(([m, v]) => ` · ${m}: ${v}`).join("")}`),
      ]),
    );
  },
});

tool({
  name: "set_tokens",
  title: "Set tokens",
  description:
    "Add or change tokens: set [{ name: \"--color-primary\", value: \"#7c3aed\", mode? }], remove names, or replace tokens.css " +
    "entirely with css. mode sets a variable's value in a theme (e.g. \"dark\"). Everything using a token restyles.",
  input: {
    set: z.array(z.object({ name: z.string(), value: z.string(), mode: z.string().optional() })).optional(),
    remove: z.array(z.string()).optional(),
    css: z.string().optional().describe("The whole tokens.css (replaces it; keep variables frames already use)"),
    look: z.boolean().optional().describe("false: no picture of the frames using these tokens afterwards"),
  },
  run: async ({ set, remove, css, look }, ctx, origin) => {
    const doc = ctx.ws.doc;
    if (!set?.length && !remove?.length && css === undefined) throw new Error("Give set, remove or css.");
    doc.transact(() => {
      if (css !== undefined) setTokensCss(doc, css, origin);
      for (const t of set ?? []) setToken(doc, t.name.startsWith("--") ? t.name : `--${t.name}`, t.value, origin, t.mode);
      for (const name of remove ?? []) deleteToken(doc, name.startsWith("--") ? name : `--${name}`, origin);
    }, origin);
    // A picture of where the change shows: frames that use the changed variables.
    const names = [...(set ?? []).map((t) => t.name), ...(remove ?? [])].map((n) => (n.startsWith("--") ? n : `--${n}`));
    const frames = framesUsing(ctx, css !== undefined ? [] : names);
    return {
      content: [
        { type: "text", text: `Tokens updated (${(set?.length ?? 0) + (remove?.length ?? 0)} change${(set?.length ?? 0) + (remove?.length ?? 0) === 1 ? "" : "s"}${css !== undefined ? ", file replaced" : ""}).` },
        ...await feedback(ctx, frames, frames, look),
      ],
    };
  },
});

tool({
  name: "brief",
  title: "Brief",
  description: "The design brief (design.md): what this design is for, the brand and the rules to keep. Read it before designing.",
  input: {},
  readOnly: true,
  run: (_args, { ws }) => text(briefText(ws.doc).trim() || "No brief yet. set_brief records one (what it's for, audience, brand, rules)."),
});

tool({
  name: "set_brief",
  title: "Set brief",
  description: "Write the design brief (Markdown, replaces it): purpose, audience, brand voice, type and color decisions, rules to keep. People and agents read it first.",
  input: { text: z.string().max(50_000) },
  run: ({ text: t }, ctx, origin) => {
    setBrief(ctx.ws.doc, t, origin);
    return text("Brief saved (design.md).");
  },
});

// ---------- pages ----------

tool({
  name: "pages",
  title: "Pages",
  description: "Pages with their ids and frame counts; the one the person is viewing is marked.",
  input: {},
  readOnly: true,
  run: (_args, ctx) => {
    const current = defaultPage(ctx);
    return text(listPages(ctx.ws.doc).map((p) =>
      `page "${p.name}" #${p.id}: ${framesOnPage(ctx.ws.doc, p.id).length} frames${p.id === current ? " (the person is viewing it)" : ""}`).join("\n"));
  },
});

tool({
  name: "edit_pages",
  title: "Edit pages",
  description: "Create, rename or delete pages (deleting a page deletes its frames). Move frames between pages with edit { id, page }.",
  input: {
    create: z.array(z.string()).optional(),
    rename: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
    remove: z.array(z.string()).optional(),
  },
  destructive: true,
  run: ({ create, rename, remove }, ctx, origin) => {
    const doc = ctx.ws.doc;
    const made: string[] = [];
    doc.transact(() => {
      for (const name of create ?? []) made.push(`"${name}" #${createPage(doc, name, origin).ids[0]}`);
      for (const r of rename ?? []) renamePage(doc, r.id, r.name, origin);
      for (const id of remove ?? []) deletePage(doc, id, origin);
    }, origin);
    return lines(made.length && `Created ${made.join(", ")}.`, rename?.length && `Renamed ${rename.length}.`, remove?.length && `Deleted ${remove.length}.`);
  },
});

// ---------- comments ----------

function formatComment(ctx: ToolContext, c: Comment): string {
  const doc = ctx.ws.doc;
  const about = c.target && getNode(doc, c.target) ? ` about "${layerName(doc, c.target)}" #${c.target}` : "";
  const where = c.frame && getNode(doc, c.frame) ? ` on "${layerName(doc, c.frame)}" #${c.frame}` : "";
  const out = [`comment #${c.id}${where}${about}${c.resolved ? " [resolved]" : ""}`, `  ${c.author}: ${c.text}`];
  for (const r of c.replies) out.push(`  ${r.author}${r.ai ? " (AI)" : ""}: ${r.text}`);
  return out.join("\n");
}

tool({
  name: "comments",
  title: "Comments",
  description:
    "Comments people left on the canvas. filter ai (default): open threads addressed to you with @ai; open: all unresolved; all. " +
    "For @ai requests: do what they ask, then reply (resolve: true when done).",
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
  name: "reply",
  title: "Reply to comment",
  description: "Reply in a comment thread, e.g. to say what you changed; resolve: true closes it.",
  input: { id: z.string(), text: z.string(), resolve: z.boolean().optional() },
  run: ({ id, text: t, resolve }, ctx, origin) => {
    replyToComment(ctx.ws.doc, id, { author: ctx.agent, text: t, ai: true }, origin);
    if (resolve) resolveComment(ctx.ws.doc, id, true, origin);
    return text(resolve ? "Replied and resolved." : "Replied.");
  },
});

tool({
  name: "comment",
  title: "Add comment",
  description: "Pin a comment on a frame (optionally about a layer): a question for the person, or a note on a decision.",
  input: { frame: z.string(), text: z.string(), about: z.string().optional().describe("Layer id"), x: z.number().optional(), y: z.number().optional() },
  run: ({ frame, text: t, about, x, y }, ctx, origin) => {
    if (!isFrame(requireLayer(ctx, frame))) throw new Error(`#${frame} isn't a frame.`);
    const id = addComment(ctx.ws.doc, { frame, target: about ?? null, x: x ?? 24, y: y ?? 24, author: ctx.agent, text: t, ai: true }, origin);
    return text(`Comment #${id} added.`);
  },
});

// ---------- images, icons, fonts ----------

tool({
  name: "find_images",
  title: "Find images",
  description: "Search openly licensed photos (Openverse). Returns direct https URLs with size and credit, for <img src> or add_image.",
  input: { query: z.string(), shape: z.enum(["wide", "tall", "square"]).optional(), limit: z.number().int().min(1).max(30).optional() },
  readOnly: true,
  run: async ({ query, shape, limit }) => {
    const found = await findImages(query, { shape, limit: limit ?? 10 });
    if (!found.length) return text(`No images for "${query}". Try other words.`);
    return text(found.map((f) => `${f.url}${f.width ? ` (${f.width}×${f.height})` : ""} — ${f.title || "untitled"}, by ${f.credit}, ${f.license}`).join("\n"));
  },
});

tool({
  name: "find_icons",
  title: "Find icons",
  description: "Search 200,000+ open-source icons (Iconify). Names like lucide:arrow-right go in <span data-icon=\"…\"></span> in draw. set limits to one icon set (lucide, tabler, ph, mdi, heroicons…).",
  input: { query: z.string(), set: z.string().optional(), limit: z.number().int().min(1).max(100).optional() },
  readOnly: true,
  run: async ({ query, set, limit }) => {
    const r = await searchIcons(query, { limit: limit ?? 24, prefixes: set ? [set] : undefined });
    return text(r.icons.length ? r.icons.join("\n") : `No icons for "${query}".`);
  },
});

tool({
  name: "find_fonts",
  title: "Find fonts",
  description: "Google Fonts by name or category (serif, sans-serif, display, handwriting, monospace), most popular first, with weights. Use any of them by name in font-family: it's imported automatically.",
  input: { query: z.string().optional(), category: z.enum(["serif", "sans-serif", "display", "handwriting", "monospace"]).optional(), limit: z.number().int().min(1).max(100).optional() },
  readOnly: true,
  run: async ({ query, category, limit }) => {
    const fonts = await findFonts({ query, category, limit: limit ?? 30 });
    if (!fonts.length) return text("No fonts match.");
    return text(fonts.map((f) => `${f.family} (${f.category}; weights ${f.weights.join(", ")}${f.italic ? "; italics" : ""})`).join("\n"));
  },
});

tool({
  name: "assets",
  title: "Images in the design",
  description: "Images saved in the design's assets folder (uploaded by people or saved with add_image), with their src.",
  input: {},
  readOnly: true,
  run: async (_args, { ws }) => {
    const list = await ws.listAssets();
    return text(list.length ? list.map((a) => `${a.src} (${Math.round(a.size / 1024)} KB)`).join("\n") : "No images yet.");
  },
});

tool({
  name: "add_image",
  title: "Save image",
  description: "Download an image URL into the design's assets (so it keeps working offline). Returns the src to use.",
  input: { url: z.string() },
  run: async ({ url }, ctx) => {
    const { data, contentType } = await fetchPublic(url, { allowPrivate: ctx.allowPrivateUrls, accept: "image/*" });
    const type = contentType.split(";")[0].trim() || "application/octet-stream";
    if (!type.startsWith("image/")) throw new Error(`That URL is ${type || "not an image"}, not an image.`);
    const src = await ctx.ws.saveAsset(data, type);
    return text(`Saved. Use src="${src}"`);
  },
});

// ---------- versions, undo, collaboration ----------

tool({
  name: "versions",
  title: "Versions",
  description: "Saved versions of the design (named ones and autosaves), newest first.",
  input: {},
  readOnly: true,
  run: async (_args, { ws }) => {
    const list = await ws.versions.list();
    if (!list.length) return text("No versions yet. save_version saves one.");
    return text(list.slice(0, 30).map((v) => `version #${v.id} "${v.name}" ${new Date(v.at).toISOString().slice(0, 16).replace("T", " ")} by ${v.author}${v.auto ? " (autosave)" : ""}, ${v.frames} frames`).join("\n"));
  },
});

tool({
  name: "save_version",
  title: "Save version",
  description: "Save a named version of the whole design (e.g. before a big change), so it can be restored.",
  input: { name: z.string() },
  run: async ({ name }, ctx) => {
    const v = await ctx.ws.versions.create({ name, author: ctx.agent });
    return text(`Saved version "${v?.name ?? name}"${v ? ` #${v.id}` : ""}.`);
  },
});

tool({
  name: "restore_version",
  title: "Restore version",
  description: "Bring back a saved version (the current design is saved as a version first, so nothing is lost).",
  input: { id: z.string() },
  destructive: true,
  run: async ({ id }, ctx) => {
    await ctx.ws.versions.restore(id, ctx.agent);
    return text(`Restored version #${id}. The design before it was saved as a version.`);
  },
});

tool({
  name: "undo",
  title: "Undo AI",
  description: "Undo the last AI change (your last task, normally), or redo it. People can do the same with Undo AI in the editor.",
  input: { redo: z.boolean().optional() },
  run: ({ redo }, ctx) => {
    const before = ctx.ws.agents.state;
    if (redo ? !before.redo : !before.undo) return text(`Nothing to ${redo ? "redo" : "undo"}.`);
    if (redo) ctx.ws.agents.redo();
    else ctx.ws.agents.undo();
    return text(`${redo ? "Redid" : "Undid"}: ${redo ? before.redo : before.undo}.`);
  },
});

tool({
  name: "show",
  title: "Show the person",
  description: "Select layers in the person's editor and bring them into view (switching page if needed), e.g. to present what you made. note shows next to it.",
  input: { ids: z.array(z.string()).min(1).max(50), note: z.string().max(200).optional() },
  readOnly: true,
  run: ({ ids, note }, ctx) => {
    ids.forEach((id) => requireLayer(ctx, id));
    if (!ctx.ws.sync.editorCount) return text("No editor is open; nothing to show it in.");
    ctx.ws.sync.broadcast({ type: "agent-focus", agent: ctx.agent, ids, note });
    return text(`Showing ${ids.map((id) => `"${layerName(ctx.ws.doc, id)}"`).join(", ")} in the editor.`);
  },
});

tool({
  name: "finish",
  title: "Finish",
  description: "Say you're done with the task: the editor stops showing you as working and closes your undo step. (Or pass done: true on your last change.)",
  input: { summary: z.string().max(300).optional().describe("One line on what you did, shown to the person") },
  readOnly: true,
  // callTool closes the task after this (with a last review of what it changed).
  run: ({ summary }, ctx) => {
    if (summary && ctx.ws.sync.editorCount) ctx.ws.sync.broadcast({ type: "notice", text: `${ctx.agent}: ${summary}` });
    return text("Done.");
  },
});

tool({
  name: "report_gap",
  title: "Report a missing capability",
  description: "Tell the developers what you needed to do and couldn't with these tools. It doesn't add tools; it records the gap.",
  input: { need: z.string().max(2000) },
  readOnly: true,
  run: ({ need }, ctx) => {
    ctx.reportGap?.(`${new Date().toISOString()} ${ctx.agent}: ${need}`);
    return text("Recorded. Carry on with the closest thing that works.");
  },
});

// ---------- handoff and imports ----------

tool({
  name: "export_code",
  title: "Export code",
  description: "Clean HTML and CSS for a frame or layer, for building it in a codebase: no editor ids, the tokens it uses included. mode inline (as designed) or classes (styles in named classes).",
  input: { id: z.string(), mode: z.enum(["inline", "classes"]).optional() },
  readOnly: true,
  run: ({ id, mode }, ctx) => {
    requireLayer(ctx, id);
    const { html, css } = exportCode(ctx.ws.doc, id, mode ?? "classes", tokensCss(ctx.ws.doc));
    return text(`<!-- HTML -->\n${html}\n\n/* CSS */\n${css || "/* (none) */"}`);
  },
});

tool({
  name: "capture_url",
  title: "Capture web page",
  description: "Capture a live web page into a new frame of editable layers (HTML with inline styles), e.g. to redesign an existing site. width is the browser width (default 1440).",
  input: { url: z.string(), width: z.number().int().min(320).max(3840).optional(), name: z.string().optional(), page: z.string().optional(), look: lookArg },
  run: async ({ url, width, name, page, look }, ctx, origin) => {
    const r = await captureToFrame(ctx.ws, url, { width, name, page: page ?? defaultPage(ctx), allowPrivate: ctx.allowPrivateUrls }, origin);
    return {
      content: [
        { type: "text", text: [`Captured into frame "${layerName(ctx.ws.doc, r.id)}" #${r.id}.`, ...r.warnings.slice(0, 10).map((w) => `Note: ${w}`)].join("\n") },
        ...await feedback(ctx, [r.id], [r.id], look),
      ],
    };
  },
});

tool({
  name: "import_figma",
  title: "Import from Figma",
  description:
    "Import a Figma file (or one node, if the URL has node-id) as new pages and frames, with auto layout, styles, text, images, vectors " +
    "and components. Needs a Figma personal access token, saved by the person in settings or passed as token.",
  input: { url: z.string().describe("figma.com/design/… or file key"), token: z.string().optional() },
  run: async ({ url, token }, ctx, origin) => {
    const r = await importFigma(ctx.ws, url, token ?? ctx.figmaToken?.() ?? "", origin);
    return lines(
      `Imported ${r.frames.length} frames on ${r.pages.length} new page${r.pages.length === 1 ? "" : "s"} (${r.pages.join(", ")}).`,
      ...r.warnings.slice(0, 15).map((w) => `Note: ${w}`),
    );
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
    return text(`Opened #${id}. Call outline to see it.`);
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
