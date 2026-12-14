/**
 * The geometry engine: boolean operations, strokes as shapes and offsets on SVG path data, done
 * by Skia's path library (pathkit-wasm, the same code Chrome draws with). It's WebAssembly, so
 * it loads once, asynchronously: the server at startup, the editor when it opens. Everything
 * after that is synchronous. Code that runs before it's ready checks `geometryReady()`.
 *
 * Shared regions of overlapping shapes (divide, the shape builder) come from path-bool instead
 * (faces.ts): Skia has no notion of faces.
 */
import type { PathKitModule, SkPath } from "./pathkit";
export type { PathKitModule } from "./pathkit";

let kit: PathKitModule | null = null;
let loading: Promise<PathKitModule> | null = null;

/**
 * Load the engine (once; later calls return the same promise). `load` is how this environment
 * gets PathKit: Node reads the .wasm from disk, the browser fetches its URL.
 */
export function initGeometry(load: () => Promise<PathKitModule>): Promise<PathKitModule> {
  loading ??= load().then((k) => {
    kit = k;
    for (const fn of waiting.splice(0)) fn();
    return k;
  });
  return loading;
}

export const geometryReady = () => kit !== null;

const waiting: (() => void)[] = [];
/** Run `fn` once the engine is ready (now, if it is). */
export function whenGeometryReady(fn: () => void) {
  if (kit) fn();
  else waiting.push(fn);
}

function pk(): PathKitModule {
  if (!kit) throw new Error("The geometry engine isn't loaded yet.");
  return kit;
}

export type FillRule = "nonzero" | "evenodd";
export type BoolOp = "union" | "subtract" | "intersect" | "exclude";

/** A path with its fill rule (how overlapping parts of it fill). */
export type Shape = { d: string; rule?: FillRule };

function make(s: Shape): SkPath {
  const k = pk();
  const p = k.FromSVGString(s.d || "M0 0");
  p.setFillType(s.rule === "evenodd" ? k.FillType.EVENODD : k.FillType.WINDING);
  return p;
}

function finish(p: SkPath): Shape {
  const d = p.toSVGString();
  const rule: FillRule = /even/i.test(p.getFillTypeString()) ? "evenodd" : "nonzero";
  p.delete();
  return { d: d === "M0 0" ? "" : d, rule };
}

const OPS: Record<BoolOp, (k: PathKitModule) => number> = {
  union: (k) => k.PathOp.UNION,
  subtract: (k) => k.PathOp.DIFFERENCE,
  intersect: (k) => k.PathOp.INTERSECT,
  exclude: (k) => k.PathOp.XOR,
};

/**
 * Combine shapes in order, like a boolean group: the first is the base, and each next one is
 * added to it (union), cut from it (subtract), kept where both are (intersect), or flipped
 * where they overlap (exclude).
 */
export function combine(shapes: Shape[], op: BoolOp): Shape {
  const live = shapes.filter((s) => s.d.trim());
  if (!live.length) return { d: "", rule: "nonzero" };
  const k = pk();
  const acc = make(live[0]);
  // A lone shape still goes through the engine: it comes out without self-overlaps.
  if (live.length === 1) acc.simplify();
  for (const s of live.slice(1)) {
    const next = make(s);
    acc.op(next, OPS[op](k));
    next.delete();
  }
  return finish(acc);
}

export type StrokeOptions = {
  width: number;
  join?: "miter" | "round" | "bevel";
  cap?: "butt" | "round" | "square";
  miterLimit?: number;
  /** stroke-dasharray lengths (on, off, on, off…); only the first pair is used by the engine. */
  dash?: number[];
  dashOffset?: number;
};

const JOIN = (k: PathKitModule, j?: string) =>
  j === "round" ? k.StrokeJoin.ROUND : j === "bevel" ? k.StrokeJoin.BEVEL : k.StrokeJoin.MITER;
const CAP = (k: PathKitModule, c?: string) => (c === "round" ? k.StrokeCap.ROUND : c === "square" ? k.StrokeCap.SQUARE : k.StrokeCap.BUTT);

/** The area a stroke paints, as a filled shape (outline stroke). */
export function strokeShape(s: Shape, o: StrokeOptions): Shape {
  const k = pk();
  const p = make(s);
  if (o.dash && o.dash.length >= 2 && o.dash.some((x) => x > 0)) {
    const [on, off] = o.dash;
    // A zero-length dash with round caps is a dot: keep a sliver so the cap draws.
    p.dash(Math.max(on, 0.001), Math.max(off, 0.001), o.dashOffset ?? 0);
  }
  p.stroke({ width: Math.max(0.01, o.width), join: JOIN(k, o.join), cap: CAP(k, o.cap), miter_limit: o.miterLimit ?? 4 });
  // The stroker's output overlaps itself (joins, dashes crossing): resolve to a clean outline.
  p.simplify();
  return finish(p);
}

/**
 * Grow (distance > 0) or shrink (< 0) a closed shape's outline by `distance`, with mitered,
 * rounded or beveled corners: the shape united with (or cut by) a stroke twice as wide.
 */
export function offsetShape(s: Shape, distance: number, join: "miter" | "round" | "bevel" = "miter", miterLimit = 8): Shape {
  if (!distance) return combine([s], "union");
  const k = pk();
  const base = make(s);
  base.simplify();
  const ring = base.copy();
  ring.stroke({ width: Math.abs(distance) * 2, join: JOIN(k, join), cap: k.StrokeCap.BUTT, miter_limit: miterLimit });
  base.op(ring, distance > 0 ? k.PathOp.UNION : k.PathOp.DIFFERENCE);
  ring.delete();
  return finish(base);
}

/** Bounds of a shape's outline, or null for an empty one. */
export function shapeBounds(s: Shape): { x: number; y: number; w: number; h: number } | null {
  if (!s.d.trim()) return null;
  const p = make(s);
  const b = p.getBounds();
  p.delete();
  if (!Number.isFinite(b.fLeft) || b.fRight < b.fLeft) return null;
  return { x: b.fLeft, y: b.fTop, w: b.fRight - b.fLeft, h: b.fBottom - b.fTop };
}
