/** Orienting: outline, search, read, inspect, render, selection, guide. */
import { z } from "zod";
import {
  BREAKPOINTS,
  briefText,
  frameInfo,
  frameOf,
  framesOnPage,
  getNode,
  GUIDE_TOPICS,
  hasPage,
  isFrame,
  isInside,
  layerName,
  listComments,
  listComponents,
  listPages,
  normColor,
  outline,
  parseTokenModes,
  reader,
  searchLayers,
  serialize,
  styleOf,
  childrenOf,
  tokensCss,
  attrsOf,
  isVectorShape,
  parsePath,
  readVector,
} from "@design/core";
import { withView } from "../view";
import { lines, text, tool, type ToolContent, type ToolContext } from "./registry";
import { cacheFor, defaultPage, formatProblems, layoutOf, PICTURE_WIDTH, requireLayer, viewSource } from "./shared";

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
    const frames = id
      ? [frameOf(doc, id)].filter((f): f is string => !!f)
      : page
        ? framesOnPage(doc, page)
        : listPages(doc).flatMap((p) => framesOnPage(doc, p.id));
    const layout = await layoutOf(ctx, frames.slice(0, 16));
    const boxes = new Map([...(layout?.values() ?? [])].flatMap((i) => [...i.boxes]));
    const head: string[] = [];
    if (!id) {
      const viewing = defaultPage(ctx);
      const sel = ctx.ws.sync.editorCount ? ctx.ws.sync.selection(ctx.user?.id).filter((s) => getNode(doc, s)) : [];
      if (viewing)
        head.push(
          `The person is viewing page "${listPages(doc).find((p) => p.id === viewing)?.name}" #${viewing}${
            sel.length
              ? `; selected: ${sel
                  .slice(0, 8)
                  .map((s) => `"${layerName(doc, s)}" #${s}`)
                  .join(", ")}`
              : ""
          }.`,
        );
      else if (!ctx.ws.sync.editorCount) head.push("No editor is open right now.");
      const brief = briefText(doc).trim();
      head.push(
        brief
          ? `Design brief: ${brief.split("\n").length} lines (read it with brief before designing).`
          : "No design brief yet (set_brief records one).",
      );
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
    "Find layers by words (name, text, tag, id, alt, link), kind, style, attribute, or what points at an id: e.g. every layer using a color " +
    '({ property: "color", value: "#2563eb" } matches it in any spelling and in backgrounds and borders), every font, every image, ' +
    'the SVG clipPath with id="clip-1" (attr: { name: "id", value: "clip-1" }) and the layers using it (references: "clip-1").',
  input: {
    query: z.string().optional(),
    kind: z.enum(["frame", "text", "image", "icon", "component", "instance", "container"]).optional(),
    style: z.object({ property: z.string().optional(), value: z.string().optional() }).optional(),
    attr: z
      .object({ name: z.string().optional(), value: z.string().optional() })
      .optional()
      .describe("An attribute by name and/or a value it contains"),
    references: z.string().optional().describe('Layers pointing at this id: url(#id) in an attribute or style, or href="#id"'),
    within: z.string().optional().describe("Only inside this frame or layer"),
    page: z.string().optional(),
    limit: z.number().int().min(1).max(200).optional(),
  },
  readOnly: true,
  run: ({ query, kind, style, attr, references, within, page, limit }, ctx) => {
    if (!query && !kind && !style && !attr && !references) throw new Error("Give query, kind, style, attr or references.");
    const doc = ctx.ws.doc;
    const { hits, total } = searchLayers(doc, { query, kind, style, attr, references, within, page, limit });
    if (!hits.length) return text("Nothing matches.");
    return lines(
      `${total} match${total === 1 ? "" : "es"}${total > hits.length ? ` (first ${hits.length})` : ""}:`,
      ...hits.map(
        (h) =>
          `${h.kind} "${h.name}" #${h.id} <${h.tag}>${h.frame && h.frame !== h.id ? ` in "${layerName(doc, h.frame)}"` : ""}${h.text ? ` “${h.text}”` : ""}${h.match ? ` [${h.match}]` : ""}`,
      ),
    );
  },
});

tool({
  name: "read",
  title: "Read HTML",
  description:
    "A frame's or layer's HTML with data-id attributes (layer ids), and a frame's <style> CSS. For rewriting part of a design with draw replace.",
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
      if (n?.get("type") !== "element") return;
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
      colors.length &&
        `Colors written directly${colorTokens ? " (not tokens)" : ""}: ${colors
          .slice(0, 12)
          .map(([c, n]) => `${c} ×${n}`)
          .join(", ")}${colors.length > 12 ? ", …" : ""}.`,
      "",
      outline(doc, id, 10, { boxes: insp.boxes, maxLines: 250 }),
    );
  },
});

/** The vectors in a layer with their own points, labelled "subpath:point" (at most 400 points). */
function vectorPoints(doc: ToolContext["ws"]["doc"], id: string) {
  const out: { id: string; vw: number; vh: number; points: { x: number; y: number; label: string }[] }[] = [];
  let total = 0;
  const walk = (nid: string) => {
    const n = getNode(doc, nid);
    if (n?.get("type") !== "element" || total > 400) return;
    if (isVectorShape(attrsOf(n)?.get("data-shape"))) {
      const vec = readVector(doc, nid);
      if (vec) {
        const pts = parsePath(vec.d).flatMap((sp, si) => sp.nodes.map((p, ni) => ({ x: p.x, y: p.y, label: `${si}:${ni}` })));
        total += pts.length;
        out.push({ id: nid, vw: vec.vw, vh: vec.vh, points: pts });
      }
    }
    for (const c of childrenOf(n)?.toArray() ?? []) walk(c);
  };
  walk(id);
  return out;
}

tool({
  name: "render",
  title: "Render",
  description:
    "A picture of any frame or layer, e.g. a close-up of a section, or a frame you haven't changed. scale 2 for fine detail. at: see a responsive frame at tablet (768) or phone (390) width, with its data-style-tablet/phone styles.",
  input: {
    id: z.string(),
    scale: z.number().min(0.25).max(3).optional().describe("Default: fits ~800px wide"),
    at: z.enum(["tablet", "phone"]).optional().describe("Draw the frame at this breakpoint's width"),
    points: z
      .boolean()
      .optional()
      .describe(
        "Vector close-up: path outlines, the shapes inside boolean groups (dashed) and numbered points (subpath:point, for data-radii)",
      ),
  },
  readOnly: true,
  run: async ({ id, scale, at, points }, ctx) => {
    requireLayer(ctx, id);
    const doc = ctx.ws.doc;
    const width = at ? BREAKPOINTS.find((b) => b.key === at)!.preview : undefined;
    return withView(viewSource(ctx), [id], { ...(scale ? { scale } : { pictureWidth: PICTURE_WIDTH }), width }, async (v) => {
      if (points) await v.annotate(id, vectorPoints(doc, id));
      const pic = await v.picture(id, 4);
      const frame = frameOf(doc, id)!;
      const insp = await v.inspect(frame);
      cacheFor(ctx.ws).set(frame, insp);
      const mine = insp.problems.filter((p) => p.id === id || isInside(doc, p.id, id));
      const problems = formatProblems(doc, mine, [id], 8);
      return {
        content: [
          {
            type: "text",
            text: [
              `"${layerName(doc, id)}" #${id}${at ? ` at ${at} width (${width}px)` : ""}${pic.cut ? " (top part; render a section for the rest)" : ""}.`,
              problems.length ? `Problems:\n${problems.join("\n")}` : "No problems found in it.",
            ].join("\n"),
          },
          ...pic.chunks.map((c): ToolContent => ({ type: "image", data: c.png.toString("base64"), mimeType: "image/png" })),
        ],
      };
    });
  },
});

tool({
  name: "selection",
  title: "Selection",
  description:
    'What the person has selected in the editor right now, with each layer\'s HTML: what "this" and "the selected" mean, and where to keep changes unless asked for more.',
  input: {},
  readOnly: true,
  run: (_args, { ws, user }) => {
    if (ws.sync.editorCount === 0) return text("No editor is open, so nothing is selected.");
    const ids = ws.sync.selection(user?.id).filter((id) => getNode(ws.doc, id));
    if (!ids.length) return text("Nothing is selected.");
    return text(
      ids
        .map((id) => {
          const html = serialize(reader(ws.doc), id);
          return `#${id} "${layerName(ws.doc, id)}"${frameOf(ws.doc, id) && frameOf(ws.doc, id) !== id ? ` in "${layerName(ws.doc, frameOf(ws.doc, id)!)}"` : ""}:\n${html.length > 6000 ? `${html.slice(0, 6000)}\n… (truncated; read it for all)` : html}`;
        })
        .join("\n\n"),
    );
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
