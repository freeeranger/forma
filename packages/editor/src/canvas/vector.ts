/**
 * Editing vectors point by point, and drawing them with the pen.
 *
 * Edit mode (double-click a vector, or Enter): points and their handles show over the canvas.
 *  - Drag a point (Shift: straight along an axis; it snaps to other points' x and y); click
 *    to select, Shift+click to add, drag on empty space to select several, Mod+A for all.
 *  - Drag a handle: smooth points keep both handles in line (mirrored points keep equal
 *    lengths); Alt breaks the pair; Shift snaps the angle to 45°.
 *  - Click a segment to add a point exactly on the curve; drag a segment to bend it.
 *  - Double-click a point: corner ↔ smooth. Delete removes points, arrows nudge them.
 *  - Escape or Enter leaves; so does clicking outside the vector.
 * Pen (P): click for corner points, drag for smooth ones, click the first point to close,
 * Escape or Enter to finish; Shift keeps angles to 45°. With a vector in edit mode, the pen
 * continues an open path from a selected end point, or starts another path in the same vector.
 *
 * Coordinates: a gesture captures the vector's box (size, scale, rotation) once and works in
 * the path's own units; every change rewrites the path so the box hugs it again (commit).
 */
import type { PointerEvent as ReactPointerEvent } from "react";
import {
  createFrame,
  frameInfo,
  getNode,
  isFrame,
  isVectorShape,
  mapPath,
  nearestOnPath,
  parentOf,
  parsePath,
  pasteHTML,
  pathBounds,
  readVector,
  removeNodes,
  serializePath,
  setStyles,
  splitSegment,
  toVector,
  toggleSmooth,
  updateFrame,
  vectorHTML,
  writeVector,
  attrsOf,
  deleteNodes,
  formatRadii,
  parseRadii,
  setAttributes,
  type Pt,
  type VNode,
  type VPath,
} from "@design/core";
import { doc, LOCAL, undoManager } from "../state/doc";
import { isTyping, useEditor, useOverlay } from "../state/store";
import { elementFor } from "./renderer";
import { constraintsOf, placeStyles, type Constraints } from "./constraints";
import { clientToViewport, containerOf, viewportEl } from "./geometry";
import { track } from "./gestures";
import { elementChildren } from "./selection";

// ---------- the box ----------

export type VFrame = {
  id: string;
  /** Box size in CSS px, viewBox size, rotation (radians), CSS px → screen px. */
  ow: number;
  oh: number;
  vw: number;
  vh: number;
  theta: number;
  k: number;
  /** The box's center on screen (client coordinates). */
  cx: number;
  cy: number;
  left: number;
  top: number;
  absolute: boolean;
  parent: { w: number; h: number };
  c: Constraints;
};

export function captureFrame(id: string): VFrame | null {
  const el = elementFor(id);
  const v = readVector(doc, id);
  if (!el || !v) return null;
  const r = el.getBoundingClientRect();
  const parent = el.parentElement;
  const k = parent?.offsetWidth ? parent.getBoundingClientRect().width / parent.offsetWidth : useEditor.getState().camera.zoom;
  const rot = getComputedStyle(el).rotate;
  const deg = rot && rot !== "none" ? parseFloat(rot.split(" ").pop()!) || 0 : 0;
  const cb = el.offsetParent as HTMLElement | null;
  return {
    id,
    ow: el.offsetWidth || 1,
    oh: el.offsetHeight || 1,
    vw: v.vw,
    vh: v.vh,
    theta: (deg * Math.PI) / 180,
    k,
    cx: r.left + r.width / 2,
    cy: r.top + r.height / 2,
    left: el.offsetLeft,
    top: el.offsetTop,
    absolute: ["absolute", "fixed"].includes(getComputedStyle(el).position),
    parent: { w: cb?.clientWidth ?? 0, h: cb?.clientHeight ?? 0 },
    c: constraintsOf(id),
  };
}

/** Path units → screen (client) coordinates. */
export function toScreen(f: VFrame, p: Pt): Pt {
  const bx = (p.x * f.ow) / f.vw - f.ow / 2;
  const by = (p.y * f.oh) / f.vh - f.oh / 2;
  const c = Math.cos(f.theta),
    s = Math.sin(f.theta);
  return { x: f.cx + f.k * (bx * c - by * s), y: f.cy + f.k * (bx * s + by * c) };
}

/** Screen (client) coordinates → path units. */
export function toLocal(f: VFrame, q: Pt): Pt {
  const dx = (q.x - f.cx) / f.k,
    dy = (q.y - f.cy) / f.k;
  const c = Math.cos(-f.theta),
    s = Math.sin(-f.theta);
  const bx = dx * c - dy * s + f.ow / 2,
    by = dx * s + dy * c + f.oh / 2;
  return { x: (bx * f.vw) / f.ow, y: (by * f.vh) / f.oh };
}

/** Screen px per path unit (for distances on screen). */
const unitPx = (f: VFrame) => (f.k * f.ow) / f.vw;

export const pathOf = (id: string): VPath => parsePath(readVector(doc, id)?.d ?? "");

/**
 * Write a path given in the units of the box `f` captured: the box moves and resizes to hug the
 * path (keeping the layer's constraints), and the viewBox becomes the box.
 */
export function commit(f: VFrame, path: VPath) {
  const b = pathBounds(path) ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  const sx = f.ow / f.vw,
    sy = f.oh / f.vh;
  const W = Math.max(1, (b.maxX - b.minX) * sx),
    H = Math.max(1, (b.maxY - b.minY) * sy);
  const local = mapPath(path, (p) => ({ x: (p.x - b.minX) * sx, y: (p.y - b.minY) * sy }));
  const radii = remapRadii(f.id, path);
  doc.transact(() => {
    writeVector(doc, f.id, serializePath(local), W, H, LOCAL);
    if (radii !== undefined) setAttributes(doc, f.id, { "data-radii": radii }, LOCAL);
    if (!f.absolute) {
      setStyles(doc, [f.id], { width: `${round(W)}px`, height: `${round(H)}px` }, LOCAL);
      return;
    }
    // The box's center moves with the path's (turned with the box).
    const ox = ((b.minX + b.maxX) / 2) * sx - f.ow / 2,
      oy = ((b.minY + b.maxY) / 2) * sy - f.oh / 2;
    const c = Math.cos(f.theta),
      s = Math.sin(f.theta);
    const ncx = f.left + f.ow / 2 + ox * c - oy * s,
      ncy = f.top + f.oh / 2 + ox * s + oy * c;
    setStyles(doc, [f.id], placeStyles(f.c, { x: ncx - W / 2, y: ncy - H / 2, w: W, h: H }, f.parent, true), LOCAL);
  }, LOCAL);
}

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * Per-point corner radii are keyed by point index: when points are added or removed they follow
 * their point (found where it was; the frame is fresh for edits that change the count). Returns
 * the new attribute (null: none left), or undefined when nothing changes.
 */
function remapRadii(id: string, next: VPath): string | null | undefined {
  const radii = parseRadii(attrsOf(getNode(doc, id)!)?.get("data-radii"));
  if (!radii.size) return undefined;
  const prev = pathOf(id);
  const same = prev.length === next.length && prev.every((sp, i) => sp.nodes.length === next[i].nodes.length);
  if (same) return undefined;
  const out = new Map<string, number>();
  for (const [k, r] of radii) {
    const { si, ni } = unkey(k);
    const p = prev[si]?.nodes[ni];
    if (!p) continue;
    let best: string | null = null,
      dist = 0.5;
    next.forEach((sp, i) => {
      sp.nodes.forEach((n, j) => {
        const d = Math.hypot(n.x - p.x, n.y - p.y);
        if (d <= dist) {
          dist = d;
          best = key(i, j);
        }
      });
    });
    if (best) out.set(best, r);
  }
  return formatRadii(out) || null;
}

// ---------- selection of points ----------

export const key = (si: number, ni: number) => `${si}:${ni}`;
export const unkey = (k: string) => {
  const [si, ni] = k.split(":").map(Number);
  return { si, ni };
};
const setSel = (sel: string[]) => {
  const ve = useEditor.getState().vectorEdit;
  if (ve) useEditor.getState().set({ vectorEdit: { ...ve, sel } });
};

/** Edit a vector's points (polygons, stars, rectangles and ellipses become vectors first). */
export function startVectorEdit(id: string): boolean {
  const n = getNode(doc, id);
  const el = elementFor(id);
  if (!n || !el || isFrame(n)) return false;
  const shape = attrsOf(n)?.get("data-shape");
  if (shape !== "vector") {
    if (!toVector(doc, id, { w: el.offsetWidth, h: el.offsetHeight }, LOCAL)) return false;
    undoManager.stopCapturing();
  }
  useEditor.getState().set({ vectorEdit: { id, sel: [] }, selection: [id], editing: null });
  return true;
}

export function stopVectorEdit() {
  const st = useEditor.getState();
  if (st.pen) finishPen();
  if (st.vectorEdit) st.set({ vectorEdit: null });
}

/** Can this layer's points be edited (a vector, polygon or star; a plain box or ellipse once converted)? */
export function canEditPoints(id: string): boolean {
  const n = getNode(doc, id);
  if (!n || isFrame(n) || n.get("type") !== "element") return false;
  const shape = attrsOf(n)?.get("data-shape");
  if (isVectorShape(shape) || shape === "ellipse") return true;
  return n.get("tag") === "div" && elementChildren(id).length === 0 && !(n.get("children") as { length: number } | undefined)?.length;
}

// ---------- gestures in edit mode ----------

const HIT = 6;

/** A pointer-down while editing points. Returns false when it's outside the vector (edit mode ends; the canvas handles it). */
export function vectorPointerDown(e: ReactPointerEvent): boolean {
  const st = useEditor.getState();
  const ve = st.vectorEdit;
  if (!ve) return false;
  if (st.tool === "pen") {
    penPointerDown(e, null);
    return true;
  }
  const f = captureFrame(ve.id);
  if (!f) {
    stopVectorEdit();
    return false;
  }
  const path = pathOf(ve.id);
  const target = e.target as Element;
  const handleAttr = target.closest?.("[data-vhandle]")?.getAttribute("data-vhandle");
  if (handleAttr) {
    const [si, ni, side] = handleAttr.split(":");
    dragHandle(e, f, path, Number(si), Number(ni), side as "in" | "out");
    return true;
  }
  const nodeAttr = target.closest?.("[data-vnode]")?.getAttribute("data-vnode");
  if (nodeAttr) {
    const { si, ni } = unkey(nodeAttr);
    let sel = ve.sel;
    if (e.shiftKey) {
      sel = sel.includes(nodeAttr) ? sel.filter((k) => k !== nodeAttr) : [...sel, nodeAttr];
      setSel(sel);
      if (!sel.includes(nodeAttr)) return true;
    } else if (!sel.includes(nodeAttr)) {
      sel = [nodeAttr];
      setSel(sel);
    }
    dragNodes(e, f, path, sel, { si, ni });
    return true;
  }
  const q = { x: e.clientX, y: e.clientY };
  const local = toLocal(f, q);
  const near = nearestOnPath(path, local);
  if (near && near.d * unitPx(f) <= HIT) {
    segmentGesture(e, f, path, near.si, near.ni, near.t);
    return true;
  }
  // Empty space: inside the vector's box (with some room) selects points with a marquee; outside leaves edit mode.
  const el = elementFor(ve.id)!;
  const r = el.getBoundingClientRect();
  const pad = 24;
  if (q.x < r.left - pad || q.x > r.right + pad || q.y < r.top - pad || q.y > r.bottom + pad) {
    stopVectorEdit();
    return false;
  }
  marqueePoints(e, f, path, e.shiftKey ? ve.sel : []);
  return true;
}

function moveNode(n: VNode, dx: number, dy: number) {
  n.x += dx;
  n.y += dy;
  if (n.in) n.in = { x: n.in.x + dx, y: n.in.y + dy };
  if (n.out) n.out = { x: n.out.x + dx, y: n.out.y + dy };
}

function dragNodes(e: ReactPointerEvent, f: VFrame, start: VPath, sel: string[], grabbed: { si: number; ni: number }) {
  const from = toLocal(f, { x: e.clientX, y: e.clientY });
  const g = start[grabbed.si].nodes[grabbed.ni];
  // Other points to snap to (in path units), when moving one point.
  const others =
    sel.length === 1 ? start.flatMap((sp, si) => sp.nodes.filter((_, ni) => key(si, ni) !== sel[0]).map((n) => ({ x: n.x, y: n.y }))) : [];
  const tol = 5 / unitPx(f);
  track(e, (_dx, _dy, ev) => {
    const to = toLocal(f, { x: ev.clientX, y: ev.clientY });
    let dx = to.x - from.x,
      dy = to.y - from.y;
    if (ev.shiftKey) {
      if (Math.abs(dx) > Math.abs(dy)) dy = 0;
      else dx = 0;
    }
    const guides: { x1: number; y1: number; x2: number; y2: number }[] = [];
    if (others.length && !ev.ctrlKey && !ev.metaKey) {
      const nx = g.x + dx,
        ny = g.y + dy;
      const sx = others.find((o) => Math.abs(o.x - nx) < tol);
      const sy = others.find((o) => Math.abs(o.y - ny) < tol);
      const vr = viewportEl().getBoundingClientRect();
      if (sx && !(ev.shiftKey && dx === 0)) {
        dx = sx.x - g.x;
        const a = toScreen(f, { x: sx.x, y: sx.y }),
          b = toScreen(f, { x: sx.x, y: g.y + dy });
        guides.push({ x1: a.x - vr.left, y1: a.y - vr.top, x2: b.x - vr.left, y2: b.y - vr.top });
      }
      if (sy && !(ev.shiftKey && dy === 0)) {
        dy = sy.y - g.y;
        const a = toScreen(f, { x: sy.x, y: sy.y }),
          b = toScreen(f, { x: g.x + dx, y: sy.y });
        guides.push({ x1: a.x - vr.left, y1: a.y - vr.top, x2: b.x - vr.left, y2: b.y - vr.top });
      }
    }
    useOverlay.getState().set({ guides });
    const path = structuredClone(start);
    for (const k of sel) {
      const { si, ni } = unkey(k);
      const n = path[si]?.nodes[ni];
      if (n) moveNode(n, dx, dy);
    }
    commit(f, path);
  });
}

const snap45 = (o: Pt, p: Pt): Pt => {
  const len = Math.hypot(p.x - o.x, p.y - o.y);
  const a = Math.round(Math.atan2(p.y - o.y, p.x - o.x) / (Math.PI / 4)) * (Math.PI / 4);
  return { x: o.x + len * Math.cos(a), y: o.y + len * Math.sin(a) };
};

/** Set one handle; the other follows for smooth and mirrored points (Alt breaks them). */
export function setHandle(n: VNode, side: "in" | "out", p: Pt, breakPair: boolean) {
  n[side] = p;
  if (breakPair) {
    n.mode = "corner";
    return;
  }
  const other = side === "in" ? "out" : "in";
  if (n.mode === "corner" || !n[other]) return;
  const dx = n.x - p.x,
    dy = n.y - p.y;
  const len = Math.hypot(dx, dy) || 1;
  const keep = n.mode === "mirror" ? len : Math.hypot(n[other]!.x - n.x, n[other]!.y - n.y);
  n[other] = { x: n.x + (dx / len) * keep, y: n.y + (dy / len) * keep };
}

function dragHandle(e: ReactPointerEvent, f: VFrame, start: VPath, si: number, ni: number, side: "in" | "out") {
  track(e, (_dx, _dy, ev) => {
    const path = structuredClone(start);
    const n = path[si].nodes[ni];
    let p = toLocal(f, { x: ev.clientX, y: ev.clientY });
    if (ev.shiftKey) p = snap45(n, p);
    setHandle(n, side, p, ev.altKey);
    commit(f, path);
  });
}

/** Click on a segment adds a point there; dragging bends the segment through the pointer. */
function segmentGesture(e: ReactPointerEvent, f: VFrame, start: VPath, si: number, ni: number, t: number) {
  const from = toLocal(f, { x: e.clientX, y: e.clientY });
  const sp = start[si];
  const bi = (ni + 1) % sp.nodes.length;
  track(
    e,
    (_dx, _dy, ev) => {
      const to = toLocal(f, { x: ev.clientX, y: ev.clientY });
      const d = { x: to.x - from.x, y: to.y - from.y };
      const path = structuredClone(start);
      const a = path[si].nodes[ni],
        b = path[si].nodes[bi];
      // A straight segment gets handles a third of the way along before it bends.
      if (!a.out) a.out = { x: a.x + (b.x - a.x) / 3, y: a.y + (b.y - a.y) / 3 };
      if (!b.in) b.in = { x: a.x + ((b.x - a.x) * 2) / 3, y: a.y + ((b.y - a.y) * 2) / 3 };
      // Move both handles so the curve's point at t follows the pointer exactly.
      const tt = Math.min(0.95, Math.max(0.05, t));
      const kk = 1 / (3 * tt * (1 - tt) * ((1 - tt) ** 2 + tt ** 2));
      setHandle(a, "out", { x: a.out.x + d.x * (1 - tt) * kk, y: a.out.y + d.y * (1 - tt) * kk }, false);
      setHandle(b, "in", { x: b.in.x + d.x * tt * kk, y: b.in.y + d.y * tt * kk }, false);
      commit(f, path);
    },
    (moved) => {
      if (moved) return;
      const { path, index } = splitSegment(start, si, ni, t);
      commit(f, path);
      undoManager.stopCapturing();
      setSel([key(si, index)]);
    },
  );
}

function marqueePoints(e: ReactPointerEvent, f: VFrame, path: VPath, base: string[]) {
  const start = clientToViewport(e.clientX, e.clientY);
  const vr = viewportEl().getBoundingClientRect();
  track(
    e,
    (dx, dy) => {
      const m = { x: Math.min(start.x, start.x + dx), y: Math.min(start.y, start.y + dy), w: Math.abs(dx), h: Math.abs(dy) };
      useOverlay.getState().set({ marquee: m });
      const hits: string[] = [];
      path.forEach((sp, si) => {
        sp.nodes.forEach((n, ni) => {
          const s = toScreen(f, n);
          const x = s.x - vr.left,
            y = s.y - vr.top;
          if (x >= m.x && x <= m.x + m.w && y >= m.y && y <= m.y + m.h) hits.push(key(si, ni));
        });
      });
      setSel([...new Set([...base, ...hits])]);
    },
    (moved) => {
      if (!moved) setSel(base);
    },
  );
}

/** Double-click while editing: on a point, toggle corner/smooth. */
export function vectorDoubleClick(e: { target: EventTarget | null }): boolean {
  const ve = useEditor.getState().vectorEdit;
  if (!ve) return false;
  const nodeAttr = (e.target as Element).closest?.("[data-vnode]")?.getAttribute("data-vnode");
  if (!nodeAttr) return true;
  const f = captureFrame(ve.id);
  if (!f) return true;
  const { si, ni } = unkey(nodeAttr);
  commit(f, toggleSmooth(pathOf(ve.id), si, ni));
  undoManager.stopCapturing();
  setSel([nodeAttr]);
  return true;
}

// ---------- keys ----------

function deleteSelectedPoints() {
  const ve = useEditor.getState().vectorEdit;
  if (!ve?.sel.length) return;
  const f = captureFrame(ve.id);
  if (!f) return;
  const path = removeNodes(pathOf(ve.id), ve.sel.map(unkey));
  if (!path.length) {
    // Nothing left: the layer goes.
    useEditor.getState().set({ vectorEdit: null, selection: [] });
    deleteNodes(doc, [ve.id], LOCAL);
  } else {
    commit(f, path);
    setSel([]);
  }
  undoManager.stopCapturing();
}

function nudgePoints(dx: number, dy: number) {
  const ve = useEditor.getState().vectorEdit;
  if (!ve?.sel.length) return;
  const f = captureFrame(ve.id);
  if (!f) return;
  const path = pathOf(ve.id);
  // dx/dy in CSS px: path units per px is vw/ow.
  for (const k of ve.sel) {
    const { si, ni } = unkey(k);
    const n = path[si]?.nodes[ni];
    if (n) moveNode(n, (dx * f.vw) / f.ow, (dy * f.vh) / f.oh);
  }
  commit(f, path);
}

window.addEventListener(
  "keydown",
  (e) => {
    const st = useEditor.getState();
    if (!st.vectorEdit && !st.pen) return;
    if (isTyping(e) || st.dialog) return;
    const stop = () => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === "Escape" || e.key === "Enter") {
      stop();
      if (st.pen) return finishPen();
      return stopVectorEdit();
    }
    if (!st.vectorEdit) return;
    if (e.key === "Delete" || e.key === "Backspace") {
      stop();
      return deleteSelectedPoints();
    }
    if (e.key.startsWith("Arrow") && st.vectorEdit.sel.length) {
      stop();
      const d = e.shiftKey ? 10 : 1;
      nudgePoints(e.key === "ArrowLeft" ? -d : e.key === "ArrowRight" ? d : 0, e.key === "ArrowUp" ? -d : e.key === "ArrowDown" ? d : 0);
      return;
    }
    if (e.key.startsWith("Arrow")) return;
    if (mod && e.key.toLowerCase() === "a") {
      stop();
      setSel(pathOf(st.vectorEdit.id).flatMap((sp, si) => sp.nodes.map((_, ni) => key(si, ni))));
      return;
    }
    if (!mod && e.key.toLowerCase() === "p") {
      stop();
      return st.setTool("pen");
    }
    if (!mod && e.key.toLowerCase() === "v") {
      stop();
      return st.setTool("move");
    }
    // Undo and redo still work; other shortcuts wait until editing ends.
    if (mod && (e.key.toLowerCase() === "z" || e.key.toLowerCase() === "y")) return;
    if (mod) stop();
  },
  true,
);

// Selecting something else ends edit mode; so does the vector going away.
useEditor.subscribe((s, prev) => {
  if (!s.vectorEdit) return;
  if (!getNode(doc, s.vectorEdit.id)) return s.set({ vectorEdit: null, pen: null });
  if (s.selection !== prev.selection && !(s.selection.length === 1 && s.selection[0] === s.vectorEdit.id)) {
    if (s.pen) finishPen();
    s.set({ vectorEdit: null });
  }
  // Points that no longer exist (after undo) drop out of the selection.
  if (s.version !== prev.version && s.vectorEdit.sel.length) {
    const path = pathOf(s.vectorEdit.id);
    const sel = s.vectorEdit.sel.filter((k) => {
      const { si, ni } = unkey(k);
      return !!path[si]?.nodes[ni];
    });
    if (sel.length !== s.vectorEdit.sel.length) s.set({ vectorEdit: { ...s.vectorEdit, sel } });
  }
});

// ---------- the pen ----------

/** Frames the pen made on the empty canvas: they shrink to fit the drawing when it's done. */
const penFrames = new Set<string>();

/**
 * The out handle you dragged on the pen's last point. Path data can't hold it until a segment
 * leaves that point, so it waits here (relative to the point, in path units) for the next point
 * or the close.
 */
let penOut: { id: string; si: number; dx: number; dy: number } | null = null;
export const pendingPenHandle = (id: string, si: number): Pt | null =>
  penOut && penOut.id === id && penOut.si === si ? { x: penOut.dx, y: penOut.dy } : null;

/** Give the last point its pending out handle (when a segment is about to leave it). */
function applyPenOut(path: VPath, id: string, si: number) {
  const out = pendingPenHandle(id, si);
  const last = path[si]?.nodes[path[si].nodes.length - 1];
  if (!out || !last) return;
  last.out = { x: last.x + out.x, y: last.y + out.y };
  last.mode = last.in ? "mirror" : "corner";
}

function addPenNode(e: ReactPointerEvent, id: string, si: number) {
  const f = captureFrame(id);
  if (!f) return;
  const start = pathOf(id);
  const sp = start[si];
  if (!sp) return;
  let p = toLocal(f, { x: e.clientX, y: e.clientY });
  const last = sp.nodes[sp.nodes.length - 1];
  const first = sp.nodes[0];
  // Close on the first point.
  if (sp.nodes.length >= 2 && Math.hypot(p.x - first.x, p.y - first.y) * unitPx(f) <= 8) {
    applyPenOut(start, id, si);
    penOut = null;
    track(
      e,
      (_dx, _dy, ev) => {
        const path = structuredClone(start);
        const n = path[si].nodes[0];
        const q = toLocal(f, { x: ev.clientX, y: ev.clientY });
        // Dragging on the first point shapes the closing point, like any smooth point.
        n.mode = "mirror";
        n.in = { x: 2 * n.x - q.x, y: 2 * n.y - q.y };
        n.out = q;
        path[si].closed = true;
        commit(f, path);
      },
      (moved) => {
        if (!moved) {
          const path = structuredClone(start);
          const n = path[si].nodes[0];
          // A first point that was dragged out stays smooth through the close.
          if (n.out && !n.in) {
            n.in = { x: 2 * n.x - n.out.x, y: 2 * n.y - n.out.y };
            n.mode = "mirror";
          }
          path[si].closed = true;
          commit(f, path);
        }
        finishPen();
      },
    );
    return;
  }
  if (e.shiftKey && last) p = snap45(last, p);
  const path = structuredClone(start);
  applyPenOut(path, id, si);
  penOut = null;
  path[si].nodes.push({ x: p.x, y: p.y, mode: "corner" });
  const ni = path[si].nodes.length - 1;
  commit(f, path);
  // The commit moved the box: drag in the new box's units.
  const f2 = captureFrame(id)!;
  const added = pathOf(id);
  setSel([key(si, ni)]);
  track(
    e,
    (_dx, _dy, ev) => {
      const next = structuredClone(added);
      const n = next[si].nodes[ni];
      let q = toLocal(f2, { x: ev.clientX, y: ev.clientY });
      if (ev.shiftKey) q = snap45(n, q);
      n.mode = "mirror";
      n.in = { x: 2 * n.x - q.x, y: 2 * n.y - q.y };
      commit(f2, next);
      // The out handle waits for the next segment (the commit moved the box, but units are unchanged).
      penOut = { id, si, dx: q.x - n.x, dy: q.y - n.y };
    },
    () => undoManager.stopCapturing(),
  );
}

/** A click with the pen. */
export function penPointerDown(e: ReactPointerEvent, hitId: string | null) {
  const st = useEditor.getState();
  if (st.pen && getNode(doc, st.pen.id)) return addPenNode(e, st.pen.id, st.pen.si);
  const ve = st.vectorEdit;
  if (ve && getNode(doc, ve.id)) {
    const path = pathOf(ve.id);
    // Continue an open path from its selected end point.
    const end = ve.sel.length === 1 ? unkey(ve.sel[0]) : null;
    const sp = end ? path[end.si] : undefined;
    if (end && sp && !sp.closed && (end.ni === 0 || end.ni === sp.nodes.length - 1)) {
      if (end.ni === 0 && sp.nodes.length > 1) {
        // Continue from the start: reverse the subpath so it's the end.
        sp.nodes.reverse();
        for (const n of sp.nodes) [n.in, n.out] = [n.out, n.in];
        const f = captureFrame(ve.id)!;
        commit(f, path);
      }
      st.set({ pen: { id: ve.id, si: end.si } });
      return addPenNode(e, ve.id, end.si);
    }
    // Otherwise a new path in the same vector.
    const f = captureFrame(ve.id);
    if (!f) return;
    const p = toLocal(f, { x: e.clientX, y: e.clientY });
    path.push({ closed: false, nodes: [{ x: p.x, y: p.y, mode: "corner" }] });
    commit(f, path);
    st.set({ pen: { id: ve.id, si: path.length - 1 }, vectorEdit: { id: ve.id, sel: [key(path.length - 1, 0)] } });
    penDragFirst(e, ve.id, path.length - 1);
    return;
  }
  // A new vector: in the layer under the pointer, or in a new frame on the empty canvas.
  const container = containerOf(hitId);
  let id: string | null = null;
  if (container) {
    const cEl = elementFor(container)!;
    const cr = cEl.getBoundingClientRect();
    const k = cEl.offsetWidth ? cr.width / cEl.offsetWidth : useEditor.getState().camera.zoom;
    const cs = getComputedStyle(cEl);
    if (cs.position === "static") setStyles(doc, [container], { position: "relative" }, LOCAL);
    const x = (e.clientX - cr.left) / k - (parseFloat(cs.borderLeftWidth) || 0);
    const y = (e.clientY - cr.top) / k - (parseFloat(cs.borderTopWidth) || 0);
    id = pasteHTML(doc, vectorHTML({ d: "M0 0", w: 1, h: 1, x, y, style: PEN_STYLE }), { parentId: container }, LOCAL).ids[0] ?? null;
  } else {
    const vp = clientToViewport(e.clientX, e.clientY);
    const cam = useEditor.getState().camera;
    const w = { x: (vp.x - cam.x) / cam.zoom, y: (vp.y - cam.y) / cam.zoom };
    const {
      ids: [frame],
    } = createFrame(
      doc,
      {
        name: "Vector",
        html: vectorHTML({ d: "M0 0", w: 1, h: 1, x: 0, y: 0, style: PEN_STYLE }),
        x: Math.round(w.x),
        y: Math.round(w.y),
        width: 1,
        height: 1,
        background: "transparent",
        page: useEditor.getState().page ?? undefined,
      },
      LOCAL,
    );
    setStyles(doc, [frame], { position: "relative" }, LOCAL);
    penFrames.add(frame);
    id = elementChildren(frame)[0] ?? null;
  }
  if (!id) return;
  st.set({ selection: [id], vectorEdit: { id, sel: [key(0, 0)] }, pen: { id, si: 0 } });
  penDragFirst(e, id, 0);
}

/** A new vector's first point: dragging pulls out its handle (tracked from this very press). */
function penDragFirst(e: ReactPointerEvent, id: string, si: number) {
  // A vector in a new frame isn't drawn until its frame mounts: measure on the first move.
  let f: VFrame | null = null;
  let n: VNode | undefined;
  track(e, (_dx, _dy, ev) => {
    f ??= captureFrame(id);
    n ??= pathOf(id)[si]?.nodes[0];
    if (!f || !n) return;
    let q = toLocal(f, { x: ev.clientX, y: ev.clientY });
    if (ev.shiftKey) q = snap45(n, q);
    penOut = { id, si, dx: q.x - n.x, dy: q.y - n.y };
    useEditor.getState().bumpVersion(); // draw the handle
  });
}

/** New pen drawings: no fill until closed, a visible stroke. */
const PEN_STYLE = "fill: none; stroke: #1e1e1e; stroke-width: 2px; stroke-linecap: round; stroke-linejoin: round";

/** Done drawing: single stray points go, a closed path gets a fill, a pen frame fits the drawing. */
export function finishPen() {
  const st = useEditor.getState();
  const pen = st.pen;
  if (!pen) return;
  penOut = null;
  st.set({ pen: null, tool: "move" });
  if (!getNode(doc, pen.id)) return;
  const f = captureFrame(pen.id);
  let path = pathOf(pen.id).filter((sp) => sp.nodes.length > 1);
  const frame = parentOf(getNode(doc, pen.id)!);
  if (!path.length || !f) {
    st.set({ vectorEdit: null, selection: [] });
    deleteNodes(doc, [frame && penFrames.has(frame) ? frame : pen.id], LOCAL);
    undoManager.stopCapturing();
    return;
  }
  path = path.map((sp) => ({ ...sp, nodes: sp.nodes.map((n) => ({ ...n })) }));
  commit(f, path);
  const closed = pathOf(pen.id)[pen.si]?.closed;
  if (closed && attrsOf(getNode(doc, pen.id)!)?.get("data-shape") === "vector") {
    const style = getNode(doc, pen.id)!.get("style") as { get(k: string): string | undefined };
    if (style.get("fill") === "none") setStyles(doc, [pen.id], { fill: "#d9d9d9" }, LOCAL);
  }
  if (frame && penFrames.has(frame)) fitPenFrame(frame, pen.id);
  st.set({ vectorEdit: { id: pen.id, sel: [] }, selection: [pen.id] });
  undoManager.stopCapturing();
}

/** A frame made by the pen shrinks (or grows) to the drawing, which moves to its corner. */
function fitPenFrame(frame: string, id: string) {
  const el = elementFor(id);
  if (!el) return;
  const info = frameInfo(doc, frame);
  const x = el.offsetLeft,
    y = el.offsetTop,
    w = el.offsetWidth,
    h = el.offsetHeight;
  doc.transact(() => {
    updateFrame(doc, frame, { x: info.x + x, y: info.y + y, width: Math.max(1, Math.ceil(w)), height: Math.max(1, Math.ceil(h)) }, LOCAL);
    setStyles(doc, [id], { left: "0px", top: "0px", right: null, bottom: null }, LOCAL);
  }, LOCAL);
  penFrames.delete(frame);
}

/** The point the pen would add, and whether it would close the path (for the preview). */
export function penPreview(clientX: number, clientY: number, shift: boolean): { from: VNode; to: Pt; closes: boolean; f: VFrame } | null {
  const pen = useEditor.getState().pen;
  if (!pen) return null;
  const f = captureFrame(pen.id);
  const sp = f && pathOf(pen.id)[pen.si];
  if (!f || !sp?.nodes.length) return null;
  const last = sp.nodes[sp.nodes.length - 1];
  const out = pendingPenHandle(pen.id, pen.si);
  const from: VNode = out ? { ...last, out: { x: last.x + out.x, y: last.y + out.y } } : last;
  let to = toLocal(f, { x: clientX, y: clientY });
  const first = sp.nodes[0];
  const closes = sp.nodes.length >= 2 && Math.hypot(to.x - first.x, to.y - first.y) * unitPx(f) <= 8;
  if (closes) to = { x: first.x, y: first.y };
  else if (shift) to = snap45(from, to);
  return { from, to, closes, f };
}
