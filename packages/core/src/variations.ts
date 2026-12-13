/**
 * Variations: a few options of a frame (or of a layer, each in its own frame)
 * placed side by side to compare, then one is kept and takes the original's
 * place. A set is plain attributes, so it's readable on disk and works the
 * same whether an agent or a person made it: each option frame carries
 * data-variation-of="<original id>" and is named "<name> — Option A".
 */
import type * as Y from "yjs";
import { attrsOf, childrenOf, frameInfo, frameOf, framesOf, getNode, isFrame, layerName, reader, requireNode, styleOf } from "./doc";
import { parseHTML, safeCssText, serialize, type ParsedElement } from "./html";
import { listComments, moveComment } from "./comments";
import { appendCss, deleteFrame, deleteSubtree, detach, insertParsed, pasteHTML, serializeForClipboard, type OpResult } from "./ops";
import { framesOnPage, pageOf } from "./pages";

export const VARIATION_ATTR = "data-variation-of";

export type VariationOption = { id: string; letter: string };
export type VariationSet = {
  /** The layer or frame the options are of (may be gone if someone deleted it). */
  original: string;
  /** The frame holding the original: the original itself for a frame set. */
  originalFrame: string | undefined;
  /** Options of a layer (each option frame holds one copy of it), not of a whole frame. */
  layer: boolean;
  /** Left to right on the canvas. */
  options: VariationOption[];
};

const SUFFIX = / — Option ([A-Z]{1,2})$/;
const letterAt = (i: number) =>
  i < 26 ? String.fromCharCode(65 + i) : String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26));
const baseName = (name: string) => name.replace(SUFFIX, "");
const escAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** The original an option frame is a variation of, if it is one. */
export function variationOf(doc: Y.Doc, id: string): string | undefined {
  const n = getNode(doc, id);
  return isFrame(n) ? attrsOf(n!)?.get(VARIATION_ATTR) || undefined : undefined;
}

/** The variation sets with options on a page. */
export function variationSets(doc: Y.Doc, page: string): VariationSet[] {
  const groups = new Map<string, string[]>();
  for (const f of framesOnPage(doc, page)) {
    const of = variationOf(doc, f);
    if (of) groups.set(of, [...(groups.get(of) ?? []), f]);
  }
  return [...groups].map(([original, ids]) => {
    const n = getNode(doc, original);
    const sorted = ids.sort((a, b) => frameInfo(doc, a).x - frameInfo(doc, b).x || frameInfo(doc, a).y - frameInfo(doc, b).y);
    const used = new Set<string>();
    const options = sorted.map((id, i) => {
      // The name's letter, so "Keep B" matches the frame labelled Option B, even after one was deleted.
      let letter = SUFFIX.exec(layerName(doc, id))?.[1];
      if (!letter || used.has(letter)) letter = letterAt(i);
      used.add(letter);
      return { id, letter };
    });
    return { original, originalFrame: n ? frameOf(doc, original) : undefined, layer: !!n && !isFrame(n), options };
  });
}

/** The set an option or original belongs to. */
export function variationSetOf(doc: Y.Doc, id: string): VariationSet | undefined {
  const original = variationOf(doc, id) ?? id;
  const frame = getNode(doc, original) ? frameOf(doc, original) : id;
  const page = frame && getNode(doc, frame) ? pageOf(doc, frame) : undefined;
  return page ? variationSets(doc, page).find((s) => s.original === original) : undefined;
}

// Styles that place a layer in its parent: an option frame shows the layer on its own, keeping them would offset it.
const PLACEMENT =
  /^(position|left|top|right|bottom|inset|z-index|margin(-.*)?|flex|flex-grow|flex-shrink|flex-basis|align-self|justify-self|order|grid-(area|column|row)(-.*)?)$/;
// What a layer inherits from its frame, so it looks the same on its own.
const INHERITED = ["background", "background-color", "color", "font-family", "font-size", "line-height"];

export type MakeVariationsOptions = {
  /** Gap between frames (default 120). */
  gap?: number;
  /** Rendered size of a frame or layer, when known (frames without a height hug their content). */
  sizeOf?: (id: string) => { w: number; h: number } | undefined;
  /** For a layer: its rendered top within its frame, so the options sit level with it. */
  layerTop?: number;
};

type Rect = { x: number; y: number; w: number; h: number };
const overlaps = (a: Rect, b: Rect, gap: number) =>
  a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/**
 * Make `count` options of a frame or layer, side by side to the right of it
 * (below it when that space is taken), in one transaction. Asking again adds
 * more options to the same set; asking for options of an option copies that
 * option into its set. Returns the new option frames, left to right.
 */
export function makeVariations(
  doc: Y.Doc,
  id: string,
  count: number,
  origin: unknown,
  opts: MakeVariationsOptions = {},
): OpResult & { original: string } {
  const gap = opts.gap ?? 120;
  const src = requireNode(doc, id);
  if (src.get("type") === "text") throw new Error(`#${id} is text; make variations of its element or frame.`);
  const original = variationOf(doc, id) ?? id;
  const origNode = getNode(doc, original);
  const layer = !!origNode && !isFrame(origNode);
  const anchor = layer ? frameOf(doc, original)! : getNode(doc, original) ? original : id;
  const page = pageOf(doc, anchor);
  const sizeOf = (f: string): Rect => {
    const info = frameInfo(doc, f);
    const s = opts.sizeOf?.(f);
    return { x: info.x, y: info.y, w: s?.w ?? info.width ?? 1440, h: s?.h ?? info.height ?? 900 };
  };
  const existing = page
    ? (variationSets(doc, page)
        .find((s) => s.original === original)
        ?.options.map((o) => o.id) ?? [])
    : [];
  const name = baseName(layerName(doc, original === id || !getNode(doc, original) ? id : original));

  // The option's size: a frame's own, or for a layer its rendered size.
  const a = sizeOf(anchor);
  const optSize = isFrame(src)
    ? sizeOf(id)
    : { ...a, w: Math.max(40, Math.round(opts.sizeOf?.(id)?.w ?? frameInfo(doc, anchor).width ?? 800)), h: opts.sizeOf?.(id)?.h ?? 400 };

  // Place: in a row right of the set; if another frame is in the way, in a row under the set.
  const set = [anchor, ...existing].filter((f) => getNode(doc, f)).map(sizeOf);
  const others = (page ? framesOnPage(doc, page) : framesOf(doc).toArray())
    .filter((f) => f !== anchor && !existing.includes(f))
    .map(sizeOf);
  const row = (x: number, y: number) =>
    Array.from({ length: count }, (_, i) => ({ x: x + i * (optSize.w + gap), y, w: optSize.w, h: optSize.h }));
  const top = a.y + (layer ? Math.round(opts.layerTop ?? 0) : 0);
  let spots = row(Math.max(...set.map((r) => r.x + r.w)) + gap, top);
  if (spots.some((s) => others.some((o) => overlaps(s, o, gap / 2)))) {
    const span = { x: a.x, w: count * (optSize.w + gap) };
    const below = [...set, ...others].filter((o) => o.x < span.x + span.w && span.x < o.x + o.w && o.y + o.h > a.y);
    spots = row(a.x, Math.max(...below.map((o) => o.y + o.h)) + gap);
  }

  const ids: string[] = [];
  const warnings: string[] = [];
  doc.transact(() => {
    let html: string;
    if (isFrame(src)) html = serializeForClipboard(doc, [id]);
    else {
      // A layer: its copy, unplaced, in a frame that looks like the one it came from.
      const frame = getNode(doc, anchor)!;
      const fstyle = styleOf(frame);
      const inherit = INHERITED.map((p) => [p, fstyle?.get(p)] as const).filter(([, v]) => v);
      const theme = attrsOf(frame)?.get("data-theme");
      const style = [["position", "relative"], ["overflow", "hidden"], ["width", `${optSize.w}px`], ...inherit]
        .map(([p, v]) => `${p}: ${v}`)
        .join("; ");
      const inner = serialize(reader(doc), id, { ids: false });
      const css = frameInfo(doc, anchor).css;
      html = `${css ? `<style>\n${safeCssText(css)}\n</style>\n` : ""}<div data-frame${theme ? ` data-theme="${escAttr(theme)}"` : ""} style="${escAttr(style)}">${inner}</div>`;
    }
    const used = new Set(existing.map((o) => SUFFIX.exec(layerName(doc, o))?.[1]));
    let next = 0;
    for (const spot of spots) {
      while (used.has(letterAt(next))) next++;
      const letter = letterAt(next++);
      const r = pasteHTML(doc, html, null, origin, { page, framePosition: { x: spot.x, y: spot.y } });
      const f = r.ids[0];
      if (!isFrame(src)) {
        const copy = getNode(doc, childrenOf(getNode(doc, f)!)!.get(0))!;
        for (const p of [...styleOf(copy)!.keys()]) if (PLACEMENT.test(p)) styleOf(copy)!.delete(p);
      }
      const attrs = attrsOf(getNode(doc, f)!)!;
      attrs.set("data-name", `${name} — Option ${letter}`);
      attrs.set(VARIATION_ATTR, original);
      ids.push(f);
      warnings.push(...r.warnings);
    }
  }, origin);
  return { ids, warnings: [...new Set(warnings)], original };
}

/**
 * Keep one option: it takes the original's place (same id, position, name
 * and, for a layer, its placement in the parent), and the other options go
 * away. One transaction, so it's one undo step. Returns the original's id.
 */
export function keepVariation(doc: Y.Doc, optionId: string, origin: unknown): OpResult {
  const original = variationOf(doc, optionId);
  if (!original) throw new Error(`#${optionId} isn't an option of a variation set.`);
  const set = variationSetOf(doc, optionId);
  const options = set?.options.map((o) => o.id) ?? [optionId];
  const orig = getNode(doc, original);
  const opt = requireNode(doc, optionId);
  let kept = original;
  doc.transact(() => {
    if (!orig) {
      // The original was deleted meanwhile: the option simply stays, as an ordinary frame.
      attrsOf(opt)!.delete(VARIATION_ATTR);
      attrsOf(opt)!.set("data-name", baseName(layerName(doc, optionId)));
      for (const o of options) if (o !== optionId) deleteFrame(doc, o);
      kept = optionId;
      return;
    }
    const comments = listComments(doc, { includeResolved: true }).filter((c) => c.frame === optionId);
    if (isFrame(orig)) {
      const parsed = parseHTML(serialize(reader(doc), optionId));
      const root = parsed.nodes.find((p): p is ParsedElement => p.type === "element")!;
      const css = frameInfo(doc, optionId).css;
      const keep = { x: orig.get("x"), y: orig.get("y"), page: orig.get("page"), name: layerName(doc, original) };
      const frames = framesOf(doc);
      const index = frames.toArray().indexOf(original);
      // Options first, so their inner ids are free for the kept copy.
      for (const o of options) deleteFrame(doc, o);
      deleteFrame(doc, original);
      root.id = original;
      root.frame = true;
      root.attrs = root.attrs.filter(([k]) => k !== VARIATION_ATTR && k !== "data-name");
      root.attrs.unshift(["data-name", keep.name]);
      insertParsed(doc, root, null);
      const f = getNode(doc, original)!;
      f.set("frame", true);
      if (keep.page !== undefined) f.set("page", keep.page);
      f.set("x", keep.x);
      f.set("y", keep.y);
      f.set("css", css);
      frames.insert(Math.min(index < 0 ? frames.length : index, frames.length), [original]);
      for (const c of comments) moveComment(doc, c.id, { frame: original, x: c.x, y: c.y }, origin);
      return;
    }
    // A layer: the option frame's copy goes back where the original was.
    const kids = (childrenOf(opt)?.toArray() ?? []).filter((k) => getNode(doc, k)?.get("type") === "element");
    let root: ParsedElement;
    if (kids.length === 1) {
      root = parseHTML(serialize(reader(doc), kids[0])).nodes.find((p): p is ParsedElement => p.type === "element")!;
    } else {
      // Several layers in the option: keep them together in one container.
      const inner = (childrenOf(opt)?.toArray() ?? []).map((k) => serialize(reader(doc), k)).join("");
      root = parseHTML(`<div>${inner}</div>`).nodes.find((p): p is ParsedElement => p.type === "element")!;
      root.style = [...(styleOf(opt)?.entries() ?? [])].filter(([p]) => !/^(position|overflow|width|height)$/.test(p));
    }
    const placement = [...(styleOf(orig)?.entries() ?? [])].filter(([p]) => PLACEMENT.test(p));
    root.style = [...root.style.filter(([p]) => !PLACEMENT.test(p)), ...placement];
    const name = attrsOf(orig)?.get("data-name");
    root.attrs = root.attrs.filter(([k]) => k !== "data-name");
    if (name) root.attrs.unshift(["data-name", name]);
    const css = frameInfo(doc, optionId).css;
    const frame = frameOf(doc, original);
    for (const o of options) deleteFrame(doc, o);
    const { parent, index } = detach(doc, original);
    deleteSubtree(doc, original);
    root.id = original;
    insertParsed(doc, root, parent);
    childrenOf(requireNode(doc, parent!))!.insert(index, [original]);
    appendCss(doc, frame, css);
    if (frame) for (const c of comments) moveComment(doc, c.id, { frame, x: c.x, y: c.y }, origin);
  }, origin);
  return { ids: [kept], warnings: [] };
}

/** Remove a set's options and keep the original. Takes the original's id or any option's. */
export function discardVariations(doc: Y.Doc, id: string, origin: unknown): OpResult {
  const set = variationSetOf(doc, id);
  if (!set?.options.length) throw new Error(`#${id} has no options to discard.`);
  doc.transact(() => {
    for (const o of set.options) deleteFrame(doc, o.id);
  }, origin);
  return { ids: set.options.map((o) => o.id), warnings: [] };
}

/** Is this layer an option frame, or inside one? (For "keep" from a selection.) */
export function optionOf(doc: Y.Doc, id: string): string | undefined {
  const f = getNode(doc, id) ? frameOf(doc, id) : undefined;
  return f && variationOf(doc, f) ? f : undefined;
}
