/**
 * Shape operations: boolean groups, flatten, outline stroke, divide, the shape builder, masks
 * and outlined text. Shared by the editor (menus, shortcuts, the shape builder tool) and agents
 * (the `shape` tool).
 *
 * Layers placed with left/top (absolute) are read from their styles. Layers laid out by flex or
 * flow have no position of their own: the caller passes `rects` (each layer's box in its
 * parent, before transforms), measured where the design is rendered.
 */
import type * as Y from "yjs";
import { attrsOf, childrenOf, getNode, isFrame, nodesOf, parentOf, styleOf, type YNode } from "../doc";
import { deleteSubtree, detach, insertHTML, replaceNode, requireElement, setStyles } from "../ops";
import { headSize, type Heads } from "../shapes";
import { parsePath, pathBounds, serializePath, vectorHTML, type Bounds, type Pt, type VPath } from "../vector";
import { combine, geometryReady, strokeShape, type BoolOp, type FillRule } from "./engine";
import { arrange, type Arrangement } from "./faces";
import { apply, transformPath, translate } from "./curves";
import { BOOL_OPS, RESULT_SVG, isResultSvg, regenerate, type MaskType } from "./generated";
import {
  boxOf,
  cornerRadii,
  innerPath,
  layerMatrix,
  layerShape,
  placement,
  px,
  roundedRectPath,
  type LayerBox,
  type LayerShape,
} from "./operands";

export type Rects = Record<string, LayerBox>;

const r2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) => String(r2(n) === 0 ? 0 : r2(n));
const pxv = (n: number) => `${fmt(n)}px`;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export const OP_NAMES: Record<BoolOp, string> = { union: "Union", subtract: "Subtract", intersect: "Intersect", exclude: "Exclude" };

function needEngine() {
  if (!geometryReady()) throw new Error("The geometry engine is still loading; try again in a moment.");
}

const attr = (n: YNode, k: string) => attrsOf(n)?.get(k);
const shapeOf = (n: YNode) => attr(n, "data-shape");
const isAbs = (n: YNode) => /^(absolute|fixed)$/.test(styleOf(n)?.get("position") ?? "");
const isGeneratedGroup = (n: YNode | undefined) => !!n && (shapeOf(n) === "boolean" || !!attrsOf(n)?.has("data-mask"));

/** Layers that share one parent, bottom to top (document order). */
function siblings(doc: Y.Doc, ids: string[], what: string): { parent: string; sorted: string[] } {
  const uniq = [...new Set(ids)];
  if (!uniq.length) throw new Error(`Select layers to ${what}.`);
  for (const id of uniq) {
    const n = requireElement(doc, id);
    if (isFrame(n) && attrsOf(n)?.has("data-free")) throw new Error(`To ${what}, put the layers in a frame first.`);
    if (isFrame(n)) throw new Error(`Frames can't be used to ${what}: pick layers inside one.`);
    if (isResultSvg(n)) throw new Error("That's a boolean group's result; pick the group or a shape inside it.");
  }
  const parents = new Set(uniq.map((id) => parentOf(getNode(doc, id)!)));
  if (parents.size !== 1) throw new Error(`To ${what}, pick layers that are in the same group or frame.`);
  const parent = [...parents][0]!;
  const order = childrenOf(getNode(doc, parent)!)!.toArray();
  return { parent, sorted: uniq.sort((a, b) => order.indexOf(a) - order.indexOf(b)) };
}

function parentSize(doc: Y.Doc, parent: string, rects?: Rects): { w: number; h: number } {
  const r = rects?.[parent];
  if (r) return { w: r.w, h: r.h };
  const s = styleOf(getNode(doc, parent)!)!;
  return { w: px(s.get("width")) || 0, h: px(s.get("height")) || 0 };
}

/** Where a layer sits in its parent (measured, or from its styles). */
export function placeOf(doc: Y.Doc, id: string, rects?: Rects): LayerBox {
  const n = getNode(doc, id)!;
  const p = parentOf(n);
  const measured = rects?.[id];
  // Inside boolean and mask groups, and for absolute layers, the styles say exactly.
  if (measured && !isAbs(n) && !isGeneratedGroup(p ? getNode(doc, p) : undefined)) return measured;
  const size = p ? parentSize(doc, p, rects) : undefined;
  const box = boxOf(doc, id, size);
  if (!measured) return box;
  const s = styleOf(n)!;
  // Sizes and places the styles don't give in px (auto, right/bottom pins, calc()): as measured.
  const out = { ...box };
  if (!Number.isFinite(px(s.get("width"), size?.w))) out.w = measured.w;
  if (!Number.isFinite(px(s.get("height"), size?.h))) out.h = measured.h;
  if (!Number.isFinite(px(s.get("left"), size?.w))) out.x = measured.x;
  if (!Number.isFinite(px(s.get("top"), size?.h))) out.y = measured.y;
  return out;
}

function unionBounds(list: (Bounds | null)[]): Bounds | null {
  const bs = list.filter((b): b is Bounds => !!b);
  if (!bs.length) return null;
  return {
    minX: Math.min(...bs.map((b) => b.minX)),
    minY: Math.min(...bs.map((b) => b.minY)),
    maxX: Math.max(...bs.map((b) => b.maxX)),
    maxY: Math.max(...bs.map((b) => b.maxY)),
  };
}

const boxBounds = (b: LayerBox): Bounds => ({ minX: b.x, minY: b.y, maxX: b.x + b.w, maxY: b.y + b.h });

/** A layer's area in its parent (what a boolean, the shape builder or a mask uses). */
export function areaOf(doc: Y.Doc, id: string, rects?: Rects): LayerShape | null {
  const p = parentOf(getNode(doc, id)!);
  return layerShape(doc, id, p ? parentSize(doc, p, rects) : undefined, placeOf(doc, id, rects));
}

// ---------- paint ----------

const PAINT = [
  "fill",
  "fill-rule",
  "fill-opacity",
  "stroke",
  "stroke-width",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-dasharray",
  "stroke-dashoffset",
  "stroke-opacity",
];
const EFFECTS = ["opacity", "mix-blend-mode", "filter"];

/** The first plain color in a background (gradients and pictures become their first color stop). */
function solidOf(bg: string | undefined): string | null {
  if (!bg || bg === "none" || bg === "transparent") return null;
  if (/^var\(/.test(bg.trim())) return bg.trim();
  const m = /(#[0-9a-fA-F]{3,8}\b|(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\([^)]*\)|var\(--[\w-]+(?:,[^)]*)?\))/.exec(bg);
  if (m) return m[1];
  const word = /^[a-zA-Z]+$/.exec(bg.trim());
  return word && !/^(none|initial|inherit|unset)$/.test(word[0]) ? word[0] : null;
}

const TEXT_TAGS = new Set([
  "p",
  "span",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "a",
  "label",
  "li",
  "button",
  "strong",
  "em",
  "small",
  "blockquote",
  "figcaption",
  "td",
  "th",
]);
/** Text (a paragraph, a heading, a span with words…): it takes part in shapes as its glyphs. */
export const isTextLayer = (doc: Y.Doc, id: string) => {
  const n = getNode(doc, id);
  return !!n && n.get("type") === "element" && isTextLike(doc, n);
};
const isTextLike = (doc: Y.Doc, n: YNode) =>
  !!attr(n, "data-outline") ||
  TEXT_TAGS.has(String(n.get("tag"))) ||
  (childrenOf(n)?.toArray() ?? []).some((c) => getNode(doc, c)?.get("type") === "text");

/** Does a layer show as its stroke only (a pen line, a line)? */
function strokeOnly(n: YNode): boolean {
  const s = styleOf(n)!;
  if (shapeOf(n) === "line") return true;
  const k = shapeOf(n);
  return (
    (k === "vector" || k === "polygon" || k === "star" || k === "boolean") &&
    s.get("fill") === "none" &&
    (px(s.get("stroke-width")) || 0) > 0
  );
}

/** Does a layer paint its inside (a fill, a background, text)? */
function hasFill(doc: Y.Doc, n: YNode): boolean {
  const s = styleOf(n)!;
  const k = shapeOf(n);
  if (k === "line") return false;
  if (k === "vector" || k === "polygon" || k === "star" || k === "boolean") return s.get("fill") !== "none";
  if (isTextLike(doc, n) || n.get("tag") === "img") return true;
  const bg = s.get("background") ?? s.get("background-color") ?? s.get("background-image");
  return !!bg && !/^(none|transparent)$/.test(bg.trim());
}

/** CSS for a vector that looks like this layer (its fill, stroke and effects). */
export function paintOf(doc: Y.Doc, id: string): Record<string, string> {
  const n = getNode(doc, id)!;
  const s = styleOf(n)!;
  const out: Record<string, string> = {};
  for (const k of EFFECTS) if (s.get(k)) out[k] = s.get(k)!;
  const k = shapeOf(n);
  if (k === "vector" || k === "polygon" || k === "star" || k === "boolean") {
    for (const p of PAINT) if (s.get(p)) out[p] = s.get(p)!;
    out.fill ??= "#d9d9d9";
  } else if (k === "line") {
    out.fill = "none";
    out.stroke = s.get("stroke") ?? "#1e1e1e";
    out["stroke-width"] = s.get("stroke-width") ?? "2px";
    for (const p of ["stroke-linecap", "stroke-linejoin", "stroke-dasharray", "stroke-dashoffset", "stroke-opacity"])
      if (s.get(p)) out[p] = s.get(p)!;
  } else if (isTextLike(doc, n)) {
    out.fill = s.get("color") ?? "#0f172a";
  } else {
    out.fill = solidOf(s.get("background-color")) ?? solidOf(s.get("background")) ?? (n.get("tag") === "img" ? "#d9d9d9" : "#d9d9d9");
    const border = s.get("border");
    const bw = px(s.get("border-width")) || px(border?.split(/\s+/).find((x) => /^[\d.]+(px)?$/.test(x)));
    if (bw > 0 && !/\bnone\b/.test(border ?? "")) {
      out.stroke = solidOf(s.get("border-color")) ?? solidOf(border?.replace(/^[\d.]+px\s+\w+\s*/, "")) ?? "#000000";
      out["stroke-width"] = pxv(bw);
    }
  }
  out["stroke-linejoin"] ??= "round";
  return out;
}

/** Paint for a layer's area as a filled vector (a stroke-only layer fills with its stroke color). */
function areaPaint(doc: Y.Doc, id: string): Record<string, string> {
  const p = paintOf(doc, id);
  if (!strokeOnly(getNode(doc, id)!)) return p;
  const { fill: _f, stroke, "stroke-width": _w, "stroke-dasharray": _d, "stroke-dashoffset": _o, "stroke-linecap": _c, ...rest } = p;
  return { ...rest, fill: stroke ?? "#1e1e1e" };
}

const styleText = (o: Record<string, string>) =>
  Object.entries(o)
    .map(([k, v]) => `${k}: ${v}`)
    .join("; ");

// ---------- making layers ----------

/** HTML for a vector from a path in parent coordinates: the box hugs it. */
function vectorAt(
  path: VPath,
  opts: { name: string; paint: Record<string, string>; absolute: boolean; rule?: FillRule; attrs?: Record<string, string> },
) {
  const b = pathBounds(path) ?? { minX: 0, minY: 0, maxX: 1, maxY: 1 };
  const local = transformPath(path, translate(-b.minX, -b.minY));
  const paint = { ...opts.paint };
  if (opts.rule === "evenodd") paint["fill-rule"] = "evenodd";
  else delete paint["fill-rule"];
  return {
    html: vectorHTML({
      name: esc(opts.name),
      d: serializePath(local),
      w: Math.max(b.maxX - b.minX, 0.01),
      h: Math.max(b.maxY - b.minY, 0.01),
      ...(opts.absolute ? { x: b.minX, y: b.minY } : {}),
      style: styleText(paint),
      attrs: opts.attrs,
    }),
    bounds: b,
  };
}

/** Insert HTML into a parent at an index and return the new layer's id. */
function put(doc: Y.Doc, parent: string, html: string, index: number, origin: unknown): string {
  return insertHTML(doc, parent, html, index, origin).ids[0];
}

function remove(doc: Y.Doc, ids: string[]) {
  for (const id of ids) {
    if (!getNode(doc, id)) continue;
    detach(doc, id);
    deleteSubtree(doc, id);
  }
}

/**
 * Wrap layers in a group placed at `b` (absolute) or where the first one was (flow); the layers
 * inside are placed with left/top. Returns the group's id.
 */
function wrap(
  doc: Y.Doc,
  parent: string,
  sorted: string[],
  b: Bounds,
  absolute: boolean,
  head: { attrs: Record<string, string>; style: Record<string, string>; inner?: string },
  rects: Rects | undefined,
  origin: unknown,
): string {
  const children = childrenOf(getNode(doc, parent)!)!;
  const at = children.toArray().indexOf(sorted[0]);
  const places = new Map(sorted.map((id) => [id, placeOf(doc, id, rects)]));
  const pos = absolute ? `position: absolute; left: ${pxv(b.minX)}; top: ${pxv(b.minY)}; ` : "position: relative; flex-shrink: 0; ";
  const style = `${pos}width: ${pxv(Math.max(0.01, b.maxX - b.minX))}; height: ${pxv(Math.max(0.01, b.maxY - b.minY))}; ${styleText(head.style)}`;
  const attrs = Object.entries(head.attrs)
    .map(([k, v]) => (v === "" ? ` ${k}` : ` ${k}="${esc(v)}"`))
    .join("");
  const group = put(doc, parent, `<div${attrs} style="${esc(style)}">${head.inner ?? ""}</div>`, at, origin);
  const list = childrenOf(getNode(doc, group)!)!;
  for (const id of sorted) {
    detach(doc, id);
    list.push([id]);
    getNode(doc, id)!.set("parent", group);
    const p = places.get(id)!;
    const s = styleOf(getNode(doc, id)!)!;
    for (const k of [
      "right",
      "bottom",
      "inset",
      "margin",
      "margin-top",
      "margin-right",
      "margin-bottom",
      "margin-left",
      "flex",
      "flex-grow",
      "flex-basis",
      "align-self",
      "justify-self",
      "order",
      "grid-area",
      "grid-column",
      "grid-row",
    ]) {
      if (s.has(k)) s.delete(k);
    }
    s.set("position", "absolute");
    s.set("left", pxv(p.x - b.minX));
    s.set("top", pxv(p.y - b.minY));
    if (!Number.isFinite(px(s.get("width")))) s.set("width", pxv(p.w));
    if (!Number.isFinite(px(s.get("height")))) s.set("height", pxv(p.h));
  }
  return group;
}

// ---------- boolean groups ----------

/**
 * Combine layers into a live boolean group (they stay editable inside it). The bottom layer is
 * the base; the group takes the top layer's paint (the bottom one's for subtract), as in Figma.
 */
export function booleanLayers(doc: Y.Doc, ids: string[], op: BoolOp, origin: unknown, opts: { rects?: Rects; name?: string } = {}): string {
  needEngine();
  if (!BOOL_OPS.includes(op)) throw new Error(`Unknown boolean operation "${op}": use union, subtract, intersect or exclude.`);
  const { parent, sorted } = siblings(doc, ids, "combine");
  const shapes = sorted.map((id) => areaOf(doc, id, opts.rects));
  const b =
    unionBounds(shapes.map((s) => (s ? pathBounds(s.path) : null))) ??
    unionBounds(sorted.map((id) => boxBounds(placeOf(doc, id, opts.rects))))!;
  const absolute = sorted.every((id) => isAbs(getNode(doc, id)!)) || isGeneratedGroup(getNode(doc, parent));
  const source = op === "subtract" ? sorted[0] : sorted[sorted.length - 1];
  const paint = areaPaint(doc, source);
  let group = "";
  doc.transact(() => {
    group = wrap(
      doc,
      parent,
      sorted,
      b,
      absolute,
      {
        attrs: { "data-name": opts.name ?? OP_NAMES[op], "data-shape": "boolean", "data-op": op },
        style: paint,
        inner: RESULT_SVG(b.maxX - b.minX, b.maxY - b.minY),
      },
      opts.rects,
      origin,
    );
    regenerate(doc, group, origin);
  }, origin);
  return group;
}

/** Take a boolean group apart: its shapes go back to its parent, where they are now. */
export function ungroupBoolean(doc: Y.Doc, id: string, origin: unknown, rects?: Rects): string[] {
  const n = requireElement(doc, id);
  if (shapeOf(n) !== "boolean" && !attrsOf(n)?.has("data-mask")) throw new Error("That isn't a boolean or mask group.");
  const parent = parentOf(n)!;
  const at = placeOf(doc, id, rects);
  const abs = isAbs(n);
  const kids: string[] = [];
  doc.transact(() => {
    const list = childrenOf(n)!.toArray();
    const target = childrenOf(getNode(doc, parent)!)!;
    let index = target.toArray().indexOf(id);
    for (const c of list) {
      const k = getNode(doc, c);
      if (!k) continue;
      if (k.get("type") !== "element" || isResultSvg(k)) continue;
      kids.push(c);
    }
    if (abs || isGeneratedGroup(getNode(doc, parent))) {
      // Each layer lands where it shows now: its center through the group's placement (turned
      // and scaled with it), its own turn plus the group's, its size times the group's scale.
      const G = placement(doc, id, at);
      const turn = Math.atan2(G[1], G[0]);
      const sx = Math.hypot(G[0], G[1]),
        sy = Math.hypot(G[2], G[3]);
      for (const c of kids) {
        const kn = getNode(doc, c)!;
        const s = styleOf(kn)!;
        const b = boxOf(doc, c, { w: at.w, h: at.h });
        const own = layerMatrix(s, b.w, b.h);
        const center = apply(G, { x: b.x + b.w / 2, y: b.y + b.h / 2 });
        const w = b.w * sx,
          h = b.h * sy;
        if (Math.abs(sx - 1) > 1e-4 || Math.abs(sy - 1) > 1e-4) {
          s.set("width", pxv(w));
          s.set("height", pxv(h));
        }
        s.set("left", pxv(center.x - w / 2));
        s.set("top", pxv(center.y - h / 2));
        for (const k of ["right", "bottom"]) if (s.has(k)) s.delete(k);
        const deg = ((Math.atan2(own[1], own[0]) + turn) * 180) / Math.PI;
        const norm = Math.round(((((deg % 360) + 540) % 360) - 180) * 100) / 100;
        if (Math.abs(norm) > 0.005) s.set("rotate", `${norm}deg`);
        else if (s.has("rotate")) s.delete("rotate");
      }
    } else {
      // The group sat in a layout (flex, flow): its layers join it.
      for (const c of kids) {
        const s = styleOf(getNode(doc, c)!)!;
        for (const k of ["position", "left", "top", "right", "bottom"]) if (s.has(k)) s.delete(k);
      }
    }
    detach(doc, id);
    for (const c of list) {
      if (kids.includes(c)) continue;
      if (getNode(doc, c)) deleteSubtree(doc, c);
    }
    childrenOf(n)!.delete(0, childrenOf(n)!.length);
    target.insert(index, kids);
    index += kids.length;
    for (const c of kids) getNode(doc, c)!.set("parent", parent);
    nodesOf(doc).delete(id);
  }, origin);
  return kids;
}

// ---------- flatten ----------

/** What a layer draws, as a path in its parent (open paths stay open): for flatten. */
function drawnPath(doc: Y.Doc, id: string, rects?: Rects): { path: VPath; rule: FillRule } | null {
  const n = getNode(doc, id)!;
  const box = placeOf(doc, id, rects);
  const m = placement(doc, id, box);
  const s = styleOf(n)!;
  const k = shapeOf(n);
  const outline = attr(n, "data-outline");
  if (outline) {
    const [, ow, oh] = /^(\S+)\s+(\S+)/.exec(attr(n, "data-outline-box") ?? "") ?? [];
    const p = transformPath(parsePath(outline), [box.w / (Number(ow) || box.w || 1), 0, 0, box.h / (Number(oh) || box.h || 1), 0, 0]);
    return { path: transformPath(p, m), rule: "nonzero" };
  }
  if (k === "line") {
    const sw = px(s.get("stroke-width")) || 2;
    const y = box.h / 2;
    let d = `M0 ${y}L${box.w} ${y}`;
    const heads = (attr(n, "data-heads") ?? "none") as Heads;
    const { len, half } = headSize(sw);
    if (heads === "start" || heads === "both") d += `M${len} ${y - half}L0 ${y}L${len} ${y + half}`;
    if (heads === "end" || heads === "both") d += `M${box.w - len} ${y - half}L${box.w} ${y}L${box.w - len} ${y + half}`;
    return { path: transformPath(parsePath(d), m), rule: "nonzero" };
  }
  if (k === "vector" || k === "polygon" || k === "star" || k === "boolean") {
    const inner = innerPath(doc, n, k === "boolean");
    if (!inner?.d) return null;
    const p = transformPath(parsePath(inner.d), [box.w / inner.vw, 0, 0, box.h / inner.vh, 0, 0]);
    return { path: transformPath(p, m), rule: ((s.get("fill-rule") as FillRule) ?? inner.rule ?? "nonzero") as FillRule };
  }
  if (isTextLike(doc, n) && !attr(n, "data-outline")) return null;
  return { path: transformPath(roundedRectPath(box.w, box.h, cornerRadii(s, box.w, box.h)), m), rule: "nonzero" };
}

/**
 * Flatten layers into one plain vector with the same look: a boolean group's result, a vector's
 * modifiers (rounded corners, offset, simplify), a shape's transform all become its points.
 * One layer keeps its id and name. Returns the vector's id.
 */
export function flattenLayers(doc: Y.Doc, ids: string[], origin: unknown, opts: { rects?: Rects } = {}): string {
  const { parent, sorted } = siblings(doc, ids, "flatten");
  const parts = sorted.map((id) => ({ id, g: drawnPath(doc, id, opts.rects) }));
  const missing = parts.find((p) => !p.g);
  if (missing) {
    const n = getNode(doc, missing.id)!;
    throw new Error(
      isTextLike(doc, n)
        ? `"${attr(n, "data-name") ?? "Text"}" is text: outline it first (outline text), then flatten.`
        : `"${attr(n, "data-name") ?? n.get("tag")}" has nothing to flatten.`,
    );
  }
  const top = sorted[sorted.length - 1];
  let path = parts.flatMap((p) => p.g!.path);
  let rule: FillRule = parts.length === 1 ? parts[0].g!.rule : "nonzero";
  // Several filled shapes: one outline of all of them (overlaps stay filled whichever way each
  // was drawn, and each keeps its own fill rule). Stroked lines stay lines alongside.
  if (parts.length > 1 && geometryReady()) {
    const filled = parts.filter((p) => !strokeOnly(getNode(doc, p.id)!));
    if (filled.length > 1) {
      const u = combine(
        filled.map((p) => ({ d: serializePath(p.g!.path), rule: p.g!.rule })),
        "union",
      );
      const lines = parts.filter((p) => strokeOnly(getNode(doc, p.id)!)).flatMap((p) => p.g!.path);
      path = [...parsePath(u.d), ...lines];
      rule = u.rule ?? "nonzero";
    }
  }
  const absolute = sorted.every((id) => isAbs(getNode(doc, id)!)) || isGeneratedGroup(getNode(doc, parent));
  const name = sorted.length === 1 ? (attr(getNode(doc, top)!, "data-name") ?? "Vector") : "Vector";
  const { html } = vectorAt(path, { name, paint: paintOf(doc, top), absolute, rule });
  let out = "";
  doc.transact(() => {
    if (sorted.length === 1) {
      out = replaceNode(doc, top, html, origin).ids[0];
      return;
    }
    const index = childrenOf(getNode(doc, parent)!)!.toArray().indexOf(top);
    out = put(doc, parent, html, index + 1, origin);
    remove(doc, sorted);
  }, origin);
  return out;
}

// ---------- outline stroke ----------

function strokeOptions(s: Y.Map<string>) {
  const dash = (s.get("stroke-dasharray") ?? "")
    .split(/[\s,]+/)
    .map((x) => px(x))
    .filter((x) => Number.isFinite(x));
  return {
    join: (s.get("stroke-linejoin") as "miter" | "round" | "bevel" | undefined) ?? "miter",
    cap: (s.get("stroke-linecap") as "butt" | "round" | "square" | undefined) ?? "butt",
    miterLimit: Number(s.get("stroke-miterlimit")) || 4,
    dash: dash.length ? (dash.length % 2 ? [...dash, ...dash] : dash) : undefined,
    dashOffset: px(s.get("stroke-dashoffset")) || 0,
  };
}

/** The area a layer's stroke (or border) paints, in its parent. */
function strokeArea(doc: Y.Doc, id: string, rects?: Rects): { path: VPath; color: string } | null {
  const n = getNode(doc, id)!;
  const s = styleOf(n)!;
  const k = shapeOf(n);
  const box = placeOf(doc, id, rects);
  const m = placement(doc, id, box);
  if (k === "line" || k === "vector" || k === "polygon" || k === "star" || k === "boolean") {
    const sw = px(s.get("stroke-width")) || (k === "line" ? 2 : 0);
    const color = s.get("stroke") ?? (k === "line" ? "#1e1e1e" : "none");
    if (sw <= 0 || color === "none") return null;
    const g = drawnPath(doc, id, rects);
    if (!g) return null;
    // Stroke in the layer's own box (strokes don't scale with it), then place it.
    const local = transformPath(g.path, inverse(m));
    const d = strokeShape(
      { d: serializePath(local) },
      { width: sw, ...strokeOptions(s), ...(k === "line" ? { join: "miter" as const } : {}) },
    ).d;
    return d ? { path: transformPath(parsePath(d), m), color } : null;
  }
  // A box's border: the ring between its outline and the outline inset by the border width.
  const border = s.get("border");
  const bw = px(s.get("border-width")) || px(border?.split(/\s+/).find((x) => /^[\d.]+(px)?$/.test(x)));
  if (!(bw > 0) || /\bnone\b/.test(border ?? "") || s.get("border-style") === "none") return null;
  const radii = cornerRadii(s, box.w, box.h);
  const outer = roundedRectPath(box.w, box.h, radii);
  const inner = transformPath(
    roundedRectPath(
      Math.max(0, box.w - 2 * bw),
      Math.max(0, box.h - 2 * bw),
      radii.map((c) => ({ rx: Math.max(0, c.rx - bw), ry: Math.max(0, c.ry - bw) })) as typeof radii,
    ),
    translate(bw, bw),
  );
  const ring = combine([{ d: serializePath(outer) }, { d: serializePath(inner) }], "subtract").d;
  const color = solidOf(s.get("border-color")) ?? solidOf(border?.replace(/^[\d.]+px\s+\w+\s*/, "")) ?? "#000000";
  return ring ? { path: transformPath(parsePath(ring), m), color } : null;
}

function inverse(m: [number, number, number, number, number, number]): [number, number, number, number, number, number] {
  const det = m[0] * m[3] - m[1] * m[2] || 1e-12;
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}

/**
 * Turn strokes into filled shapes (to edit their outline, or to keep their look at any size).
 * A layer that has a fill keeps it, and its stroke becomes a new vector just above it; a
 * stroke-only layer is replaced. Returns the stroke vectors' ids.
 */
export function outlineStroke(doc: Y.Doc, ids: string[], origin: unknown, opts: { rects?: Rects } = {}): string[] {
  needEngine();
  const out: string[] = [];
  const todo = ids.map((id) => ({ id, area: strokeArea(doc, id, opts.rects) }));
  if (!todo.some((t) => t.area)) throw new Error("Nothing to outline: the selection has no stroke or border.");
  doc.transact(() => {
    for (const { id, area } of todo) {
      if (!area) continue;
      const n = getNode(doc, id)!;
      const parent = parentOf(n)!;
      const s = styleOf(n)!;
      const absolute = isAbs(n) || isGeneratedGroup(getNode(doc, parent));
      const effects = Object.fromEntries(EFFECTS.filter((k) => s.get(k)).map((k) => [k, s.get(k)!]));
      const name = attr(n, "data-name") ?? "Vector";
      const filled = hasFill(doc, n);
      const { html } = vectorAt(area.path, {
        name: filled ? `${name} stroke` : name,
        paint: { ...effects, fill: area.color, stroke: "none", "stroke-width": "0px" },
        absolute,
      });
      if (!filled) {
        out.push(replaceNode(doc, id, html, origin).ids[0]);
        continue;
      }
      const index = childrenOf(getNode(doc, parent)!)!.toArray().indexOf(id);
      out.push(put(doc, parent, html, index + 1, origin));
      const strip: Record<string, null> = {};
      for (const k of [
        "stroke",
        "stroke-width",
        "stroke-dasharray",
        "stroke-dashoffset",
        "border",
        "border-width",
        "border-color",
        "border-style",
      ]) {
        if (s.has(k)) strip[k] = null;
      }
      setStyles(doc, [id], strip, origin);
    }
  }, origin);
  return out;
}

// ---------- divide and the shape builder ----------

/** The regions the layers' areas cut each other into (in their parent's coordinates). */
/**
 * Why a layer can't be cut into regions (divide, the shape builder), or null when it can: those
 * replace layers with plain shapes, so text, pictures and layers holding other layers stay out.
 */
export function uncuttable(doc: Y.Doc, id: string): string | null {
  const n = getNode(doc, id);
  if (n?.get("type") !== "element") return "That layer is gone.";
  const name = `"${attr(n, "data-name") ?? n.get("tag")}"`;
  if (isTextLike(doc, n)) return `${name} is text: outline it first (Outline text).`;
  if (["img", "video", "picture", "canvas", "iframe"].includes(String(n.get("tag"))))
    return `${name} is a picture: use it in a mask instead.`;
  const k = shapeOf(n);
  if (k === "vector" || k === "polygon" || k === "star" || k === "line" || k === "boolean") return null;
  if (childNodesOf(doc, n).some((c) => getNode(doc, c)?.get("type") === "element")) return `${name} holds other layers: flatten it first.`;
  return null;
}

export function layerFaces(doc: Y.Doc, ids: string[], rects?: Rects): Arrangement & { ids: string[] } {
  needEngine();
  const { sorted } = siblings(doc, ids, "build shapes");
  for (const id of sorted) {
    const why = uncuttable(doc, id);
    if (why) throw new Error(why);
  }
  const shapes = sorted.map((id) => areaOf(doc, id, rects));
  // path-bool works on clean outlines: resolve each shape's self-overlaps first.
  const inputs = shapes.map((s) => {
    if (!s) return { path: [] as VPath, rule: "nonzero" as FillRule };
    const c = combine([{ d: serializePath(s.path), rule: s.rule }], "union");
    return { path: parsePath(c.d), rule: c.rule ?? "nonzero" };
  });
  return { ...arrange(inputs), ids: sorted };
}

/**
 * Cut overlapping layers into a group of separate shapes, one per region (each painted like the
 * top layer over it). Returns the group's id.
 */
export function divideLayers(doc: Y.Doc, ids: string[], origin: unknown, opts: { rects?: Rects } = {}): string {
  const faces = layerFaces(doc, ids, opts.rects);
  if (!faces.faces.length) throw new Error("Nothing to divide: the layers have no area.");
  const { parent, sorted } = siblings(doc, ids, "divide");
  const absolute = sorted.every((id) => isAbs(getNode(doc, id)!)) || isGeneratedGroup(getNode(doc, parent));
  const b = unionBounds(faces.faces.map((f) => f.bounds))!;
  const index = childrenOf(getNode(doc, parent)!)!
    .toArray()
    .indexOf(sorted[sorted.length - 1]);
  let group = "";
  doc.transact(() => {
    const kids = faces.faces.map((f, i) => {
      const owner = sorted[f.covers[f.covers.length - 1]];
      const local = transformPath(f.path, translate(-b.minX, -b.minY));
      return vectorAt(local, { name: `Piece ${i + 1}`, paint: areaPaint(doc, owner), absolute: true }).html;
    });
    const pos = absolute ? `position: absolute; left: ${pxv(b.minX)}; top: ${pxv(b.minY)}; ` : "position: relative; flex-shrink: 0; ";
    group = put(
      doc,
      parent,
      `<div data-name="Divided" style="${pos}width: ${pxv(b.maxX - b.minX)}; height: ${pxv(b.maxY - b.minY)}">${kids.join("")}</div>`,
      index + 1,
      origin,
    );
    remove(doc, sorted);
  }, origin);
  return group;
}

/**
 * The shape builder: merge the regions under `points` into one new shape (painted like the
 * first region's top layer), or delete them. Layers that covered those regions lose them (and
 * become vectors); a layer left with nothing is removed. Returns the layers to keep building
 * with (the new shape included).
 */
export function buildShapes(
  doc: Y.Doc,
  ids: string[],
  points: Pt[],
  mode: "merge" | "delete",
  origin: unknown,
  opts: { rects?: Rects } = {},
): { ids: string[]; made?: string } {
  const faces = layerFaces(doc, ids, opts.rects);
  const picked = [...new Set(points.map((p) => faces.faceAt(p)).filter((i) => i >= 0))];
  if (!picked.length) return { ids: faces.ids };
  const merged = faces.merge(picked);
  if (!merged.trim()) return { ids: faces.ids };
  const { parent, sorted } = siblings(doc, faces.ids, "build shapes");
  const start = faces.faceAt(points[0]);
  const first = faces.faces[start >= 0 ? start : picked[0]];
  const owner = sorted[first.covers[first.covers.length - 1]];
  const touched = new Set(picked.flatMap((i) => faces.faces[i].covers));
  const absolute = sorted.every((id) => isAbs(getNode(doc, id)!)) || isGeneratedGroup(getNode(doc, parent));
  const keep: string[] = [];
  let made: string | undefined;
  doc.transact(() => {
    // The merged shape goes above the layers it came from.
    if (mode === "merge") {
      const top = sorted[Math.max(...[...touched])];
      const index = childrenOf(getNode(doc, parent)!)!.toArray().indexOf(top);
      made = put(
        doc,
        parent,
        vectorAt(parsePath(merged), { name: "Shape", paint: areaPaint(doc, owner), absolute }).html,
        index + 1,
        origin,
      );
    }
    sorted.forEach((id, i) => {
      if (!touched.has(i)) {
        keep.push(id);
        return;
      }
      const area = areaOf(doc, id, opts.rects);
      const rest = area ? combine([{ d: serializePath(area.path), rule: area.rule }, { d: merged }], "subtract") : { d: "" };
      const path = parsePath(rest.d);
      const b = pathBounds(path);
      if (!rest.d.trim() || !b || b.maxX - b.minX < 0.05 || b.maxY - b.minY < 0.05) {
        remove(doc, [id]);
        return;
      }
      const n = getNode(doc, id)!;
      const { html } = vectorAt(path, { name: attr(n, "data-name") ?? "Vector", paint: areaPaint(doc, id), absolute, rule: rest.rule });
      keep.push(replaceNode(doc, id, html, origin).ids[0]);
    });
  }, origin);
  const order = childrenOf(getNode(doc, parent)!)!.toArray();
  const all = [...keep, ...(made ? [made] : [])].filter((id) => getNode(doc, id));
  return { ids: all.sort((a, b) => order.indexOf(a) - order.indexOf(b)), made };
}

// ---------- masks ----------

/**
 * Use the bottom layer as a mask for the layers above it (all in a new mask group). With one
 * layer, it masks every layer above it in its parent, as in Figma. Returns the group's id.
 */
export function maskLayers(doc: Y.Doc, ids: string[], origin: unknown, opts: { type?: MaskType; rects?: Rects } = {}): string {
  let list = [...new Set(ids)];
  if (list.length === 1) {
    const n = requireElement(doc, list[0]);
    const parent = parentOf(n);
    const kids = parent ? childrenOf(getNode(doc, parent)!)!.toArray() : [];
    const above = kids
      .slice(kids.indexOf(list[0]) + 1)
      .filter((c) => getNode(doc, c)?.get("type") === "element" && !isResultSvg(getNode(doc, c)));
    if (!above.length) throw new Error("Nothing to mask: put layers above the mask, or select them with it.");
    list = [list[0], ...above];
  }
  const { parent, sorted } = siblings(doc, list, "mask");
  const mask = sorted[0];
  const shape = areaOf(doc, mask, opts.rects);
  const b = (shape && pathBounds(shape.path)) ?? boxBounds(placeOf(doc, mask, opts.rects));
  const absolute = sorted.every((id) => isAbs(getNode(doc, id)!)) || isGeneratedGroup(getNode(doc, parent));
  let group = "";
  doc.transact(() => {
    group = wrap(
      doc,
      parent,
      sorted,
      b,
      absolute,
      { attrs: { "data-name": "Mask group", "data-mask": opts.type ?? "alpha" }, style: {} },
      opts.rects,
      origin,
    );
    regenerate(doc, group, origin);
  }, origin);
  return group;
}

/** Release a mask group: its layers go back to its parent (the mask too, visible again). */
export function releaseMask(doc: Y.Doc, id: string, origin: unknown, rects?: Rects): string[] {
  const n = requireElement(doc, id);
  if (!attrsOf(n)?.has("data-mask")) throw new Error("That isn't a mask group.");
  return ungroupBoolean(doc, id, origin, rects);
}

// ---------- outlined text ----------

/**
 * Turn text into a vector of its glyphs (needs its outline, data-outline, which the editor and
 * the server measure where it's rendered). Returns the vector's id (the same id).
 */
export function outlineText(doc: Y.Doc, id: string, origin: unknown, opts: { rects?: Rects } = {}): string {
  const n = requireElement(doc, id);
  const d = attr(n, "data-outline");
  if (!d) throw new Error("That text has no outline yet (it's measured where the design is rendered).");
  // No glyphs (an empty layer, or no font could be loaded): keep the text rather than lose it.
  const b = pathBounds(parsePath(d));
  if (!b || b.maxX - b.minX < 0.01 || b.maxY - b.minY < 0.01)
    throw new Error(`"${attr(n, "data-name") ?? "Text"}" has no glyphs to outline (its font couldn't be loaded).`);
  return flattenLayers(doc, [id], origin, opts);
}

/** Layers a design can treat as shapes for booleans, the shape builder and flatten. */
export function shapeable(doc: Y.Doc, id: string): boolean {
  const n = getNode(doc, id);
  if (n?.get("type") !== "element" || isFrame(n) || isResultSvg(n)) return false;
  const tag = String(n.get("tag"));
  if (["svg", "path", "g", "script", "style"].includes(tag)) return false;
  return true;
}

export { boxBounds, unionBounds };

/** Is this text that a boolean or mask uses as its shape (so it needs its glyph outline)? */
export function textNeedsOutline(doc: Y.Doc, id: string): boolean {
  const n = getNode(doc, id);
  if (n?.get("type") !== "element" || !isTextLike(doc, n)) return false;
  if (attr(n, "data-outline") !== undefined) return true;
  const p = parentOf(n);
  const pn = p ? getNode(doc, p) : undefined;
  if (!pn) return false;
  if (shapeOf(pn) === "boolean") return true;
  if (attrsOf(pn)?.has("data-mask")) return childNodesOf(doc, pn).find((c) => getNode(doc, c)?.get("type") === "element") === id;
  return false;
}

const childNodesOf = (doc: Y.Doc, n: YNode) => (childrenOf(n)?.toArray() ?? []).filter((c) => getNode(doc, c));

/**
 * Text layers whose outlines a change may have made stale (or that now need one): the changed
 * layers, the text they're in, and text shapes inside changed boolean and mask groups.
 */
export function staleTextOutlines(doc: Y.Doc, changed: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const id of changed) {
    const n = getNode(doc, id);
    if (!n) continue;
    // The text itself, or a span inside it.
    for (let cur: string | null = id, i = 0; cur && i < 50; i++) {
      const c = getNode(doc, cur);
      if (!c || isFrame(c)) break;
      if (textNeedsOutline(doc, cur)) out.add(cur);
      cur = parentOf(c);
    }
    // A group whose shapes changed (a text moved in).
    if (isGeneratedGroup(n)) for (const c of childNodesOf(doc, n)) if (textNeedsOutline(doc, c)) out.add(c);
  }
  return [...out];
}
