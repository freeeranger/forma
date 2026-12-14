/**
 * Layers whose look is computed from other geometry, kept current as you edit:
 *
 * Boolean groups combine the shapes inside them (union, subtract, intersect, exclude). The shapes
 * stay real layers you can select and edit; they're hidden, and the group draws the result:
 *
 *   <div data-shape="boolean" data-op="subtract" style="position: absolute; left: 40px; top: 40px;
 *        width: 120px; height: 80px; fill: #7c3aed">
 *     <svg data-result viewBox="0 0 120 80" preserveAspectRatio="none" …><path d="…"/></svg>
 *     <div data-name="Base" style="position: absolute; left: 0; top: 0; width: 120px; height: 80px; …"></div>
 *     <div data-shape="ellipse" style="position: absolute; left: 60px; top: 20px; …"></div>
 *   </div>
 *
 * The group's box always hugs the result. Resizing the group scales the shapes inside.
 *
 * Modifiers, live on vectors, polygons, stars and boolean groups (the shape stays editable; the
 * drawn path is computed): data-radius (round every corner, px), data-radii (some points:
 * "0:2=8 0:5=12", subpath:point=radius), data-simplify (0–100: fewer points, smoother), and
 * data-offset (px, grows or shrinks the outline; data-offset-join miter | round | bevel). A
 * vector's own path is kept on its <path> as data-source while modifiers are on.
 *
 * Mask groups (data-mask="alpha" | "vector" | "luminance") show what's inside only within their
 * first layer, the mask: its outline clips (clip-path), and an image or gradient on it masks by
 * its transparency (or brightness).
 *
 * watchGenerated keeps them current: after every local change it recomputes the affected layers
 * in the same undo step (each environment recomputes its own changes; remote ones arrive done).
 */
import type * as Y from "yjs";
import { attrsOf, childrenOf, getNode, isFrame, nodesOf, parentOf, styleOf, type YNode } from "../doc";
import { insertHTML } from "../ops";
import { lineEnds, lineGeometry } from "../shapes";
import { MODIFIER_ATTRS, parsePath, pathBounds, polygonPath, serializePath, starPath, type Bounds, type VPath } from "../vector";
import { combine, geometryReady, offsetShape, whenGeometryReady, type BoolOp, type FillRule } from "./engine";
import { apply, roundCorners, simplifyPath, transformPath, translate } from "./curves";
import { boxOf, layerMatrix, layerShape, px } from "./operands";

export const BOOL_OPS: BoolOp[] = ["union", "subtract", "intersect", "exclude"];

const r2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) => String(r2(n) === 0 ? 0 : r2(n));
const pxv = (n: number) => `${fmt(n)}px`;

const attr = (n: YNode | undefined, k: string) => (n ? attrsOf(n)?.get(k) : undefined);
export const isBoolean = (doc: Y.Doc, id: string) => attr(getNode(doc, id), "data-shape") === "boolean";
export const isMaskGroup = (doc: Y.Doc, id: string) => !!getNode(doc, id) && !!attrsOf(getNode(doc, id)!)?.has("data-mask");
export const isResultSvg = (n: YNode | undefined) => !!n && n.get("tag") === "svg" && !!attrsOf(n)?.has("data-result");

// ---------- modifiers ----------

export type Join = "miter" | "round" | "bevel";
export type Modifiers = { radius: number; radii: Map<string, number>; offset: number; join: Join; simplify: number };

export function parseRadii(s: string | undefined): Map<string, number> {
  const out = new Map<string, number>();
  for (const part of (s ?? "").split(/[\s,;]+/)) {
    const m = /^(\d+):(\d+)=(-?[\d.]+)$/.exec(part);
    if (m && Number(m[3]) > 0) out.set(`${m[1]}:${m[2]}`, Number(m[3]));
  }
  return out;
}

export const formatRadii = (m: Map<string, number>) =>
  [...m]
    .filter(([, r]) => r > 0)
    .map(([k, r]) => `${k}=${fmt(r)}`)
    .join(" ");

export function modifiersOf(n: YNode): Modifiers {
  const a = attrsOf(n);
  const num = (k: string) => {
    const v = Number(a?.get(k));
    return Number.isFinite(v) ? v : 0;
  };
  const join = a?.get("data-offset-join");
  return {
    radius: Math.max(0, num("data-radius")),
    radii: parseRadii(a?.get("data-radii")),
    offset: num("data-offset"),
    join: join === "round" || join === "bevel" ? join : "miter",
    simplify: Math.max(0, Math.min(100, num("data-simplify"))),
  };
}

export const hasModifiers = (m: Modifiers) => m.radius > 0 || m.radii.size > 0 || m.offset !== 0 || m.simplify > 0;

/** A path with modifiers applied: rounded corners, then simplified, then offset. */
export function applyModifiers(path: VPath, rule: FillRule, m: Modifiers, size: number): { d: string; rule: FillRule } {
  let p = path;
  if (m.radius > 0 || m.radii.size) p = roundCorners(p, (si, ni) => m.radii.get(`${si}:${ni}`) ?? m.radius);
  if (m.simplify > 0) p = simplifyPath(p, m.simplify, size);
  let d = serializePath(p);
  if (m.offset && geometryReady()) {
    const o = offsetShape({ d, rule }, m.offset, m.join);
    d = serializePath(parsePath(o.d));
    rule = o.rule ?? rule;
  }
  return { d, rule };
}

// ---------- small writers (only when the value changes, so recomputing is idempotent) ----------

function setStyle(n: YNode, k: string, v: string | null) {
  const s = styleOf(n)!;
  if (v === null) {
    if (s.has(k)) s.delete(k);
  } else if (s.get(k) !== v) s.set(k, v);
}

function setAttr(n: YNode, k: string, v: string | null) {
  const a = attrsOf(n)!;
  if (v === null) {
    if (a.has(k)) a.delete(k);
  } else if (a.get(k) !== v) a.set(k, v);
}

const childNodes = (doc: Y.Doc, n: YNode) =>
  (childrenOf(n)?.toArray() ?? []).map((c) => [c, getNode(doc, c)] as const).filter((x): x is readonly [string, YNode] => !!x[1]);

function svgPath(doc: Y.Doc, svg: YNode): YNode | undefined {
  return childNodes(doc, svg).find(([, c]) => c.get("tag") === "path")?.[1];
}

// ---------- vectors with modifiers ----------

const isVectorKind = (n: YNode) => {
  const s = attr(n, "data-shape");
  return s === "vector" || s === "polygon" || s === "star";
};

/** Redraw a vector's path from its own path and modifiers (and, after a resize with modifiers on, keep px units). */
export function renderVector(doc: Y.Doc, id: string) {
  const n = getNode(doc, id);
  if (!n || !isVectorKind(n)) return;
  const svgEntry = childNodes(doc, n).find(([, c]) => c.get("tag") === "svg");
  const path = svgEntry && svgPath(doc, svgEntry[1]);
  if (!svgEntry || !path) return;
  const svg = svgEntry[1];
  const mods = modifiersOf(n);
  const pa = attrsOf(path)!;
  const source = pa.get("data-source") ?? pa.get("d") ?? "";
  if (!hasModifiers(mods)) {
    if (pa.has("data-source")) {
      setAttr(path, "d", source);
      setAttr(path, "data-source", null);
    }
    return;
  }
  const s = styleOf(n)!;
  const vb = (attrsOf(svg)?.get("viewBox") ?? "0 0 100 100").split(/[\s,]+/).map(Number);
  let vw = vb[2] || 100,
    vh = vb[3] || 100;
  let src = parsePath(source);
  // Modifiers work in px: after a resize, the path takes the box's size and the viewBox follows.
  const w = px(s.get("width")),
    h = px(s.get("height"));
  if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 && (Math.abs(w - vw) > 0.01 || Math.abs(h - vh) > 0.01)) {
    src = transformPath(src, [w / vw, 0, 0, h / vh, 0, 0]);
    vw = w;
    vh = h;
    setAttr(svg, "viewBox", `0 0 ${fmt(vw)} ${fmt(vh)}`);
  }
  // Polygons and stars come from their numbers.
  const kind = attr(n, "data-shape");
  if (kind === "polygon") src = polygonPath(vw, vh, Number(attr(n, "data-sides") ?? 3));
  if (kind === "star") src = starPath(vw, vh, Number(attr(n, "data-points") ?? 5), Number(attr(n, "data-ratio") ?? 0.38));
  const rule = (s.get("fill-rule") as FillRule | undefined) ?? "nonzero";
  const out = applyModifiers(src, rule, mods, Math.max(vw, vh));
  setAttr(path, "data-source", serializePath(src));
  setAttr(path, "d", out.d);
}

// ---------- boolean groups ----------

export const RESULT_SVG = (w: number, h: number) =>
  `<svg data-result viewBox="0 0 ${fmt(Math.max(w, 0.01))} ${fmt(Math.max(h, 0.01))}" preserveAspectRatio="none" style="position: absolute; left: 0; top: 0; width: 100%; height: 100%; overflow: visible; display: block"><path d="" vector-effect="non-scaling-stroke"></path></svg>`;

/** The shapes a boolean group combines (its element children but the result, visible ones). */
export function operandsOf(doc: Y.Doc, id: string): string[] {
  const n = getNode(doc, id);
  if (!n) return [];
  return childNodes(doc, n)
    .filter(([, c]) => c.get("type") === "element" && !isResultSvg(c) && !attrsOf(c)?.has("hidden"))
    .map(([cid]) => cid);
}

function resultOf(doc: Y.Doc, n: YNode): { svg: YNode; path: YNode } | null {
  const svg = childNodes(doc, n).find(([, c]) => isResultSvg(c))?.[1];
  const path = svg && svgPath(doc, svg);
  return svg && path ? { svg, path } : null;
}

/** Scale a layer's box (and a line's ends) by sx, sy within its parent. */
function scaleLayer(doc: Y.Doc, id: string, sx: number, sy: number) {
  const n = getNode(doc, id)!;
  const s = styleOf(n)!;
  if (attr(n, "data-shape") === "line") {
    const sw = px(s.get("stroke-width")) || 2;
    const L = px(s.get("left")) || 0,
      T = px(s.get("top")) || 0,
      W = px(s.get("width")) || 0,
      H = px(s.get("height")) || sw;
    const deg = parseFloat((s.get("rotate") ?? "0").split(/\s+/).pop()!) || 0;
    const { a, b } = lineEnds(L, T, W, H, deg);
    for (const [k, v] of Object.entries(lineGeometry({ x: a.x * sx, y: a.y * sy }, { x: b.x * sx, y: b.y * sy }, sw))) setStyle(n, k, v);
    return;
  }
  for (const [k, f] of [
    ["left", sx],
    ["top", sy],
    ["width", sx],
    ["height", sy],
  ] as const) {
    const v = px(s.get(k));
    if (Number.isFinite(v)) setStyle(n, k, pxv(v * f));
  }
}

/** Recompute a boolean group: scale its shapes if the group was resized, combine them, hug the result. */
export function renderBoolean(doc: Y.Doc, id: string, origin: unknown, resized = false) {
  const n = getNode(doc, id);
  if (!n || !isBoolean(doc, id)) return;
  const s = styleOf(n)!;
  let res = resultOf(doc, n);
  if (!res) {
    insertHTML(doc, id, RESULT_SVG(px(s.get("width")) || 1, px(s.get("height")) || 1), 0, origin);
    res = resultOf(doc, n);
    if (!res) return;
  }
  const operands = operandsOf(doc, id);
  const elementKids = childNodes(doc, n).filter(([, c]) => c.get("type") === "element" && !isResultSvg(c));
  if (!elementKids.length) {
    // Nothing left to combine: the group goes, as in Figma.
    const parent = parentOf(n);
    if (parent && !isFrame(n)) {
      const list = childrenOf(getNode(doc, parent)!)!;
      const i = list.toArray().indexOf(id);
      if (i >= 0) list.delete(i, 1);
      const drop = (x: string) => {
        for (const c of childrenOf(getNode(doc, x)!)?.toArray() ?? []) if (getNode(doc, c)) drop(c);
        nodesOf(doc).delete(x);
      };
      drop(id);
    }
    return;
  }
  if (!s.get("position") || s.get("position") === "static") setStyle(n, "position", "relative");
  const vb = (attrsOf(res.svg)?.get("viewBox") ?? "").split(/[\s,]+/).map(Number);
  const W0 = px(s.get("width")),
    H0 = px(s.get("height"));
  // Resized from outside (a handle, the W/H fields, an agent): the shapes scale with it. Only
  // when this change set the size (not a size merged from another client's edit, or an undo
  // that restored both the size and the shapes).
  if (resized && attrsOf(res.path)?.get("d") && vb[2] > 0 && vb[3] > 0 && Number.isFinite(W0) && Number.isFinite(H0) && W0 > 0 && H0 > 0) {
    const sx = W0 / vb[2],
      sy = H0 / vb[3];
    if (Math.abs(sx - 1) > 1e-4 || Math.abs(sy - 1) > 1e-4) {
      for (const o of operands) {
        scaleLayer(doc, o, sx, sy);
        // Nested groups and vectors with modifiers follow their own new size right away.
        regenerate(doc, o, origin, true);
      }
    }
  }
  const size = { w: Number.isFinite(W0) ? W0 : vb[2] || 0, h: Number.isFinite(H0) ? H0 : vb[3] || 0 };
  const shapes = operands.map((o) => layerShape(doc, o, size)).filter((x) => !!x);
  const op = (BOOL_OPS as string[]).includes(attr(n, "data-op") ?? "") ? (attr(n, "data-op") as BoolOp) : "union";
  const combined = shapes.length
    ? combine(
        shapes.map((x) => ({ d: serializePath(x.path), rule: x.rule })),
        op,
      )
    : { d: "", rule: "nonzero" as FillRule };
  const result = parsePath(combined.d);
  // The box hugs the result (or, when nothing's left of it, the shapes).
  let b = pathBounds(result);
  if (!b) {
    const all = shapes.flatMap((x) => {
      const pb = pathBounds(x.path);
      return pb ? [pb] : [];
    });
    b = all.length
      ? {
          minX: Math.min(...all.map((q) => q.minX)),
          minY: Math.min(...all.map((q) => q.minY)),
          maxX: Math.max(...all.map((q) => q.maxX)),
          maxY: Math.max(...all.map((q) => q.maxY)),
        }
      : { minX: 0, minY: 0, maxX: size.w, maxY: size.h };
  }
  const { W, H } = hug(doc, id, b, W0, H0);
  const local = transformPath(result, translate(-b.minX, -b.minY));
  const out = applyModifiers(local, combined.rule ?? "nonzero", modifiersOf(n), Math.max(W, H));
  setAttr(res.svg, "viewBox", `0 0 ${fmt(W)} ${fmt(H)}`);
  setAttr(res.path, "d", out.d);
  setAttr(res.path, "fill-rule", out.rule === "evenodd" ? "evenodd" : null);
}

/**
 * Make a group's box hug `b` (in its own coordinates): the layers inside shift by -min, and the
 * group moves by the same amount on screen (turned with it, around its own origin), so nothing
 * moves where you see it. Returns the new size.
 */
function hug(doc: Y.Doc, id: string, b: Bounds, W0: number, H0: number): { W: number; H: number } {
  const n = getNode(doc, id)!;
  const s = styleOf(n)!;
  const W = Math.max(0.01, b.maxX - b.minX),
    H = Math.max(0.01, b.maxY - b.minY);
  const dx = Math.abs(b.minX) > 0.005 ? b.minX : 0,
    dy = Math.abs(b.minY) > 0.005 ? b.minY : 0;
  if (dx || dy) {
    for (const o of operandsAll(doc, id)) {
      const os = styleOf(getNode(doc, o)!)!;
      const L = px(os.get("left")),
        T = px(os.get("top"));
      setStyle(getNode(doc, o)!, "left", pxv((Number.isFinite(L) ? L : 0) - dx));
      setStyle(getNode(doc, o)!, "top", pxv((Number.isFinite(T) ? T : 0) - dy));
    }
  }
  // Keep the group where its result is: move its box by the shift (turned with the group).
  const L = px(s.get("left")),
    T = px(s.get("top"));
  const absolute = s.get("position") === "absolute" || s.get("position") === "fixed";
  if (absolute && Number.isFinite(L) && Number.isFinite(T) && Number.isFinite(W0) && Number.isFinite(H0)) {
    // Every point must land where it did: L' + M_new(p - min) = L + M_old(p), so at p = min:
    // L' = L + M_old(min) - M_new(0) (the transform's origin moves with the box).
    const before = apply(layerMatrix(s, W0, H0), { x: b.minX, y: b.minY });
    const after = apply(layerMatrix(s, W, H), { x: 0, y: 0 });
    const nl = L + before.x - after.x,
      nt = T + before.y - after.y;
    if (Math.abs(nl - L) > 0.005) setStyle(n, "left", pxv(nl));
    if (Math.abs(nt - T) > 0.005) setStyle(n, "top", pxv(nt));
  }
  if (!Number.isFinite(W0) || Math.abs(W0 - W) > 0.005) setStyle(n, "width", pxv(W));
  if (!Number.isFinite(H0) || Math.abs(H0 - H) > 0.005) setStyle(n, "height", pxv(H));
  return { W, H };
}

/** Every element child but the result (hidden ones too: they move with the group). */
function operandsAll(doc: Y.Doc, id: string): string[] {
  return childNodes(doc, getNode(doc, id)!)
    .filter(([, c]) => c.get("type") === "element" && !isResultSvg(c))
    .map(([cid]) => cid);
}

// ---------- mask groups ----------

export type MaskType = "alpha" | "vector" | "luminance";
const MASK_STYLES = ["clip-path", "mask-image", "mask-size", "mask-position", "mask-repeat", "mask-mode"];

/** The mask layer of a mask group: its first layer. */
export function maskLayerOf(doc: Y.Doc, id: string): string | undefined {
  const n = getNode(doc, id);
  return n ? childNodes(doc, n).find(([, c]) => c.get("type") === "element")?.[0] : undefined;
}

export function clearMaskStyles(n: YNode) {
  for (const k of MASK_STYLES) setStyle(n, k, null);
}

/** Recompute a mask group's clip (and alpha mask) from its mask layer. */
export function renderMask(doc: Y.Doc, id: string) {
  const n = getNode(doc, id);
  if (!n || !isMaskGroup(doc, id)) return;
  const mask = maskLayerOf(doc, id);
  const m = mask ? getNode(doc, mask) : undefined;
  if (!m || attrsOf(m)?.has("hidden")) return clearMaskStyles(n);
  const s = styleOf(n)!;
  const W0 = px(s.get("width")),
    H0 = px(s.get("height"));
  let size = { w: W0 || 0, h: H0 || 0 };
  let shape = layerShape(doc, mask!, size);
  // The group's box hugs its mask, as in Figma.
  const mb = shape && pathBounds(shape.path);
  if (mb && mb.maxX - mb.minX > 0.01 && mb.maxY - mb.minY > 0.01) {
    const { W, H } = hug(doc, id, mb, W0, H0);
    size = { w: W, h: H };
    shape = layerShape(doc, mask!, size);
  }
  const type = (attr(n, "data-mask") as MaskType) || "alpha";
  const d = shape ? serializePath(shape.path) : "";
  setStyle(n, "clip-path", d ? `path(${shape?.rule === "evenodd" ? "evenodd, " : ""}"${d}")` : "inset(50%)");
  // Transparency (or brightness) of the mask layer's picture, gradient or opacity.
  const ms = styleOf(m)!;
  const box = boxOf(doc, mask!, size);
  let image: string | null = null;
  if (type !== "vector") {
    const src = m.get("tag") === "img" ? attrsOf(m)?.get("src") : undefined;
    const bg = ms.get("background-image") ?? ms.get("background");
    if (src) image = `url("${src.replace(/"/g, "%22")}")`;
    else if (bg && /gradient\(|url\(/.test(bg))
      image = (/(?:repeating-)?(?:linear|radial|conic)-gradient\(.*\)|url\([^)]*\)/.exec(bg)?.[0] ?? null) as string | null;
    const op = Number(ms.get("opacity"));
    if (!image && Number.isFinite(op) && op < 1) image = `linear-gradient(rgba(0, 0, 0, ${fmt(op)}), rgba(0, 0, 0, ${fmt(op)}))`;
  }
  setStyle(n, "mask-image", image);
  setStyle(n, "mask-size", image ? `${pxv(box.w)} ${pxv(box.h)}` : null);
  setStyle(n, "mask-position", image ? `${pxv(box.x)} ${pxv(box.y)}` : null);
  setStyle(n, "mask-repeat", image ? "no-repeat" : null);
  setStyle(n, "mask-mode", image && type === "luminance" ? "luminance" : null);
}

// ---------- keeping them current ----------

/** Does a vector carry modifiers (or a leftover source path)? */
function vectorNeedsRender(doc: Y.Doc, n: YNode): boolean {
  if (!isVectorKind(n)) return false;
  if (MODIFIER_ATTRS.some((k) => attrsOf(n)?.has(k))) return true;
  const svg = childNodes(doc, n).find(([, c]) => c.get("tag") === "svg")?.[1];
  const path = svg && svgPath(doc, svg);
  return !!path && !!attrsOf(path)?.has("data-source");
}

/** Recompute one generated layer (no-op for anything else). */
export function regenerate(doc: Y.Doc, id: string, origin: unknown, resized = false) {
  const n = getNode(doc, id);
  if (n?.get("type") !== "element") return;
  if (isBoolean(doc, id)) renderBoolean(doc, id, origin, resized);
  else if (isMaskGroup(doc, id)) renderMask(doc, id);
  else if (vectorNeedsRender(doc, n)) renderVector(doc, id);
}

/** Generated layers affected by changes to these layers: the layers themselves and the groups around them, deepest first. */
export function affectedBy(doc: Y.Doc, ids: Iterable<string>): string[] {
  const out = new Map<string, number>();
  for (const id of ids) {
    let depth = 0;
    let cur: string | null = id;
    // Walk up to find boolean and mask groups (any change inside them counts) and the vector that owns a path.
    const chain: string[] = [];
    for (let guard = 0; cur && guard < 1000; guard++) {
      chain.push(cur);
      const n = getNode(doc, cur);
      if (!n || isFrame(n)) break;
      cur = parentOf(n);
    }
    depth = chain.length;
    chain.forEach((c, i) => {
      const n = getNode(doc, c);
      if (n?.get("type") !== "element") return;
      const d = depth - i;
      if (isBoolean(doc, c) || isMaskGroup(doc, c)) out.set(c, Math.max(out.get(c) ?? 0, d));
      // A vector's own path or box changed (not something deep inside a boolean's shapes).
      else if (i <= 2 && vectorNeedsRender(doc, n)) out.set(c, Math.max(out.get(c) ?? 0, d));
    });
  }
  return [...out].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

/** Layers a transaction changed (attributes, styles, children, text), by id. */
export function changedLayers(doc: Y.Doc, tr: Y.Transaction): string[] {
  const nodes: unknown = nodesOf(doc);
  const ids = new Set<string>();
  for (const [type, keys] of tr.changed) {
    if (type === nodes) {
      for (const k of keys) if (k) ids.add(k);
      continue;
    }
    let t: { parent: unknown } | null = type as unknown as { parent: unknown };
    while (t && t.parent !== nodes) t = t.parent as { parent: unknown } | null;
    if (t) ids.add(String((t as unknown as YNode).get("id")));
  }
  const map = nodesOf(doc);
  const out: string[] = [];
  for (const id of ids) {
    const n = map.get(id);
    if (!n) continue;
    if (n.get("type") === "text") {
      const p = n.get("parent");
      if (typeof p === "string") out.push(p);
    } else out.push(id);
  }
  return out;
}

/**
 * Keep generated layers current: after each local change, recompute what it affects in the same
 * undo step (same origin). Before the engine loads, changes wait for it. Returns a stop function.
 */
/** Layers whose width or height style this transaction set. */
export function resizedLayers(doc: Y.Doc, tr: Y.Transaction): Set<string> {
  const out = new Set<string>();
  for (const [type, keys] of tr.changed) {
    if (!keys.has("width") && !keys.has("height")) continue;
    const owner = (type as unknown as { parent: unknown }).parent as YNode | null;
    if (owner && typeof owner.get === "function" && owner.get("style") === type) {
      const id = owner.get("id");
      if (typeof id === "string" && getNode(doc, id) === owner) out.add(id);
    }
  }
  return out;
}

export function watchGenerated(doc: Y.Doc): () => void {
  const ours = new WeakSet<Y.Transaction>();
  const waiting = new Map<string, unknown>();
  const waitingResized = new Set<string>();
  const run = (ids: string[], origin: unknown, resized: Set<string>) => {
    if (!ids.length) return;
    doc.transact((t) => {
      ours.add(t);
      for (const id of ids) regenerate(doc, id, origin, resized.has(id));
    }, origin);
  };
  const onTransaction = (tr: Y.Transaction) => {
    if (!tr.local || ours.has(tr)) return;
    const changed = changedLayers(doc, tr);
    if (!changed.length) return;
    const targets = affectedBy(doc, changed);
    if (!targets.length) return;
    const resized = resizedLayers(doc, tr);
    if (!geometryReady()) {
      for (const id of targets) waiting.set(id, tr.origin);
      for (const id of resized) waitingResized.add(id);
      whenGeometryReady(() => {
        if (!waiting.size) return;
        const ids = [...waiting.keys()];
        const origin = waiting.get(ids[0]);
        const r = new Set(waitingResized);
        waiting.clear();
        waitingResized.clear();
        run(affectedBy(doc, ids), origin, r);
      });
      return;
    }
    run(targets, tr.origin, resized);
  };
  doc.on("afterTransaction", onTransaction);
  return () => doc.off("afterTransaction", onTransaction);
}

/** Recompute every generated layer in a design (after loading one made elsewhere, or in tests). */
export function regenerateAll(doc: Y.Doc, origin: unknown) {
  const ids = [...nodesOf(doc).keys()];
  doc.transact(() => {
    for (const id of affectedBy(doc, ids)) regenerate(doc, id, origin);
  }, origin);
}
