/**
 * Smart guides, Figma-style: one pass that finds everything a moving, resized or new box lines up with,
 * and what to draw for it. All in screen (viewport) coordinates; labels in the layer's own px.
 *
 *  - alignment: left / center / right and top / middle / bottom against every layer in view of the
 *    same frame (or, for frames on the canvas, other frames and what's in them); one line per value,
 *    through everything aligned on it, with an × where it meets each box;
 *  - equal spacing: the gap to a neighbor matches a gap already in the row (or column), or the box
 *    sits exactly between two neighbors; every equal gap is shown, with its size;
 *  - same size: while resizing or drawing, the width or height matches a neighbor's;
 *  - layout guides: column and row edges, and the square grid;
 *  - distances: while moving, the gap to the nearest neighbor on each axis.
 */
import type { Guide, Rect } from "../state/store";

/** Snap distance, in screen px. */
export const SNAP = 6;
/** Closer than this (screen px) counts as the same value: what's drawn as matching. */
const EPS = 0.5;

export type XEdge = "l" | "c" | "r";
export type YEdge = "t" | "m" | "b";
type Edge = XEdge | YEdge;

export type SnapScene = {
  /** Everything to align with (edges and centers): siblings, the parent and other layers in view. */
  rects: Rect[];
  /** Neighbors for equal spacing and same size: siblings, or other frames on the canvas. */
  peers: Rect[];
  /** Square grids (layout guides) to snap edges to. */
  grids: { rect: Rect; step: number }[];
  /** Ruler guides: vertical lines at these x, horizontal ones at these y. */
  lines?: { x: number[]; y: number[] };
  /** Screen px per layer px (for labels). */
  scale: number;
  /** The box the layer sits in (Alt shows the distances to it while moving). */
  parent: Rect | null;
};

export type SnapMode = {
  /** The edges that move (all of them when moving; the dragged ones when resizing or drawing). */
  x: XEdge[];
  y: YEdge[];
  /** Match the gaps between neighbors. */
  spacing?: boolean;
  /** Match neighbors' widths and heights (resizing, drawing). */
  size?: boolean;
};

export const MOVE: SnapMode = { x: ["l", "c", "r"], y: ["t", "m", "b"], spacing: true };
export const POINT: SnapMode = { x: ["l"], y: ["t"] };

/** A spacing or size marker: a line with a label, and the area it measures (spacing). */
export type Mark = Guide & { area?: Rect };

export type SnapDraw = {
  /** Alignment lines. */
  lines: Guide[];
  /** × where a line meets a box. */
  points: { x: number; y: number }[];
  /** Equal gaps. */
  gaps: Mark[];
  /** Matching widths and heights. */
  sizes: Mark[];
  /** Distances to neighbors (or, with Alt, to the parent). */
  distances: Guide[];
};

export const NO_DRAW: SnapDraw = { lines: [], points: [], gaps: [], sizes: [], distances: [] };

// ---------- axis helpers: the same code does x and y ----------

type Ax = {
  /** Start, size and the other axis's start and size. */
  p: (r: Rect) => number;
  s: (r: Rect) => number;
  q: (r: Rect) => number;
  t: (r: Rect) => number;
  edges: readonly [Edge, Edge, Edge];
};
const AX: Ax = { p: (r) => r.x, s: (r) => r.w, q: (r) => r.y, t: (r) => r.h, edges: ["l", "c", "r"] };
const AY: Ax = { p: (r) => r.y, s: (r) => r.h, q: (r) => r.x, t: (r) => r.w, edges: ["t", "m", "b"] };

const valueAt = (a: Ax, r: Rect, e: Edge) => {
  const i = a.edges.indexOf(e);
  return a.p(r) + (a.s(r) * i) / 2;
};
const end = (a: Ax, r: Rect) => a.p(r) + a.s(r);
/** Do two boxes overlap on the other axis (so they're in the same row, for x)? */
const across = (a: Ax, r: Rect, o: Rect) => a.q(o) < a.q(r) + a.t(r) - EPS && a.q(r) < a.q(o) + a.t(o) - EPS;
const near = (a: number, b: number) => Math.abs(a - b) < EPS;

/** Gaps between neighbors in a row (`a` = x) or column: each box and the next one after it. */
function gapsAmong(a: Ax, boxes: Rect[]): { from: Rect; to: Rect; size: number }[] {
  const out: { from: Rect; to: Rect; size: number }[] = [];
  for (const b of boxes) {
    let next: Rect | null = null;
    for (const c of boxes) {
      if (c === b || a.p(c) < end(a, b) - EPS || !across(a, b, c)) continue;
      if (!next || a.p(c) < a.p(next)) next = c;
    }
    if (next) out.push({ from: b, to: next, size: a.p(next) - end(a, b) });
  }
  return out;
}

type Candidate = { d: number; rank: number };

/** The best correction on one axis: alignment first, then spacing, size and the grid, on a tie. */
function bestOn(a: Ax, r: Rect, scene: SnapScene, mode: SnapMode, edges: Edge[]): number {
  let best: Candidate | null = null;
  const offer = (target: number, at: number, rank: number) => {
    const d = target - at;
    if (Math.abs(d) > SNAP) return;
    if (!best || Math.abs(d) < Math.abs(best.d) - 0.01 || (Math.abs(Math.abs(d) - Math.abs(best.d)) <= 0.01 && rank < best.rank))
      best = { d, rank };
  };
  const moving = edges.map((e) => ({ e, v: valueAt(a, r, e) }));
  if (!moving.length) return 0;

  for (const o of scene.rects) for (const { v } of moving) for (let i = 0; i < 3; i++) offer(a.p(o) + (a.s(o) * i) / 2, v, 0);
  for (const g of scene.lines?.[a === AX ? "x" : "y"] ?? []) for (const { v } of moving) offer(g, v, 0);

  const lo = moving.find((m) => m.e === a.edges[0]);
  const hi = moving.find((m) => m.e === a.edges[2]);
  if (mode.spacing) {
    const row = scene.peers.filter((o) => across(a, r, o));
    const sizes = gapsAmong(a, row)
      .map((g) => g.size)
      .filter((s) => s > EPS);
    const mid = a.p(r) + a.s(r) / 2;
    for (const o of row) {
      const before = a.p(o) + a.s(o) / 2 < mid;
      // A gap after a neighbor on the left (or before one on the right) as big as one already there.
      if (before && lo) for (const g of sizes) offer(end(a, o) + g, lo.v, 1);
      if (!before && hi) for (const g of sizes) offer(a.p(o) - g, hi.v, 1);
    }
    // Moving: exactly between two neighbors.
    if (lo && hi && moving.length === 3)
      for (const g of gapsAmong(a, row)) if (g.size > a.s(r)) offer((end(a, g.from) + a.p(g.to) - a.s(r)) / 2, lo.v, 1);
  }
  if (mode.size && moving.length === 1) {
    // Resizing one edge: as wide (tall) as a neighbor.
    for (const o of scene.peers) {
      if (lo) offer(end(a, r) - a.s(o), lo.v, 2);
      if (hi) offer(a.p(r) + a.s(o), hi.v, 2);
    }
  }
  for (const g of scene.grids) {
    const origin = a.p(g.rect);
    if (g.step < 4) continue;
    for (const { v } of moving) {
      if (v < origin - SNAP || v > end(a, g.rect) + SNAP) continue;
      offer(origin + Math.round((v - origin) / g.step) * g.step, v, 3);
    }
  }
  return (best as Candidate | null)?.d ?? 0;
}

/**
 * Snap a box: the corrections for the edges that move, and what to draw for the box once snapped.
 * `alt`: while moving, show the distances to the parent instead of to the nearest neighbors.
 */
export function snapBox(r: Rect, scene: SnapScene, mode: SnapMode, alt = false): { dx: number; dy: number; draw: SnapDraw } {
  const dx = bestOn(AX, r, scene, mode, mode.x);
  const dy = bestOn(AY, r, scene, mode, mode.y);
  // The corrected box: moving shifts it; resizing or drawing moves only the dragged edge.
  const fix = (a: Ax, d: number, edges: Edge[]): [number, number] => {
    if (!d) return [a.p(r), a.s(r)];
    if (edges.length !== 1) return [a.p(r) + d, a.s(r)];
    return edges[0] === a.edges[0] ? [a.p(r) + d, a.s(r) - d] : [a.p(r), a.s(r) + d];
  };
  const [x, w] = fix(AX, dx, mode.x);
  const [y, h] = fix(AY, dy, mode.y);
  const box = { x, y, w, h };
  return { dx, dy, draw: drawFor(box, scene, mode, alt) };
}

/** What lines up with a box (already snapped): the lines, ×s, equal gaps, sizes and distances to draw. */
export function drawFor(r: Rect, scene: SnapScene, mode: SnapMode, alt = false): SnapDraw {
  const out: SnapDraw = { lines: [], points: [], gaps: [], sizes: [], distances: [] };
  const label = (d: number) => String(Math.round(d / scene.scale));
  const seen = new Set<string>();
  const point = (x: number, y: number) => {
    const k = `${Math.round(x * 2)},${Math.round(y * 2)}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.points.push({ x, y });
    }
  };

  // Alignment: a line through every box with an edge (or center) on the moving box's value.
  const align = (a: Ax, edges: Edge[]) => {
    const drawn: number[] = [];
    for (const e of edges) {
      const v = valueAt(a, r, e);
      if (drawn.some((d) => near(d, v))) continue;
      const hits: { o: Rect; i: number }[] = [];
      for (const o of scene.rects)
        for (let i = 0; i < 3; i++)
          if (near(a.p(o) + (a.s(o) * i) / 2, v)) {
            hits.push({ o, i });
            break;
          }
      if (!hits.length) continue;
      drawn.push(v);
      const all = [{ o: r, i: a.edges.indexOf(e) }, ...hits];
      const from = Math.min(...all.map(({ o }) => a.q(o)));
      const to = Math.max(...all.map(({ o }) => a.q(o) + a.t(o)));
      out.lines.push(a === AX ? { x1: v, y1: from, x2: v, y2: to } : { x1: from, y1: v, x2: to, y2: v });
      for (const { o, i } of all) {
        // Edges: where the line meets the box's two corners; centers: the box's center.
        const ends = i === 1 ? [a.q(o) + a.t(o) / 2] : [a.q(o), a.q(o) + a.t(o)];
        for (const q of ends) (a === AX ? point : (y: number, x: number) => point(x, y))(v, q);
      }
    }
  };
  align(AX, mode.x);
  align(AY, mode.y);

  // Equal spacing: the moving box's gaps to its neighbors, when another gap in the row matches.
  const spaced = { x: false, y: false };
  const spacing = (a: Ax) => {
    const row = [r, ...scene.peers.filter((o) => across(a, r, o))];
    const gaps = gapsAmong(a, row).filter((g) => g.size > EPS);
    const mine = gaps.filter((g) => g.from === r || g.to === r);
    const shown = new Set<(typeof gaps)[number]>();
    for (const m of mine) {
      const same = gaps.filter((g) => near(g.size, m.size));
      if (same.length < 2) continue;
      for (const g of same) shown.add(g);
    }
    for (const g of shown) {
      // Across the part where the two boxes face each other.
      const qa = Math.max(a.q(g.from), a.q(g.to));
      const qb = Math.min(a.q(g.from) + a.t(g.from), a.q(g.to) + a.t(g.to));
      const q = (qa + qb) / 2;
      const p1 = end(a, g.from);
      const p2 = a.p(g.to);
      out.gaps.push(
        a === AX
          ? { x1: p1, y1: q, x2: p2, y2: q, label: label(g.size), area: { x: p1, y: qa, w: p2 - p1, h: qb - qa } }
          : { x1: q, y1: p1, x2: q, y2: p2, label: label(g.size), area: { x: qa, y: p1, w: qb - qa, h: p2 - p1 } },
      );
    }
    if (shown.size) spaced[a === AX ? "x" : "y"] = true;
  };
  if (mode.spacing) {
    spacing(AX);
    spacing(AY);
  }

  // Same size: the dragged dimension matches a neighbor's (each shown along the box's top or left side;
  // the size label is under the selection).
  if (mode.size) {
    const dim = (a: Ax, edges: Edge[]) => {
      if (edges.length !== 1) return;
      const same = scene.peers.filter((o) => near(a.s(o), a.s(r)));
      if (!same.length) return;
      for (const o of [r, ...same]) {
        const q = a.q(o) - 12;
        const p1 = a.p(o);
        const p2 = end(a, o);
        out.sizes.push(
          a === AX ? { x1: p1, y1: q, x2: p2, y2: q, label: label(a.s(o)) } : { x1: q, y1: p1, x2: q, y2: p2, label: label(a.s(o)) },
        );
      }
    };
    dim(AX, mode.x);
    dim(AY, mode.y);
  }

  // Moving: how far the nearest neighbor is on each axis (not where equal gaps already say it), or, with Alt, the parent.
  if (mode.spacing && mode.x.length === 3) {
    if (alt && scene.parent) out.distances.push(...insideDistances(r, scene.parent, scene.scale));
    else
      for (const a of [AX, AY]) {
        if (spaced[a === AX ? "x" : "y"]) continue;
        let best: { o: Rect; d: number; after: boolean } | null = null;
        for (const o of scene.peers) {
          if (!across(a, r, o)) continue;
          const after = a.p(o) >= end(a, r) - EPS;
          const d = after ? a.p(o) - end(a, r) : a.p(r) - end(a, o);
          if (d <= EPS || (!after && end(a, o) > a.p(r) + EPS)) continue;
          if (!best || d < best.d) best = { o, d, after };
        }
        if (!best) continue;
        const qa = Math.max(a.q(r), a.q(best.o));
        const qb = Math.min(a.q(r) + a.t(r), a.q(best.o) + a.t(best.o));
        const q = (qa + qb) / 2;
        const [p1, p2] = best.after ? [end(a, r), a.p(best.o)] : [end(a, best.o), a.p(r)];
        out.distances.push(
          a === AX ? { x1: p1, y1: q, x2: p2, y2: q, label: label(best.d) } : { x1: q, y1: p1, x2: q, y2: p2, label: label(best.d) },
        );
      }
  }
  return out;
}

/** The four distances from a box to the edges of the box it's in. */
function insideDistances(a: Rect, p: Rect, scale: number): Guide[] {
  const label = (d: number) => String(Math.round(d / scale));
  const cx = a.x + a.w / 2;
  const cy = a.y + a.h / 2;
  const out: Guide[] = [];
  if (a.y - p.y > EPS) out.push({ x1: cx, y1: p.y, x2: cx, y2: a.y, label: label(a.y - p.y) });
  if (p.y + p.h - (a.y + a.h) > EPS) out.push({ x1: cx, y1: a.y + a.h, x2: cx, y2: p.y + p.h, label: label(p.y + p.h - a.y - a.h) });
  if (a.x - p.x > EPS) out.push({ x1: p.x, y1: cy, x2: a.x, y2: cy, label: label(a.x - p.x) });
  if (p.x + p.w - (a.x + a.w) > EPS) out.push({ x1: a.x + a.w, y1: cy, x2: p.x + p.w, y2: cy, label: label(p.x + p.w - a.x - a.w) });
  return out;
}
