/** Vector shape tools: booleans, flatten, outline stroke, divide, masks, outlined text. */
import { z } from "zod";
import {
  attrsOf,
  booleanLayers,
  childrenOf,
  divideLayers,
  flattenLayers,
  frameOf,
  getNode,
  isFrame,
  isTextLayer,
  layerName,
  maskLayers,
  outlineStroke,
  outlineText,
  parentOf,
  releaseMask,
  styleOf,
  ungroupBoolean,
  type Rects,
} from "@design/core";
import { storeTextOutlines } from "../textoutline";
import { tool } from "./registry";
import { feedback, layoutOf, requireLayer, viewSource } from "./shared";
import { lookArg } from "./draw";

const ACTIONS = [
  "union",
  "subtract",
  "intersect",
  "exclude",
  "flatten",
  "outline_stroke",
  "divide",
  "mask",
  "release",
  "ungroup",
  "outline_text",
] as const;

/** Measured boxes (in their parents) for layers that flex or flow places, when any of these are. */
async function rectsFor(ctx: Parameters<typeof feedback>[0], ids: string[]): Promise<Rects | undefined> {
  const doc = ctx.ws.doc;
  const placed = (id: string) => {
    const n = getNode(doc, id)!;
    const p = parentOf(n);
    const pn = p ? getNode(doc, p) : undefined;
    return (
      /^(absolute|fixed)$/.test(styleOf(n)?.get("position") ?? "") ||
      (!!pn && (attrsOf(pn)?.get("data-shape") === "boolean" || !!attrsOf(pn)?.has("data-mask")))
    );
  };
  if (ids.every(placed)) return undefined;
  const frame = frameOf(doc, ids[0]);
  if (!frame) return undefined;
  const layout = await layoutOf(ctx, [frame]);
  const boxes = layout?.get(frame)?.boxes;
  if (!boxes) return undefined;
  const rects: Rects = {};
  for (const id of ids) {
    const b = boxes.get(id);
    const p = parentOf(getNode(doc, id)!);
    const pb = p ? boxes.get(p) : undefined;
    if (!b || !pb || !p) continue;
    rects[id] = { x: b.x - pb.x, y: b.y - pb.y, w: b.w, h: b.h };
    rects[p] = { x: 0, y: 0, w: pb.w, h: pb.h };
  }
  return rects;
}

tool({
  name: "shape",
  title: "Shape tools",
  description:
    "Vector operations on layers that share a parent (the bottom layer first, as in the layers panel). union / subtract / intersect / exclude: a live " +
    "boolean group (the shapes stay editable inside it; change data-op to switch). flatten: one plain vector with the same look (a boolean's " +
    "result, rounded corners, transforms…). outline_stroke: strokes and borders become filled shapes. divide: overlapping shapes cut into " +
    "separate pieces (shapes only: outline text first; not pictures or layers holding others). mask: the bottom layer masks the ones above it (one layer: it masks every layer above it), mask_type alpha (default: its " +
    "outline and transparency) / vector (outline only) / luminance. release: undo a mask group; ungroup: a boolean group back to its shapes. " +
    "outline_text: text into a vector of its glyphs. Booleans, flatten and masks take text (as its glyphs), boxes, ellipses, lines and vectors. Live modifiers are " +
    "attributes you edit: data-radius, data-offset (+ data-offset-join), data-simplify (guide vectors).",
  input: {
    action: z.enum(ACTIONS),
    ids: z.array(z.string()).min(1).max(200),
    mask_type: z.enum(["alpha", "vector", "luminance"]).optional(),
    name: z.string().max(200).optional().describe("Name for a new boolean group"),
    look: lookArg,
  },
  run: async ({ action, ids, mask_type, name, look }, ctx, origin) => {
    const doc = ctx.ws.doc;
    ids.forEach((id) => {
      if (isFrame(requireLayer(ctx, id))) throw new Error(`#${id} is a frame: shape tools work on layers inside frames.`);
    });
    const frame = frameOf(doc, ids[0]);
    const notes: string[] = [];
    // Text takes part as its glyphs: measure it first.
    const texts = ids.filter((id) => isTextLayer(doc, id));
    const usesGlyphs =
      ["union", "subtract", "intersect", "exclude", "flatten", "outline_text"].includes(action) ||
      (action === "mask" && texts.includes(ids[0]));
    if (texts.length && usesGlyphs) {
      try {
        notes.push(...(await storeTextOutlines(viewSource(ctx), texts, origin)));
      } catch (e) {
        throw new Error(`Couldn't measure the text to outline it: ${(e as Error).message.split("\n")[0]}`);
      }
    }
    const rects = ["release", "ungroup"].includes(action) ? undefined : await rectsFor(ctx, ids);
    let result: string[] = [];
    let said = "";
    switch (action) {
      case "union":
      case "subtract":
      case "intersect":
      case "exclude": {
        const g = booleanLayers(doc, ids, action, origin, { rects, name });
        result = [g];
        said = `Made boolean group "${layerName(doc, g)}" #${g} (${action}) from ${ids.length} layer${ids.length === 1 ? "" : "s"}; they're inside it, still editable.`;
        break;
      }
      case "flatten": {
        const v = flattenLayers(doc, ids, origin, { rects });
        result = [v];
        said = `Flattened into vector "${layerName(doc, v)}" #${v}.`;
        break;
      }
      case "outline_stroke": {
        result = outlineStroke(doc, ids, origin, { rects });
        said = `Outlined strokes: ${result.map((id) => `"${layerName(doc, id)}" #${id}`).join(", ")}.`;
        break;
      }
      case "divide": {
        const g = divideLayers(doc, ids, origin, { rects });
        result = [g];
        const n = childrenOf(getNode(doc, g)!)!.length;
        said = `Divided into ${n} pieces in group "${layerName(doc, g)}" #${g}: ${childrenOf(getNode(doc, g)!)!
          .toArray()
          .slice(0, 20)
          .map((c) => `#${c}`)
          .join(", ")}. Remove pieces, or union some back together.`;
        break;
      }
      case "mask": {
        const g = maskLayers(doc, ids, origin, { type: mask_type, rects });
        result = [g];
        said = `Made mask group #${g}: "${layerName(doc, childrenOf(getNode(doc, g)!)!.get(0))}" masks the layers above it.`;
        break;
      }
      case "release":
      case "ungroup": {
        for (const id of ids) result.push(...(action === "release" ? releaseMask(doc, id, origin) : ungroupBoolean(doc, id, origin)));
        said = `${action === "release" ? "Released" : "Ungrouped"}: ${result.map((id) => `"${layerName(doc, id)}" #${id}`).join(", ")}.`;
        break;
      }
      case "outline_text": {
        for (const id of ids) {
          if (!isTextLayer(doc, id)) throw new Error(`"${layerName(doc, id)}" #${id} isn't text.`);
          result.push(outlineText(doc, id, origin, { rects }));
        }
        said = `Outlined text into vectors: ${result.map((id) => `"${layerName(doc, id)}" #${id}`).join(", ")}.`;
        break;
      }
    }
    return {
      content: [
        { type: "text", text: [said, ...notes.map((n) => `Note: ${n}`)].join("\n") },
        ...(await feedback(ctx, frame ? [frame] : [], result, look)),
      ],
    };
  },
});
