/** Drawing and editing: draw, edit, remove, duplicate, variations. */
import { z } from "zod";
import {
  deleteNodes,
  draw,
  editLayers,
  frameOf,
  framesOnPage,
  getNode,
  hasPage,
  isFrame,
  layerName,
  parentOf,
  childrenOf,
  pageOf,
  pasteHTML,
  serializeForClipboard,
  swapStyles,
  attrsOf,
  discardVariations,
  keepVariation,
  makeVariations,
  variationOf,
  variationSetOf,
  type LayerChange,
  type OpResult,
  OVERRIDE_KEYS,
} from "@design/core";
import { importUsedFonts } from "../fonts";
import { resolveIcons } from "../media";
import { lines, text, tool, type ToolContext } from "./registry";
import { defaultPage, feedback, fmtIds, framesUsing, layoutOf, requireLayer } from "./shared";

// ---------- drawing and editing ----------

export const pageArg = z.string().optional().describe("New frames: page id (default: the page the person is viewing)");
export const lookArg = z
  .boolean()
  .optional()
  .describe("false: no picture (the problem list still comes back), for quick intermediate steps");

tool({
  name: "draw",
  title: "Draw",
  description:
    "Create from HTML with inline styles. Each top-level element becomes a frame (data-name names it, style width sizes it: 1440 by default; " +
    "leave out height so it grows with its content); one with data-free goes on the canvas by itself, no frame (a lone note, arrow or shape). With parent, the HTML goes inside that layer (at index); with replace, it takes that " +
    'layer\'s place (keeping its id). Placeholders: <span data-icon="lucide:star"></span> icons, <div data-instance="<component id>"></div>, ' +
    '<div data-copy="<id>"></div>, <div data-move="<id>"></div>. Google fonts load by name. Answers with ids of named layers, a picture and problems.',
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
    const r = draw(
      doc,
      icons.html,
      { parent, index, replace, page: page ?? (parent || replace ? undefined : defaultPage(ctx)), x, y },
      origin,
    );
    const fonts = await importUsedFonts(doc, r.frames, origin);
    const what =
      parent || replace
        ? `${replace ? "Replaced" : `Added ${r.roots.length} layer${r.roots.length === 1 ? "" : "s"} to`} "${layerName(doc, replace ?? parent!)}"${replace ? ` #${replace}` : ""}.`
        : `Drew ${r.roots.length} frame${r.roots.length === 1 ? "" : "s"}: ${r.roots.map((f) => `"${layerName(doc, f)}" #${f}`).join(", ")}.`;
    const fb = await feedback(ctx, r.frames, r.roots, look);
    return {
      content: [
        {
          type: "text",
          text: [what, r.named.length && `Layers: ${fmtIds(r.named)}`, ...icons.warnings, ...r.warnings.map((w) => `Note: ${w}`), ...fonts]
            .filter(Boolean)
            .join("\n"),
        },
        ...fb,
      ],
    };
  },
});

const changeSchema = z.object({
  id: z.string(),
  style: z.record(z.string(), z.string().nullable()).optional().describe("CSS (kebab-case); null removes a property"),
  // An object with optional keys: z.record with enum keys would require every key.
  at: z
    .object(Object.fromEntries(OVERRIDE_KEYS.map((k) => [k, z.record(z.string(), z.string().nullable()).optional()])))
    .optional()
    .describe(
      'CSS for one breakpoint or state only, over style: { phone: { "flex-direction": "column" }, hover: { background: "#1d4ed8" } }. tablet ≤1023px, phone ≤767px, active = pressed, focus = keyboard focus; both together as "phone-hover", "tablet-active"…',
    ),
  text: z.string().optional().describe("Replace the layer's content with plain text"),
  attrs: z.record(z.string(), z.string().nullable()).optional().describe("HTML attributes: src, href, alt, placeholder…; null removes"),
  name: z.string().nullable().optional(),
  visible: z.boolean().optional(),
  locked: z.boolean().optional(),
  theme: z.string().nullable().optional().describe('Token mode for this layer and everything inside, e.g. "dark"; null follows its parent'),
  link: z
    .object({
      to: z.string().nullable(),
      transition: z.enum(["instant", "dissolve", "slide-left", "slide-right", "slide-up"]).optional(),
    })
    .optional()
    .describe("Prototype link to a frame (to: null removes it)"),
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
  props: z
    .record(z.string(), z.union([z.string(), z.boolean()]))
    .optional()
    .describe(
      'Instances: set properties by name, e.g. { Size: "Large", "Show icon": false, Label: "Buy" } (variant properties switch variant)',
    ),
  bind: z
    .object({ visible: z.string().nullable().optional(), text: z.string().nullable().optional() })
    .optional()
    .describe("A layer inside a main: make its visibility (boolean) or its text a component property with this name; null unbinds"),
  variant: z.string().optional().describe('A variant main\'s values, e.g. "Size=Large, State=Hover"'),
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
    swap: z
      .object({
        colors: z.record(z.string(), z.string()).optional().describe("Old color → new color or var(--token)"),
        fonts: z.record(z.string(), z.string()).optional().describe('Old family → new; "*" for every font'),
        radii: z.record(z.string(), z.string()).optional().describe('Old radius → new; "*" for every rounded corner'),
        within: z.string().optional().describe("A frame or layer; default the whole file"),
      })
      .optional(),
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
    notes.push(...(await importUsedFonts(doc, [...new Set(frames)], origin)));
    return { content: [{ type: "text", text: notes.join("\n") }, ...(await feedback(ctx, frames, focus, look))] };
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
    ids.forEach((id) => {
      requireLayer(ctx, id);
    });
    const frames = [...new Set(ids.map((id) => (isFrame(getNode(doc, id)) ? null : frameOf(doc, id))).filter((f): f is string => !!f))];
    const names = ids.map((id) => `"${layerName(doc, id)}"`).join(", ");
    deleteNodes(doc, ids, origin);
    return {
      content: [
        { type: "text", text: `Removed ${names}.` },
        ...(await feedback(
          ctx,
          frames.filter((f) => getNode(doc, f)),
          [],
          look,
        )),
      ],
    };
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
    ids.forEach((id) => {
      requireLayer(ctx, id);
    });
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
      return text(
        `Kept option ${letter}: "${layerName(doc, kept)}" #${kept} now has it (same place${kept === set.original ? ", id" : ""} and name); the other options are gone.`,
      );
    }
    if (discard) {
      requireLayer(ctx, discard);
      const r = discardVariations(doc, discard, origin);
      const set = variationOf(doc, discard) ?? discard;
      return text(
        `Removed ${r.ids.length} option${r.ids.length === 1 ? "" : "s"}${getNode(doc, set) ? `; "${layerName(doc, set)}" #${set} stays as it was` : ""}.`,
      );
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
        'then say in a sentence or two how they differ. The person compares them and keeps one in the editor; if they tell you which, variations { keep: "<option id>" }.',
    );
  },
});
