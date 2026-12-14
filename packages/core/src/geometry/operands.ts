/**
 * Layers as geometry: the outline a layer fills, as a path in its parent's coordinates (CSS px).
 * Read from the layer's own styles, so it works anywhere (server, tests), not only where the
 * design is rendered. Shapes inside boolean groups and mask groups are placed with left/top.
 *
 *  - vectors, polygons, stars, booleans: their path, stretched to the box (what you see);
 *    a vector with no fill but a stroke counts as its stroke;
 *  - lines: the stroke (as a shape);
 *  - text with an outline (data-outline, from "outline text" or a boolean): its glyphs;
 *  - anything else: its box, with its border radius (an ellipse at 50%).
 *
 * Then the layer's rotate, scale and transform (around its transform-origin).
 */
import type * as Y from "yjs";
import { attrsOf, childrenOf, getNode, styleOf, type YNode } from "../doc";
import { ellipsePath, parsePath, serializePath, type Pt, type VNode, type VPath } from "../vector";
import { multiply, rotateM, scaleM, transformPath, translate, IDENTITY, type Matrix } from "./curves";
import { geometryReady, strokeShape, type FillRule } from "./engine";

/** A length in px: "12px", "12", or a percentage of `ref`. NaN when it isn't one. */
export function px(v: string | undefined, ref = 0): number {
  if (v === undefined) return NaN;
  const s = v.trim().replace(/\s*!important$/, "");
  if (s.endsWith("%")) return (parseFloat(s) / 100) * ref;
  if (/^-?[\d.]+(px)?$/.test(s)) return parseFloat(s);
  // calc() of percentages and pixels (center constraints: calc(50% - 60px)).
  const c = /^calc\((.*)\)$/.exec(s);
  if (c) {
    // Terms alternate with their operators: ["50%", "-", "60px"].
    const parts = c[1].trim().split(/\s+([+-])\s+/);
    let sum = 0;
    for (let i = 0; i < parts.length; i += 2) {
      const term = parts[i].trim();
      // A percentage of an unknown size can't be worked out.
      const v = term.endsWith("%")
        ? ref > 0
          ? (parseFloat(term) / 100) * ref
          : NaN
        : /^-?[\d.]+(px)?$/.test(term)
          ? parseFloat(term)
          : NaN;
      if (!Number.isFinite(v)) return NaN;
      sum += parts[i - 1] === "-" ? -v : v;
    }
    return sum;
  }
  return NaN;
}

function angle(v: string): number {
  const m = /^(-?[\d.]+)(deg|rad|turn|grad)?$/.exec(v.trim());
  if (!m) return 0;
  const n = parseFloat(m[1]);
  return m[2] === "rad" ? n : m[2] === "turn" ? n * 2 * Math.PI : m[2] === "grad" ? (n * Math.PI) / 200 : (n * Math.PI) / 180;
}

/** CSS transform functions we can follow (rotate, scale, translate, matrix, skew-free). */
function transformMatrix(t: string, w: number, h: number): Matrix {
  let m: Matrix = IDENTITY;
  for (const f of t.matchAll(/([a-zA-Z]+)\(([^)]*)\)/g)) {
    const name = f[1].toLowerCase();
    const args = f[2].split(/[\s,]+/).filter(Boolean);
    if (name === "rotate" || name === "rotatez") m = multiply(m, rotateM(angle(args[0] ?? "0")));
    else if (name === "scale") m = multiply(m, scaleM(parseFloat(args[0]) || 1, parseFloat(args[1] ?? args[0]) || 1));
    else if (name === "scalex") m = multiply(m, scaleM(parseFloat(args[0]) || 1, 1));
    else if (name === "scaley") m = multiply(m, scaleM(1, parseFloat(args[0]) || 1));
    else if (name === "translate") m = multiply(m, translate(px(args[0], w) || 0, px(args[1], h) || 0));
    else if (name === "translatex") m = multiply(m, translate(px(args[0], w) || 0, 0));
    else if (name === "translatey") m = multiply(m, translate(0, px(args[0], h) || 0));
    else if (name === "matrix" && args.length === 6) m = multiply(m, args.map(Number) as Matrix);
  }
  return m;
}

/** transform-origin → px in the box (default the center). */
function originOf(v: string | undefined, w: number, h: number): Pt {
  const parts = (v ?? "50% 50%").trim().split(/\s+/);
  const word = (s: string, len: number) =>
    s === "left" || s === "top" ? 0 : s === "right" || s === "bottom" ? len : s === "center" ? len / 2 : px(s, len);
  const x = word(parts[0] ?? "50%", w),
    y = word(parts[1] ?? "50%", h);
  return { x: Number.isFinite(x) ? x : w / 2, y: Number.isFinite(y) ? y : h / 2 };
}

/** The layer's own transform (rotate, scale, transform) about its origin, in box coordinates. */
export function layerMatrix(style: Y.Map<string>, w: number, h: number): Matrix {
  const rot = style.get("rotate");
  const sc = style.get("scale");
  const tf = style.get("transform");
  const tr = style.get("translate");
  if (!rot && !sc && !tr && (!tf || tf === "none")) return IDENTITY;
  const o = originOf(style.get("transform-origin"), w, h);
  // CSS applies translate, rotate, scale, then transform (each about the origin).
  let m = translate(o.x, o.y);
  if (tr && tr !== "none") {
    const [tx, ty] = tr.trim().split(/\s+/);
    m = multiply(m, translate(px(tx, w) || 0, px(ty, h) || 0));
  }
  if (rot && rot !== "none") m = multiply(m, rotateM(angle(rot.split(/\s+/).pop()!)));
  if (sc && sc !== "none") {
    const [sx, sy] = sc.split(/\s+/).map(Number);
    m = multiply(m, scaleM(sx || 1, Number.isFinite(sy) ? sy : sx || 1));
  }
  if (tf && tf !== "none") m = multiply(m, transformMatrix(tf, w, h));
  return multiply(m, translate(-o.x, -o.y));
}

type Corner = { rx: number; ry: number };

/** The four corner radii from border-radius (shorthand with "/" and the longhands), in px, CSS-scaled to fit. */
export function cornerRadii(style: Y.Map<string>, w: number, h: number): [Corner, Corner, Corner, Corner] {
  const list = (s: string) => s.trim().split(/\s+/).filter(Boolean);
  const expand = (v: string[]) => {
    const [a, b = a, c = a, d = b] = v;
    return [a, b, c, d];
  };
  const short = style.get("border-radius");
  let xs = ["0", "0", "0", "0"],
    ys = ["0", "0", "0", "0"];
  if (short) {
    const [hx, hy] = short.split("/");
    xs = expand(list(hx));
    ys = hy ? expand(list(hy)) : xs;
  }
  const longs = ["border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius", "border-bottom-left-radius"];
  longs.forEach((k, i) => {
    const v = style.get(k);
    if (!v) return;
    const [a, b = a] = list(v);
    xs[i] = a;
    ys[i] = b;
  });
  const corners = xs.map((x, i) => ({ rx: Math.max(0, px(x, w) || 0), ry: Math.max(0, px(ys[i], h) || 0) })) as [
    Corner,
    Corner,
    Corner,
    Corner,
  ];
  // CSS: radii that don't fit scale down together.
  const [tl, tr, br, bl] = corners;
  const f = Math.min(
    1,
    w / (tl.rx + tr.rx || Infinity),
    w / (bl.rx + br.rx || Infinity),
    h / (tl.ry + bl.ry || Infinity),
    h / (tr.ry + br.ry || Infinity),
  );
  return corners.map((c) => ({ rx: c.rx * f, ry: c.ry * f })) as [Corner, Corner, Corner, Corner];
}

const K = 0.5522847498;

/** A box with (elliptical, per-corner) rounded corners, from (0, 0) to (w, h). */
export function roundedRectPath(w: number, h: number, r: [Corner, Corner, Corner, Corner]): VPath {
  const [tl, tr, br, bl] = r;
  const nodes: VNode[] = [];
  const add = (x: number, y: number, inn?: Pt, out?: Pt) =>
    nodes.push({ x, y, mode: "corner", ...(inn ? { in: inn } : {}), ...(out ? { out } : {}) });
  const round = (c: Corner) => c.rx > 0.001 && c.ry > 0.001;
  if (round(tl)) add(0, tl.ry, undefined, { x: 0, y: tl.ry * (1 - K) });
  else add(0, 0);
  if (round(tl)) add(tl.rx, 0, { x: tl.rx * (1 - K), y: 0 });
  if (round(tr)) {
    add(w - tr.rx, 0, undefined, { x: w - tr.rx * (1 - K), y: 0 });
    add(w, tr.ry, { x: w, y: tr.ry * (1 - K) });
  } else add(w, 0);
  if (round(br)) {
    add(w, h - br.ry, undefined, { x: w, y: h - br.ry * (1 - K) });
    add(w - br.rx, h, { x: w - br.rx * (1 - K), y: h });
  } else add(w, h);
  if (round(bl)) {
    add(bl.rx, h, undefined, { x: bl.rx * (1 - K), y: h });
    add(0, h - bl.ry, { x: 0, y: h - bl.ry * (1 - K) });
  } else add(0, h);
  // Drop a point that lands on the next one (a side fully taken by its corners).
  const out = nodes.filter((nd, i) => {
    const next = nodes[(i + 1) % nodes.length];
    if (Math.hypot(nd.x - next.x, nd.y - next.y) > 1e-6) return true;
    if (nd.in) next.in = nd.in;
    return false;
  });
  return [{ closed: true, nodes: out }];
}

const shapeAttr = (n: YNode) => attrsOf(n)?.get("data-shape");

/** The svg > path inside a drawn layer (a vector, or a boolean's result). */
export function innerPath(doc: Y.Doc, n: YNode, result: boolean): { d: string; vw: number; vh: number; rule?: FillRule } | null {
  const svg = childrenOf(n)
    ?.toArray()
    .map((c) => getNode(doc, c))
    .find((c) => c?.get("tag") === "svg" && (!result || attrsOf(c)?.has("data-result")));
  const path =
    svg &&
    childrenOf(svg)
      ?.toArray()
      .map((c) => getNode(doc, c))
      .find((c) => c?.get("tag") === "path");
  if (!svg || !path) return null;
  const vb = (attrsOf(svg)?.get("viewBox") ?? "0 0 100 100").split(/[\s,]+/).map(Number);
  const rule = attrsOf(path)?.get("fill-rule") as FillRule | undefined;
  return { d: attrsOf(path)?.get("d") ?? "", vw: vb[2] || 100, vh: vb[3] || 100, rule };
}

/** Where a layer sits in its parent and how big it is (px), from its styles; vectors fall back to their viewBox. */
export type LayerBox = { x: number; y: number; w: number; h: number };

export function boxOf(doc: Y.Doc, id: string, parentSize?: { w: number; h: number }): LayerBox {
  const n = getNode(doc, id)!;
  const s = styleOf(n)!;
  const pw = parentSize?.w ?? 0,
    ph = parentSize?.h ?? 0;
  let w = px(s.get("width"), pw),
    h = px(s.get("height"), ph);
  // Text sized by its content: the size it was measured at with its outline.
  const ob = /^(\S+)\s+(\S+)/.exec(attrsOf(n)?.get("data-outline-box") ?? "");
  if (ob) {
    if (!Number.isFinite(w)) w = Number(ob[1]);
    if (!Number.isFinite(h)) h = Number(ob[2]);
  }
  if (!Number.isFinite(w) || !Number.isFinite(h)) {
    const inner = innerPath(doc, n, shapeAttr(n) === "boolean");
    if (!Number.isFinite(w)) w = inner?.vw ?? 0;
    if (!Number.isFinite(h)) h = inner?.vh ?? 0;
  }
  let x = px(s.get("left"), pw),
    y = px(s.get("top"), ph);
  // Pinned to the right or bottom instead.
  if (!Number.isFinite(x) && pw > 0) x = pw - px(s.get("right"), pw) - w;
  if (!Number.isFinite(y) && ph > 0) y = ph - px(s.get("bottom"), ph) - h;
  return { x: Number.isFinite(x) ? x : 0, y: Number.isFinite(y) ? y : 0, w: Math.max(0, w), h: Math.max(0, h) };
}

export type LayerShape = { path: VPath; rule: FillRule };

/**
 * The filled outline of a layer in its own box (0,0 → w,h), before its transform. Null when it
 * has no area (an empty vector, a zero-size box).
 */
export function localShape(doc: Y.Doc, id: string, w: number, h: number): LayerShape | null {
  const n = getNode(doc, id);
  if (n?.get("type") !== "element" || w <= 0 || h <= 0) {
    // A line is as tall as its stroke but may be 0 wide; anything else needs area.
    if (!n || shapeAttr(n) !== "line") return null;
  }
  const a = attrsOf(n)!;
  const s = styleOf(n)!;
  const shape = shapeAttr(n);
  const stretch = (d: string, vw: number, vh: number) => {
    const p = parsePath(d);
    return transformPath(p, scaleM2(w / (vw || 1), h / (vh || 1)));
  };
  // Text drawn as glyph outlines (kept up to date by the editor and the server).
  const outline = a.get("data-outline");
  if (outline) {
    const [, ow, oh] = /^(\S+)\s+(\S+)/.exec(a.get("data-outline-box") ?? "") ?? [];
    return { path: stretch(outline, Number(ow) || w, Number(oh) || h), rule: "nonzero" };
  }
  if (shape === "line") {
    if (!geometryReady()) return null;
    const sw = px(s.get("stroke-width")) || 2;
    const cap = (s.get("stroke-linecap") as "round" | "square" | "butt" | undefined) ?? "butt";
    const d = strokeShape({ d: `M0 ${h / 2}L${w} ${h / 2}` }, { width: sw, cap }).d;
    return d ? { path: parsePath(d), rule: "nonzero" } : null;
  }
  if (shape === "boolean" || shape === "vector" || shape === "polygon" || shape === "star") {
    const inner = innerPath(doc, n, shape === "boolean");
    if (!inner?.d) return null;
    const rule: FillRule = (s.get("fill-rule") as FillRule | undefined) ?? inner.rule ?? "nonzero";
    const fill = s.get("fill");
    const sw = px(s.get("stroke-width")) || 0;
    // A stroke-only drawing (pen lines): the stroke is what you see.
    if (fill === "none" && sw > 0 && geometryReady()) {
      const scaled = serializePath(stretch(inner.d, inner.vw, inner.vh));
      const d = strokeShape(
        { d: scaled, rule },
        {
          width: sw,
          join: (s.get("stroke-linejoin") as "round" | "miter" | "bevel" | undefined) ?? "miter",
          cap: (s.get("stroke-linecap") as "round" | "square" | "butt" | undefined) ?? "butt",
        },
      ).d;
      return d ? { path: parsePath(d), rule: "nonzero" } : null;
    }
    return { path: stretch(inner.d, inner.vw, inner.vh), rule };
  }
  if (shape === "ellipse" && !s.get("border-radius")) return { path: ellipsePath(w, h), rule: "nonzero" };
  return { path: roundedRectPath(w, h, cornerRadii(s, w, h)), rule: "nonzero" };
}

const scaleM2 = (sx: number, sy: number): Matrix => [sx, 0, 0, sy, 0, 0];

/** The matrix from a layer's own box to its parent (placed at `box`, turned by its transform). */
export function placement(doc: Y.Doc, id: string, box: LayerBox): Matrix {
  return multiply(translate(box.x, box.y), layerMatrix(styleOf(getNode(doc, id)!)!, box.w, box.h));
}

/**
 * A layer's filled outline in its parent's coordinates (placed by left/top and turned by its
 * transform). `at` overrides where it sits (a layer laid out by flex or flow: measured).
 */
export function layerShape(doc: Y.Doc, id: string, parentSize?: { w: number; h: number }, at?: LayerBox): LayerShape | null {
  const n = getNode(doc, id);
  if (n?.get("type") !== "element") return null;
  const box = at ?? boxOf(doc, id, parentSize);
  const local = localShape(doc, id, box.w, box.h);
  if (!local) return null;
  return { path: transformPath(local.path, placement(doc, id, box)), rule: local.rule };
}
