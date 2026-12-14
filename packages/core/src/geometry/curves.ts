/**
 * Path maths on the editing model (core/vector.ts): affine transforms, flattening to polylines,
 * point-in-shape tests, corner rounding and simplifying. Pure TypeScript, no engine needed.
 */
import fitCurve from "fit-curve";
import { bezierAt, inferMode, segmentsOf, type Pt, type Segment, type SubPath, type VNode, type VPath } from "../vector";

// ---------- transforms ----------

/** An affine transform [a, b, c, d, e, f]: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export type Matrix = [number, number, number, number, number, number];
export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

export const translate = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];
export const scaleM = (sx: number, sy: number): Matrix => [sx, 0, 0, sy, 0, 0];
export const rotateM = (rad: number): Matrix => [Math.cos(rad), Math.sin(rad), -Math.sin(rad), Math.cos(rad), 0, 0];

export function invert(m: Matrix): Matrix {
  const det = m[0] * m[3] - m[1] * m[2] || 1e-12;
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}

export const apply = (m: Matrix, p: Pt): Pt => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });

export function transformPath(p: VPath, m: Matrix): VPath {
  return p.map((sp) => ({
    closed: sp.closed,
    nodes: sp.nodes.map((n) => ({
      ...apply(m, n),
      mode: n.mode,
      ...(n.in ? { in: apply(m, n.in) } : {}),
      ...(n.out ? { out: apply(m, n.out) } : {}),
    })),
  }));
}

// ---------- flattening and hit tests ----------

/** Each subpath as points along it, about `step` apart on curves. Closed subpaths don't repeat the first point. */
export function flatten(p: VPath, step = 1): { pts: Pt[]; closed: boolean }[] {
  return p.map((sp) => {
    const pts: Pt[] = sp.nodes.length ? [{ x: sp.nodes[0].x, y: sp.nodes[0].y }] : [];
    const segs = segmentsOf(sp);
    segs.forEach((s, i) => {
      const straight = same(s.c1, s.p0) && same(s.c2, s.p1);
      const n = straight ? 1 : Math.max(2, Math.ceil(approxLength(s) / step));
      for (let k = 1; k <= n; k++) {
        if (sp.closed && i === segs.length - 1 && k === n) break; // back at the start
        pts.push(bezierAt(s, k / n));
      }
    });
    return { pts, closed: sp.closed };
  });
}

const same = (a: Pt, b: Pt) => Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9;
const approxLength = (s: Segment) =>
  (Math.hypot(s.c1.x - s.p0.x, s.c1.y - s.p0.y) +
    Math.hypot(s.c2.x - s.c1.x, s.c2.y - s.c1.y) +
    Math.hypot(s.p1.x - s.c2.x, s.p1.y - s.c2.y) +
    Math.hypot(s.p1.x - s.p0.x, s.p1.y - s.p0.y)) /
  2;

/** Is a point inside the filled shape (every subpath counts as closed)? */
export function pointInShape(p: VPath, q: Pt, rule: "nonzero" | "evenodd" = "nonzero"): boolean {
  let winding = 0;
  for (const { pts } of flatten(p, 2)) {
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i],
        b = pts[(i + 1) % pts.length];
      if (a.y <= q.y) {
        if (b.y > q.y && cross(a, b, q) > 0) winding++;
      } else if (b.y <= q.y && cross(a, b, q) < 0) winding--;
    }
  }
  return rule === "evenodd" ? winding % 2 !== 0 : winding !== 0;
}
const cross = (a: Pt, b: Pt, q: Pt) => (b.x - a.x) * (q.y - a.y) - (q.x - a.x) * (b.y - a.y);

/** A point inside a shape's fill (for telling which shape a region belongs to), or null. */
export function interiorPoint(p: VPath, rule: "nonzero" | "evenodd" = "nonzero"): Pt | null {
  const pts = flatten(p, 2).flatMap((f) => f.pts);
  if (!pts.length) return null;
  const minY = Math.min(...pts.map((q) => q.y)),
    maxY = Math.max(...pts.map((q) => q.y));
  // Scan lines across the shape; the middle of the widest inside run is well inside.
  let best: { q: Pt; w: number } | null = null;
  for (let k = 1; k < 16; k++) {
    const y = minY + ((maxY - minY) * k) / 16;
    const xs: number[] = [];
    for (const { pts: ring } of flatten(p, 2)) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i],
          b = ring[(i + 1) % ring.length];
        if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) xs.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
      }
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i++) {
      const mid = { x: (xs[i] + xs[i + 1]) / 2, y };
      const w = xs[i + 1] - xs[i];
      if (w > (best?.w ?? 0) && pointInShape(p, mid, rule)) best = { q: mid, w };
    }
  }
  return best?.q ?? null;
}

// ---------- arc length ----------

function lengthTable(s: Segment, n = 32): number[] {
  const out = [0];
  let prev = s.p0;
  for (let k = 1; k <= n; k++) {
    const q = bezierAt(s, k / n);
    out.push(out[k - 1] + Math.hypot(q.x - prev.x, q.y - prev.y));
    prev = q;
  }
  return out;
}

/** The parameter at arc length `len` from the segment's start. */
function paramAt(table: number[], len: number): number {
  const n = table.length - 1;
  if (len <= 0) return 0;
  if (len >= table[n]) return 1;
  let i = 1;
  while (table[i] < len) i++;
  const f = (len - table[i - 1]) / (table[i] - table[i - 1] || 1);
  return (i - 1 + f) / n;
}

/** The part of a cubic between parameters a and b. */
function subSegment(s: Segment, a: number, b: number): Segment {
  const split = (seg: Segment, t: number): [Segment, Segment] => {
    const l = (u: Pt, v: Pt) => ({ x: u.x + (v.x - u.x) * t, y: u.y + (v.y - u.y) * t });
    const ab = l(seg.p0, seg.c1),
      bc = l(seg.c1, seg.c2),
      cd = l(seg.c2, seg.p1);
    const abc = l(ab, bc),
      bcd = l(bc, cd),
      m = l(abc, bcd);
    return [
      { p0: seg.p0, c1: ab, c2: abc, p1: m },
      { p0: m, c1: bcd, c2: cd, p1: seg.p1 },
    ];
  };
  let seg = s;
  if (a > 0) seg = split(seg, a)[1];
  if (b < 1) seg = split(seg, a >= 1 ? 0 : (b - a) / (1 - a))[0];
  return seg;
}

// ---------- corner rounding ----------

const unit = (v: Pt) => {
  const l = Math.hypot(v.x, v.y);
  return l < 1e-9 ? null : { x: v.x / l, y: v.y / l };
};

/**
 * Round the corners of a path: `radius(si, ni)` gives each point's radius (0 leaves it).
 * Only corners round (points where the path turns); a radius too big for the neighboring
 * segments shrinks to fit, like Figma's.
 */
export function roundCorners(p: VPath, radius: (si: number, ni: number) => number): VPath {
  return p.map((sp, si) => roundSubpath(sp, (ni) => radius(si, ni)));
}

function roundSubpath(sp: SubPath, radius: (ni: number) => number): SubPath {
  const n = sp.nodes.length;
  if (n < 3 && !(n === 2 && sp.closed)) return structuredClone(sp);
  const segs = segmentsOf(sp);
  const tables = segs.map((s) => lengthTable(s));
  const lens = tables.map((t) => t[t.length - 1]);
  const segIn = (ni: number) => (ni > 0 ? ni - 1 : sp.closed ? segs.length - 1 : -1);
  const segOut = (ni: number) => (ni < segs.length ? ni : -1);
  // How far each corner reaches along its two segments.
  const trim = sp.nodes.map((node, ni) => {
    const r = radius(ni);
    const a = segIn(ni),
      b = segOut(ni);
    if (!(r > 0) || a < 0 || b < 0 || (!sp.closed && (ni === 0 || ni === n - 1))) return null;
    const sa = segs[a],
      sb = segs[b];
    const din = unit({ x: node.x - (same(sa.c2, node) ? sa.c1 : sa.c2).x, y: node.y - (same(sa.c2, node) ? sa.c1 : sa.c2).y });
    const dout = unit({ x: (same(sb.c1, node) ? sb.c2 : sb.c1).x - node.x, y: (same(sb.c1, node) ? sb.c2 : sb.c1).y - node.y });
    if (!din || !dout) return null;
    const turn = Math.acos(Math.max(-1, Math.min(1, din.x * dout.x + din.y * dout.y)));
    if (turn < 0.02 || turn > Math.PI - 0.01) return null; // straight on, or folding back
    const interior = Math.PI - turn;
    const t = r / Math.tan(interior / 2);
    return { t, interior, turn };
  });
  // A corner gets at most half of each neighboring segment (more if the other end doesn't round).
  const limit = (seg: number, other: { t: number } | null) => (other ? lens[seg] / 2 : lens[seg]);
  const reach = trim.map((c, ni) => {
    if (!c) return 0;
    const a = segIn(ni),
      b = segOut(ni);
    const prevNi = (ni - 1 + n) % n,
      nextNi = (ni + 1) % n;
    return Math.min(c.t, limit(a, trim[prevNi]), limit(b, trim[nextNi]));
  });
  const nodes: VNode[] = [];
  const startTrim = (seg: number) => reach[seg] || 0; // segment seg starts at node seg
  const endTrim = (seg: number) => reach[(seg + 1) % n] || 0;
  const pieces = segs.map((s, i) => {
    const a = paramAt(tables[i], startTrim(i));
    const b = paramAt(tables[i], lens[i] - endTrim(i));
    return a === 0 && b === 1 ? s : subSegment(s, a, Math.max(a, b));
  });
  for (let ni = 0; ni < n; ni++) {
    const node = sp.nodes[ni];
    const before = segIn(ni) >= 0 ? pieces[segIn(ni)] : null;
    const after = segOut(ni) >= 0 ? pieces[segOut(ni)] : null;
    const c = trim[ni];
    if (!c || !reach[ni] || !before || !after) {
      nodes.push({
        x: node.x,
        y: node.y,
        mode: node.mode,
        ...(before && !same(before.c2, before.p1) ? { in: before.c2 } : {}),
        ...(after && !same(after.c1, after.p0) ? { out: after.c1 } : {}),
      });
      continue;
    }
    // The arc between where the two segments now end: handles along their tangents.
    const r = reach[ni] * Math.tan(c.interior / 2);
    const h = (4 / 3) * Math.tan(c.turn / 4) * r;
    const tin =
      unit({ x: before.p1.x - before.c2.x, y: before.p1.y - before.c2.y }) ??
      unit({ x: before.p1.x - before.p0.x, y: before.p1.y - before.p0.y })!;
    const tout =
      unit({ x: after.c1.x - after.p0.x, y: after.c1.y - after.p0.y }) ?? unit({ x: after.p1.x - after.p0.x, y: after.p1.y - after.p0.y })!;
    nodes.push({
      x: before.p1.x,
      y: before.p1.y,
      mode: "smooth",
      ...(!same(before.c2, before.p1) ? { in: before.c2 } : {}),
      out: { x: before.p1.x + tin.x * h, y: before.p1.y + tin.y * h },
    });
    nodes.push({
      x: after.p0.x,
      y: after.p0.y,
      mode: "smooth",
      in: { x: after.p0.x - tout.x * h, y: after.p0.y - tout.y * h },
      ...(!same(after.c1, after.p0) ? { out: after.c1 } : {}),
    });
  }
  return { closed: sp.closed, nodes: nodes.map((x) => ({ ...x, mode: inferMode(x) })) };
}

// ---------- simplifying ----------

/**
 * Fewer points for the same look: each run between real corners is refitted with as few
 * curves as stay within the tolerance. `amount` 0–100 (0 changes nothing); the tolerance
 * grows with it, relative to the path's size.
 */
export function simplifyPath(p: VPath, amount: number, size: number): VPath {
  const a = Math.max(0, Math.min(100, amount));
  if (!a) return structuredClone(p);
  // 1% → a hair (0.05% of the size); 100% → 4% of the size.
  const tol = Math.max(0.05, size * (0.0005 + (a / 100) ** 2 * 0.04));
  return p.map((sp) => simplifySubpath(sp, tol));
}

function turnAt(sp: SubPath, ni: number): number {
  const n = sp.nodes.length;
  const node = sp.nodes[ni];
  const prev = sp.nodes[(ni - 1 + n) % n],
    next = sp.nodes[(ni + 1) % n];
  const din = unit({ x: node.x - (node.in ?? prev.out ?? prev).x, y: node.y - (node.in ?? prev.out ?? prev).y });
  const dout = unit({ x: (node.out ?? next.in ?? next).x - node.x, y: (node.out ?? next.in ?? next).y - node.y });
  if (!din || !dout) return 0;
  return Math.acos(Math.max(-1, Math.min(1, din.x * dout.x + din.y * dout.y)));
}

function simplifySubpath(sp: SubPath, tol: number): SubPath {
  const n = sp.nodes.length;
  if (n < 3) return structuredClone(sp);
  // Break at real corners, and at the ends of open paths. A corner turns sharply right at the
  // point and still turns when seen from a few tolerances away (jitter from a shaky hand or a
  // trace turns at every point, but not at that scale); of neighbors, the sharpest wins.
  const reach = tol * 3;
  const far = (ni: number, dir: 1 | -1): Pt | null => {
    let dist = 0;
    let k = ni;
    for (let step = 0; step < n; step++) {
      const nk = k + dir;
      if (!sp.closed && (nk < 0 || nk >= n)) return step ? sp.nodes[k] : null;
      const a = sp.nodes[(k + n) % n],
        b = sp.nodes[(nk + n) % n];
      dist += Math.hypot(b.x - a.x, b.y - a.y);
      k = nk;
      if (dist >= reach) return b;
    }
    return sp.nodes[(k + n) % n];
  };
  const wide = (ni: number) => {
    const p0 = far(ni, -1),
      p1 = far(ni, 1);
    const node = sp.nodes[ni];
    const din = p0 && unit({ x: node.x - p0.x, y: node.y - p0.y });
    const dout = p1 && unit({ x: p1.x - node.x, y: p1.y - node.y });
    if (!din || !dout) return 0;
    return Math.acos(Math.max(-1, Math.min(1, din.x * dout.x + din.y * dout.y)));
  };
  const score = sp.nodes.map((_, ni) => (turnAt(sp, ni) > 0.45 ? wide(ni) : 0));
  const breaks: number[] = [];
  for (let ni = 0; ni < n; ni++) {
    if (!sp.closed && (ni === 0 || ni === n - 1)) breaks.push(ni);
    else if (score[ni] > 0.6) {
      const prev = sp.closed || ni > 0 ? score[(ni - 1 + n) % n] : 0;
      const next = sp.closed || ni < n - 1 ? score[(ni + 1) % n] : 0;
      if (score[ni] >= prev && score[ni] > next) breaks.push(ni);
    }
  }
  if (sp.closed && !breaks.length) breaks.push(0);
  const segs = segmentsOf(sp);
  const runs: { from: number; to: number }[] = [];
  for (let i = 0; i < breaks.length; i++) {
    const from = breaks[i];
    const to = i + 1 < breaks.length ? breaks[i + 1] : sp.closed ? breaks[0] + n : from;
    if (to > from) runs.push({ from, to });
  }
  const out: VNode[] = [];
  for (const run of runs) {
    const pts: Pt[] = [{ x: sp.nodes[run.from % n].x, y: sp.nodes[run.from % n].y }];
    for (let k = run.from; k < run.to; k++) {
      const s = segs[k % segs.length];
      const steps = same(s.c1, s.p0) && same(s.c2, s.p1) ? 1 : Math.max(4, Math.ceil(approxLength(s) / Math.max(0.5, tol / 2)));
      for (let j = 1; j <= steps; j++) pts.push(bezierAt(s, j / steps));
    }
    // A straight run stays a line.
    const curves =
      run.to - run.from === 1 &&
      same(segs[run.from % segs.length].c1, segs[run.from % segs.length].p0) &&
      same(segs[run.from % segs.length].c2, segs[run.from % segs.length].p1)
        ? [[pts[0], pts[0], pts[pts.length - 1], pts[pts.length - 1]].map((q) => [q.x, q.y])]
        : fitCurve(
            dedupe(pts).map((q) => [q.x, q.y]),
            tol * tol,
          );
    const startNode = sp.nodes[run.from % n];
    if (!out.length) out.push({ x: startNode.x, y: startNode.y, mode: "corner" });
    for (const c of curves) {
      const last = out[out.length - 1];
      const [, c1, c2, p1] = c;
      if (!(Math.abs(c1[0] - last.x) < 1e-6 && Math.abs(c1[1] - last.y) < 1e-6)) last.out = { x: c1[0], y: c1[1] };
      const node: VNode = { x: p1[0], y: p1[1], mode: "corner" };
      if (!(Math.abs(c2[0] - p1[0]) < 1e-6 && Math.abs(c2[1] - p1[1]) < 1e-6)) node.in = { x: c2[0], y: c2[1] };
      out.push(node);
    }
  }
  if (sp.closed && out.length > 1) {
    // The last point is the first again: fold it in.
    const last = out.pop()!;
    if (last.in) out[0].in = last.in;
  }
  return { closed: sp.closed, nodes: out.map((x) => ({ ...x, mode: inferMode(x) })) };
}

function dedupe(pts: Pt[]): Pt[] {
  return pts.filter((q, i) => i === 0 || Math.hypot(q.x - pts[i - 1].x, q.y - pts[i - 1].y) > 1e-6);
}
