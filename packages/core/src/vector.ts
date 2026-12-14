/**
 * Vector layers: paths you draw with the pen and edit point by point, plus polygons and stars.
 *
 * Like lines (shapes.ts), a vector is a box with an SVG inside, so it moves, resizes and pins
 * like any layer, and its paint is CSS on the box (fill, stroke, stroke-width…, inherited by
 * the path):
 *
 *   <div data-shape="vector" style="position: absolute; left: 40px; top: 40px; width: 120px;
 *        height: 80px; fill: #d9d9d9; stroke: #1e1e1e; stroke-width: 2px">
 *     <svg viewBox="0 0 120 80" preserveAspectRatio="none" …>
 *       <path d="M0 80 C 30 0 90 0 120 80 Z" vector-effect="non-scaling-stroke"/>
 *     </svg>
 *   </div>
 *
 * The path is in the viewBox's units; resizing the box stretches it (the stroke keeps its
 * width). Editing points renormalizes: the box hugs the path again and the viewBox is the box.
 * Polygons and stars (data-shape="polygon" / "star") are generated from a few numbers
 * (data-sides, data-points, data-ratio) until you edit their points.
 *
 * The editing model: subpaths of nodes, each an anchor with optional in/out handles (absolute
 * coordinates), parsed from and written back to SVG path data.
 */
import type * as Y from "yjs";
import { attrsOf, childrenOf, getNode, styleOf } from "./doc";
import { deleteSubtree, insertHTML, requireElement } from "./ops";

export type Pt = { x: number; y: number };
/** corner: handles move independently; smooth: opposite directions, own lengths; mirror: opposite and equal. */
export type NodeMode = "corner" | "smooth" | "mirror";
export type VNode = { x: number; y: number; in?: Pt; out?: Pt; mode: NodeMode };
export type SubPath = { nodes: VNode[]; closed: boolean };
export type VPath = SubPath[];

const r2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) => String(r2(n) === 0 ? 0 : r2(n));

// ---------- parsing ----------

const NUM = /-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;

function tokenize(d: string): (string | number)[] {
  const out: (string | number)[] = [];
  const re = /([MmLlHhVvCcSsQqTtAaZz])|(-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)/g;
  for (const m of d.matchAll(re)) out.push(m[1] ?? Number(m[2]));
  void NUM;
  return out;
}

/** Arc to cubic béziers (SVG implementation notes, F.6). */
function arcToCubics(p0: Pt, rx: number, ry: number, phiDeg: number, large: boolean, sweep: boolean, p: Pt): [Pt, Pt, Pt][] {
  if (!rx || !ry) return [[p0, p, p]];
  const phi = (phiDeg * Math.PI) / 180;
  const cos = Math.cos(phi),
    sin = Math.sin(phi);
  const dx = (p0.x - p.x) / 2,
    dy = (p0.y - p.y) / 2;
  const x1 = cos * dx + sin * dy,
    y1 = -sin * dx + cos * dy;
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const sign = large === sweep ? -1 : 1;
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const co = sign * Math.sqrt(Math.max(0, num / (rx * rx * y1 * y1 + ry * ry * x1 * x1)));
  const cx1 = (co * rx * y1) / ry,
    cy1 = (-co * ry * x1) / rx;
  const cx = cos * cx1 - sin * cy1 + (p0.x + p.x) / 2,
    cy = sin * cx1 + cos * cy1 + (p0.y + p.y) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const t1 = ang(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let dt = ang((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const segs = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2)));
  const step = dt / segs;
  const k = (4 / 3) * Math.tan(step / 4);
  const out: [Pt, Pt, Pt][] = [];
  const at = (t: number) => ({
    x: cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin,
    y: cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos,
  });
  const dAt = (t: number) => ({ x: -rx * Math.sin(t) * cos - ry * Math.cos(t) * sin, y: -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos });
  for (let i = 0; i < segs; i++) {
    const a = t1 + i * step,
      b = a + step;
    const pa = at(a),
      pb = at(b),
      da = dAt(a),
      db = dAt(b);
    out.push([{ x: pa.x + k * da.x, y: pa.y + k * da.y }, { x: pb.x - k * db.x, y: pb.y - k * db.y }, i === segs - 1 ? p : pb]);
  }
  return out;
}

/** How a node's handles relate (for dragging them later). */
export function inferMode(n: VNode): NodeMode {
  if (!n.in || !n.out) return n.in || n.out ? "corner" : "corner";
  const a = { x: n.in.x - n.x, y: n.in.y - n.y },
    b = { x: n.out.x - n.x, y: n.out.y - n.y };
  const la = Math.hypot(a.x, a.y),
    lb = Math.hypot(b.x, b.y);
  if (la < 1e-6 || lb < 1e-6) return "corner";
  const cross = (a.x * b.y - a.y * b.x) / (la * lb);
  const dot = (a.x * b.x + a.y * b.y) / (la * lb);
  if (Math.abs(cross) > 0.02 || dot > -0.98) return "corner";
  return Math.abs(la - lb) < 0.5 ? "mirror" : "smooth";
}

/** SVG path data → subpaths of nodes. Every command is supported (quadratics and arcs become cubics). */
export function parsePath(d: string): VPath {
  const t = tokenize(d);
  const paths: VPath = [];
  let cur: SubPath | null = null;
  let i = 0,
    cmd = "",
    pos: Pt = { x: 0, y: 0 },
    start: Pt = { x: 0, y: 0 };
  let lastCtrl = null as Pt | null,
    lastQ = null as Pt | null,
    lastCmd = "";
  const num = () => (typeof t[i] === "number" ? (t[i++] as number) : NaN);
  const last = () => cur!.nodes[cur!.nodes.length - 1];
  const lineTo = (p: Pt) => {
    cur!.nodes.push({ x: p.x, y: p.y, mode: "corner" });
    pos = p;
  };
  const curveTo = (c1: Pt, c2: Pt, p: Pt) => {
    last().out = c1;
    cur!.nodes.push({ x: p.x, y: p.y, in: c2, mode: "corner" });
    pos = p;
    lastCtrl = c2;
  };
  while (i < t.length) {
    if (typeof t[i] === "string") cmd = t[i++] as string;
    else if (!cmd) {
      i++;
      continue;
    }
    const rel = cmd === cmd.toLowerCase() && cmd !== "z";
    const R = (p: Pt) => (rel ? { x: pos.x + p.x, y: pos.y + p.y } : p);
    const C = cmd.toUpperCase();
    let ctrlSet = false,
      qSet = false;
    if (C === "Z") {
      if (cur) {
        cur.closed = true;
        // A closing segment back onto the start point folds into the start node.
        const f = cur.nodes[0],
          l = cur.nodes[cur.nodes.length - 1];
        if (cur.nodes.length > 1 && Math.abs(f.x - l.x) < 1e-6 && Math.abs(f.y - l.y) < 1e-6) {
          f.in = l.in;
          cur.nodes.pop();
        }
      }
      pos = start;
      cur = null;
      lastCmd = C;
      continue;
    }
    if (C === "M") {
      const p = R({ x: num(), y: num() });
      if (!Number.isFinite(p.x)) break;
      cur = { nodes: [{ x: p.x, y: p.y, mode: "corner" }], closed: false };
      paths.push(cur);
      pos = start = p;
      cmd = rel ? "l" : "L"; // following pairs are line-tos
      lastCmd = "M";
      continue;
    }
    if (!cur) {
      cur = { nodes: [{ x: pos.x, y: pos.y, mode: "corner" }], closed: false };
      paths.push(cur);
      start = pos;
    }
    if (C === "L") {
      const p = R({ x: num(), y: num() });
      if (!Number.isFinite(p.x)) break;
      lineTo(p);
    } else if (C === "H") {
      const x = num();
      if (!Number.isFinite(x)) break;
      lineTo({ x: rel ? pos.x + x : x, y: pos.y });
    } else if (C === "V") {
      const y = num();
      if (!Number.isFinite(y)) break;
      lineTo({ x: pos.x, y: rel ? pos.y + y : y });
    } else if (C === "C") {
      const c1 = R({ x: num(), y: num() }),
        c2 = R({ x: num(), y: num() }),
        p = R({ x: num(), y: num() });
      if (!Number.isFinite(p.y)) break;
      curveTo(c1, c2, p);
      ctrlSet = true;
    } else if (C === "S") {
      const c1 = lastCtrl && (lastCmd === "C" || lastCmd === "S") ? { x: 2 * pos.x - lastCtrl.x, y: 2 * pos.y - lastCtrl.y } : pos;
      const c2 = R({ x: num(), y: num() }),
        p = R({ x: num(), y: num() });
      if (!Number.isFinite(p.y)) break;
      curveTo(c1, c2, p);
      ctrlSet = true;
    } else if (C === "Q" || C === "T") {
      const q =
        C === "Q"
          ? R({ x: num(), y: num() })
          : lastQ && (lastCmd === "Q" || lastCmd === "T")
            ? { x: 2 * pos.x - lastQ.x, y: 2 * pos.y - lastQ.y }
            : pos;
      const p = R({ x: num(), y: num() });
      if (!Number.isFinite(p.y)) break;
      const p0 = pos;
      curveTo(
        { x: p0.x + (2 / 3) * (q.x - p0.x), y: p0.y + (2 / 3) * (q.y - p0.y) },
        { x: p.x + (2 / 3) * (q.x - p.x), y: p.y + (2 / 3) * (q.y - p.y) },
        p,
      );
      lastQ = q;
      qSet = true;
    } else if (C === "A") {
      const rx = num(),
        ry = num(),
        rot = num(),
        large = num(),
        sweep = num();
      const p = R({ x: num(), y: num() });
      if (!Number.isFinite(p.y)) break;
      for (const [c1, c2, e] of arcToCubics(pos, rx, ry, rot, !!large, !!sweep, p)) curveTo(c1, c2, e);
    } else {
      i++;
    }
    if (!ctrlSet) lastCtrl = null;
    if (!qSet) lastQ = null;
    lastCmd = C;
  }
  for (const sp of paths) {
    for (const n of sp.nodes) {
      // Handles on their anchor are no handles (C commands that only curve at one end write them).
      if (n.in && Math.abs(n.in.x - n.x) < 1e-6 && Math.abs(n.in.y - n.y) < 1e-6) delete n.in;
      if (n.out && Math.abs(n.out.x - n.x) < 1e-6 && Math.abs(n.out.y - n.y) < 1e-6) delete n.out;
      n.mode = inferMode(n);
    }
  }
  return paths.filter((sp) => sp.nodes.length > 0);
}

// ---------- writing ----------

const same = (a: Pt | undefined, b: Pt) => !a || (Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6);

function segmentD(a: VNode, b: VNode): string {
  if (same(a.out, a) && same(b.in, b)) return `L${fmt(b.x)} ${fmt(b.y)}`;
  const c1 = a.out ?? a,
    c2 = b.in ?? b;
  return `C${fmt(c1.x)} ${fmt(c1.y)} ${fmt(c2.x)} ${fmt(c2.y)} ${fmt(b.x)} ${fmt(b.y)}`;
}

export function serializePath(p: VPath): string {
  return p
    .map((sp) => {
      if (!sp.nodes.length) return "";
      const n = sp.nodes;
      let d = `M${fmt(n[0].x)} ${fmt(n[0].y)}`;
      for (let i = 1; i < n.length; i++) d += segmentD(n[i - 1], n[i]);
      if (sp.closed && n.length > 1) {
        const a = n[n.length - 1],
          b = n[0];
        if (!(same(a.out, a) && same(b.in, b))) d += segmentD(a, b);
        d += "Z";
      }
      return d;
    })
    .join("");
}

// ---------- geometry ----------

export type Segment = { p0: Pt; c1: Pt; c2: Pt; p1: Pt };

/** The segments of a subpath, in order (the closing one last). */
export function segmentsOf(sp: SubPath): Segment[] {
  const n = sp.nodes;
  const out: Segment[] = [];
  const count = sp.closed ? n.length : n.length - 1;
  for (let i = 0; i < count; i++) {
    const a = n[i],
      b = n[(i + 1) % n.length];
    out.push({ p0: a, c1: a.out ?? a, c2: b.in ?? b, p1: b });
  }
  return out;
}

export function bezierAt(s: Segment, t: number): Pt {
  const u = 1 - t;
  return {
    x: u * u * u * s.p0.x + 3 * u * u * t * s.c1.x + 3 * u * t * t * s.c2.x + t * t * t * s.p1.x,
    y: u * u * u * s.p0.y + 3 * u * u * t * s.c1.y + 3 * u * t * t * s.c2.y + t * t * t * s.p1.y,
  };
}

/** Parameters where a cubic turns around on one axis (for exact bounds). */
function extrema(a: number, b: number, c: number, d: number): number[] {
  // Derivative: 3[(b-a)(1-t)² + 2(c-b)(1-t)t + (d-c)t²]
  const A = -a + 3 * b - 3 * c + d,
    B = 2 * (a - 2 * b + c),
    C = b - a;
  const out: number[] = [];
  if (Math.abs(A) < 1e-9) {
    if (Math.abs(B) > 1e-9) out.push(-C / B);
  } else {
    const disc = B * B - 4 * A * C;
    if (disc >= 0) {
      const s = Math.sqrt(disc);
      out.push((-B + s) / (2 * A), (-B - s) / (2 * A));
    }
  }
  return out.filter((t) => t > 0 && t < 1);
}

export type Bounds = { minX: number; minY: number; maxX: number; maxY: number };

/** The exact bounds of the drawn path (curve extremes, not control points). */
export function pathBounds(p: VPath): Bounds | null {
  let b: Bounds | null = null;
  const add = (q: Pt) => {
    if (!b) b = { minX: q.x, minY: q.y, maxX: q.x, maxY: q.y };
    else {
      b.minX = Math.min(b.minX, q.x);
      b.minY = Math.min(b.minY, q.y);
      b.maxX = Math.max(b.maxX, q.x);
      b.maxY = Math.max(b.maxY, q.y);
    }
  };
  for (const sp of p) {
    for (const n of sp.nodes) add(n);
    for (const s of segmentsOf(sp)) {
      for (const t of [...extrema(s.p0.x, s.c1.x, s.c2.x, s.p1.x), ...extrema(s.p0.y, s.c1.y, s.c2.y, s.p1.y)]) add(bezierAt(s, t));
    }
  }
  return b;
}

/** Move and scale every point (handles too). */
export function mapPath(p: VPath, f: (q: Pt) => Pt): VPath {
  return p.map((sp) => ({
    closed: sp.closed,
    nodes: sp.nodes.map((n) => ({ ...f(n), mode: n.mode, ...(n.in ? { in: f(n.in) } : {}), ...(n.out ? { out: f(n.out) } : {}) })),
  }));
}

/** The point on the path nearest to q: which segment (subpath si, starting node ni), where on it (t), how far. */
export function nearestOnPath(p: VPath, q: Pt): { si: number; ni: number; t: number; d: number; at: Pt } | null {
  let best: { si: number; ni: number; t: number; d: number; at: Pt } | null = null;
  p.forEach((sp, si) => {
    segmentsOf(sp).forEach((s, ni) => {
      // Coarse samples, then refine around the best one.
      let bt = 0,
        bd = Infinity;
      const N = 48;
      for (let k = 0; k <= N; k++) {
        const pt = bezierAt(s, k / N);
        const d = Math.hypot(pt.x - q.x, pt.y - q.y);
        if (d < bd) {
          bd = d;
          bt = k / N;
        }
      }
      let lo = Math.max(0, bt - 1 / N),
        hi = Math.min(1, bt + 1 / N);
      for (let k = 0; k < 24; k++) {
        const m1 = lo + (hi - lo) / 3,
          m2 = hi - (hi - lo) / 3;
        const d1 = Math.hypot(bezierAt(s, m1).x - q.x, bezierAt(s, m1).y - q.y);
        const d2 = Math.hypot(bezierAt(s, m2).x - q.x, bezierAt(s, m2).y - q.y);
        if (d1 < d2) hi = m2;
        else lo = m1;
      }
      const t = (lo + hi) / 2;
      const at = bezierAt(s, t);
      const d = Math.hypot(at.x - q.x, at.y - q.y);
      if (!best || d < best.d) best = { si, ni, t, d, at };
    });
  });
  return best;
}

/** Split segment ni of subpath si at t with a new node, keeping the curve exactly as it was (de Casteljau). */
export function splitSegment(p: VPath, si: number, ni: number, t: number): { path: VPath; index: number } {
  const path = structuredClone(p);
  const sp = path[si];
  const a = sp.nodes[ni],
    bIndex = (ni + 1) % sp.nodes.length,
    b = sp.nodes[bIndex];
  const s: Segment = { p0: a, c1: a.out ?? a, c2: b.in ?? b, p1: b };
  const lerp = (u: Pt, v: Pt) => ({ x: u.x + (v.x - u.x) * t, y: u.y + (v.y - u.y) * t });
  const ab = lerp(s.p0, s.c1),
    bc = lerp(s.c1, s.c2),
    cd = lerp(s.c2, s.p1);
  const abc = lerp(ab, bc),
    bcd = lerp(bc, cd),
    mid = lerp(abc, bcd);
  const curved = !same(a.out, a) || !same(b.in, b);
  const node: VNode = curved ? { x: mid.x, y: mid.y, in: abc, out: bcd, mode: "smooth" } : { x: mid.x, y: mid.y, mode: "corner" };
  if (curved) {
    a.out = ab;
    b.in = cd;
  }
  sp.nodes.splice(ni + 1, 0, node);
  return { path, index: ni + 1 };
}

/** Remove nodes; a subpath left with one node goes, and closed paths stay closed when they still can. */
export function removeNodes(p: VPath, which: { si: number; ni: number }[]): VPath {
  const drop = new Set(which.map((w) => `${w.si}:${w.ni}`));
  return p
    .map((sp, si) => ({ closed: sp.closed, nodes: sp.nodes.filter((_, ni) => !drop.has(`${si}:${ni}`)) }))
    .map((sp) => ({ ...sp, closed: sp.closed && sp.nodes.length > 2 }))
    .filter((sp) => sp.nodes.length > 1);
}

/** Give a corner node smooth handles (along its neighbors), or take a node's handles away. */
export function toggleSmooth(p: VPath, si: number, ni: number): VPath {
  const path = structuredClone(p);
  const sp = path[si];
  const n = sp.nodes[ni];
  if (n.in || n.out) {
    delete n.in;
    delete n.out;
    n.mode = "corner";
    return path;
  }
  const count = sp.nodes.length;
  const prev = sp.nodes[ni - 1] ?? (sp.closed ? sp.nodes[count - 1] : undefined);
  const next = sp.nodes[ni + 1] ?? (sp.closed ? sp.nodes[0] : undefined);
  const dir =
    prev && next
      ? { x: next.x - prev.x, y: next.y - prev.y }
      : prev
        ? { x: n.x - prev.x, y: n.y - prev.y }
        : next
          ? { x: next.x - n.x, y: next.y - n.y }
          : { x: 1, y: 0 };
  const len = Math.hypot(dir.x, dir.y) || 1;
  const ux = dir.x / len,
    uy = dir.y / len;
  const lin = prev ? Math.hypot(n.x - prev.x, n.y - prev.y) / 3 : 20;
  const lout = next ? Math.hypot(next.x - n.x, next.y - n.y) / 3 : 20;
  const l = Math.min(lin, lout) || 20;
  n.in = { x: n.x - ux * l, y: n.y - uy * l };
  n.out = { x: n.x + ux * l, y: n.y + uy * l };
  n.mode = "mirror";
  return path;
}

// ---------- generated shapes ----------

/** A regular polygon filling a w×h box (point up). */
export function polygonPath(w: number, h: number, sides: number): VPath {
  const n = Math.max(3, Math.min(60, Math.round(sides)));
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    pts.push({ x: Math.cos(a), y: Math.sin(a) });
  }
  return [{ closed: true, nodes: fitToBox(pts, w, h).map((q) => ({ ...q, mode: "corner" as const })) }];
}

/** A star filling a w×h box: `points` tips, inner radius `ratio` of the outer one. */
export function starPath(w: number, h: number, points: number, ratio: number): VPath {
  const n = Math.max(3, Math.min(60, Math.round(points)));
  const r = Math.max(0.05, Math.min(1, ratio));
  const pts: Pt[] = [];
  for (let i = 0; i < n * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / n;
    const k = i % 2 ? r : 1;
    pts.push({ x: Math.cos(a) * k, y: Math.sin(a) * k });
  }
  return [{ closed: true, nodes: fitToBox(pts, w, h).map((q) => ({ ...q, mode: "corner" as const })) }];
}

/** Scale points so their bounds fill the box exactly. */
function fitToBox(pts: Pt[], w: number, h: number): Pt[] {
  const minX = Math.min(...pts.map((q) => q.x)),
    maxX = Math.max(...pts.map((q) => q.x));
  const minY = Math.min(...pts.map((q) => q.y)),
    maxY = Math.max(...pts.map((q) => q.y));
  return pts.map((q) => ({ x: ((q.x - minX) / (maxX - minX || 1)) * w, y: ((q.y - minY) / (maxY - minY || 1)) * h }));
}

const K = 0.5522847498;

/** A rectangle (with rounded corners) or an ellipse as a path, for "edit points" on boxes. */
export function rectPath(w: number, h: number, radius = 0): VPath {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  if (!r)
    return [
      {
        closed: true,
        nodes: [
          { x: 0, y: 0 },
          { x: w, y: 0 },
          { x: w, y: h },
          { x: 0, y: h },
        ].map((q) => ({ ...q, mode: "corner" as const })),
      },
    ];
  const k = r * (1 - K);
  const c = (x: number, y: number, inn?: Pt, out?: Pt): VNode => ({
    x,
    y,
    ...(inn ? { in: inn } : {}),
    ...(out ? { out } : {}),
    mode: "corner",
  });
  return [
    {
      closed: true,
      nodes: [
        c(r, 0, { x: k, y: 0 }),
        c(w - r, 0, undefined, { x: w - k, y: 0 }),
        c(w, r, { x: w, y: k }),
        c(w, h - r, undefined, { x: w, y: h - k }),
        c(w - r, h, { x: w - k, y: h }),
        c(r, h, undefined, { x: k, y: h }),
        c(0, h - r, { x: 0, y: h - k }),
        c(0, r, undefined, { x: 0, y: k }),
      ],
    },
  ];
}

export function ellipsePath(w: number, h: number): VPath {
  const rx = w / 2,
    ry = h / 2,
    kx = rx * K,
    ky = ry * K;
  const n = (x: number, y: number, inn: Pt, out: Pt): VNode => ({ x, y, in: inn, out, mode: "mirror" });
  return [
    {
      closed: true,
      nodes: [
        n(rx, 0, { x: rx - kx, y: 0 }, { x: rx + kx, y: 0 }),
        n(w, ry, { x: w, y: ry - ky }, { x: w, y: ry + ky }),
        n(rx, h, { x: rx + kx, y: h }, { x: rx - kx, y: h }),
        n(0, ry, { x: 0, y: ry + ky }, { x: 0, y: ry - ky }),
      ],
    },
  ];
}

// ---------- layers ----------

export const VECTOR_STYLE = "fill: #d9d9d9; stroke: #1e1e1e; stroke-width: 0px; stroke-linecap: round; stroke-linejoin: round";

/** The SVG inside a vector layer. */
export function vectorInnerHTML(d: string, w: number, h: number): string {
  return `<svg viewBox="0 0 ${fmt(Math.max(w, 0.01))} ${fmt(Math.max(h, 0.01))}" preserveAspectRatio="none" style="display: block; width: 100%; height: 100%; overflow: visible"><path d="${d}" vector-effect="non-scaling-stroke"></path></svg>`;
}

export type VectorKind = "vector" | "polygon" | "star";

/** A whole vector layer at (x, y) in its parent, `w`×`h`, with path data in those units. */
export function vectorHTML(opts: {
  kind?: VectorKind;
  name?: string;
  d: string;
  w: number;
  h: number;
  x?: number;
  y?: number;
  style?: string;
  attrs?: Record<string, string>;
}): string {
  const kind = opts.kind ?? "vector";
  const pos = opts.x !== undefined && opts.y !== undefined ? `position: absolute; left: ${fmt(opts.x)}px; top: ${fmt(opts.y)}px; ` : "";
  const style = `${pos}width: ${fmt(Math.max(1, opts.w))}px; height: ${fmt(Math.max(1, opts.h))}px; flex-shrink: 0; ${opts.style ?? VECTOR_STYLE}`;
  const attrs = Object.entries(opts.attrs ?? {})
    .map(([k, v]) => ` ${k}="${v}"`)
    .join("");
  const name = opts.name ?? (kind === "polygon" ? "Polygon" : kind === "star" ? "Star" : "Vector");
  return `<div data-name="${name}" data-shape="${kind}"${attrs} style="${style}">${vectorInnerHTML(opts.d, opts.w, opts.h)}</div>`;
}

export const isVectorShape = (shape: string | undefined) => shape === "vector" || shape === "polygon" || shape === "star";

/** The svg and path nodes of a vector layer. */
export function vectorParts(doc: Y.Doc, id: string): { svg: string; path: string } | null {
  const n = getNode(doc, id);
  const svg =
    n &&
    childrenOf(n)
      ?.toArray()
      .find((c) => getNode(doc, c)?.get("tag") === "svg");
  const path =
    svg &&
    childrenOf(getNode(doc, svg)!)
      ?.toArray()
      .find((c) => getNode(doc, c)?.get("tag") === "path");
  return svg && path ? { svg, path } : null;
}

/**
 * Live modifiers on vectors, polygons, stars and boolean groups (geometry/generated.ts): with
 * any of these on, the path's own points are kept in data-source and `d` is what's drawn.
 */
export const MODIFIER_ATTRS = ["data-radius", "data-radii", "data-offset", "data-simplify"];

/** The path data (its own points, before modifiers) and viewBox size of a vector layer. */
export function readVector(doc: Y.Doc, id: string): { d: string; vw: number; vh: number } | null {
  const parts = vectorParts(doc, id);
  if (!parts) return null;
  const pa = attrsOf(getNode(doc, parts.path)!);
  const d = pa?.get("data-source") ?? pa?.get("d") ?? "";
  const vb = (attrsOf(getNode(doc, parts.svg)!)?.get("viewBox") ?? "0 0 100 100").split(/[\s,]+/).map(Number);
  return { d, vw: vb[2] || 100, vh: vb[3] || 100 };
}

/** Write path data and viewBox (inside a transaction of the caller's, or its own). */
export function writeVector(doc: Y.Doc, id: string, d: string, vw: number, vh: number, origin: unknown) {
  const parts = vectorParts(doc, id);
  if (!parts) return;
  const modified = MODIFIER_ATTRS.some((k) => attrsOf(getNode(doc, id)!)?.has(k));
  doc.transact(() => {
    const pa = attrsOf(getNode(doc, parts.path)!)!;
    // With modifiers on, the points are the source; the drawn path follows (watchGenerated).
    if (modified) pa.set("data-source", d);
    else {
      pa.set("d", d);
      if (pa.has("data-source")) pa.delete("data-source");
    }
    attrsOf(getNode(doc, parts.svg)!)!.set("viewBox", `0 0 ${fmt(Math.max(vw, 0.01))} ${fmt(Math.max(vh, 0.01))}`);
  }, origin);
}

/** Regenerate a polygon's or star's path from its numbers (after its sides or points change). */
export function regenerateShape(doc: Y.Doc, id: string, origin: unknown) {
  const n = requireElement(doc, id);
  const a = attrsOf(n)!;
  const kind = a.get("data-shape");
  const v = readVector(doc, id);
  if (!v || (kind !== "polygon" && kind !== "star")) return;
  const path =
    kind === "polygon"
      ? polygonPath(v.vw, v.vh, Number(a.get("data-sides") ?? 3))
      : starPath(v.vw, v.vh, Number(a.get("data-points") ?? 5), Number(a.get("data-ratio") ?? 0.38));
  writeVector(doc, id, serializePath(path), v.vw, v.vh, origin);
}

/**
 * Turn a layer into a plain vector with the same outline: a rectangle (with its corner
 * radius), an ellipse, a polygon or star (its points become editable), or a line.
 */
export function toVector(doc: Y.Doc, id: string, size: { w: number; h: number }, origin: unknown): boolean {
  const n = requireElement(doc, id);
  const a = attrsOf(n)!;
  const style = styleOf(n)!;
  const shape = a.get("data-shape");
  if (shape === "vector") return true;
  if (shape === "polygon" || shape === "star") {
    doc.transact(() => {
      a.set("data-shape", "vector");
      a.delete("data-sides");
      a.delete("data-points");
      a.delete("data-ratio");
    }, origin);
    return true;
  }
  if (n.get("tag") !== "div" || (childrenOf(n)?.length ?? 0) > 0) return false;
  const { w, h } = size;
  const ellipse = shape === "ellipse" || style.get("border-radius") === "50%";
  const path = ellipse ? ellipsePath(w, h) : rectPath(w, h, parseFloat(style.get("border-radius") ?? "") || 0);
  // The fill moves from background to the SVG's fill; a border becomes the stroke.
  const bg = style.get("background") ?? style.get("background-color");
  const fillColor = bg && !/gradient|url\(/.test(bg) ? bg : "#d9d9d9";
  const border = style.get("border");
  doc.transact(() => {
    for (const p of ["background", "background-color", "border-radius", "border"]) style.delete(p);
    style.set("width", `${fmt(w)}px`);
    style.set("height", `${fmt(h)}px`);
    style.set("fill", fillColor);
    if (border) {
      const parts = border.split(/\s+/);
      const width = parts.find((x) => /^\d/.test(x)) ?? "1px";
      const color = parts.find((x) => !/^\d/.test(x) && !/^(solid|dashed|dotted|none)$/.test(x)) ?? "#000000";
      style.set("stroke", color);
      style.set("stroke-width", width);
    } else {
      style.set("stroke", "#1e1e1e");
      style.set("stroke-width", "0px");
    }
    style.set("stroke-linejoin", "round");
    a.set("data-shape", "vector");
    if (!a.get("data-name") || /^(Rectangle|Ellipse)$/.test(a.get("data-name")!)) a.set("data-name", "Vector");
    const kids = childrenOf(n)!;
    for (const c of kids.toArray()) deleteSubtree(doc, c);
    kids.delete(0, kids.length);
    insertHTML(doc, id, vectorInnerHTML(serializePath(path), w, h), 0, origin);
  }, origin);
  return true;
}
