import { guideShapes } from "./guides";
import { childrenOf, frameOf, getNode, isFrame, parentOf } from "@design/core";
import { doc } from "../state/doc";
import { useEditor, type Guide, type Rect } from "../state/store";
import { elementFor } from "./renderer";
import { frameBox, hostsAt } from "./frameGeometry";
import { currentFrames } from "../state/page";
import { elementChildren, isContainer } from "./selection";
import { drawnCamera } from "./motion";

export function viewportEl(): HTMLElement {
  return document.querySelector<HTMLElement>(".viewport")!;
}

/** Element rect in viewport coordinates (what the overlay draws in). */
export function rectOf(el: Element, vr = viewportEl().getBoundingClientRect()): Rect {
  const r = el.getBoundingClientRect();
  return { x: r.left - vr.left, y: r.top - vr.top, w: r.width, h: r.height };
}

export function layerRect(id: string, vr?: DOMRect): Rect | null {
  const el = elementFor(id);
  return el ? rectOf(el, vr) : null;
}

export function unionRect(rects: Rect[]): Rect | null {
  if (!rects.length) return null;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
}

export const intersects = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Viewport point → canvas (world) coordinates (as drawn: motion.ts drawnCamera). */
export function toWorld(vx: number, vy: number) {
  const camera = drawnCamera(useEditor.getState().camera);
  return { x: (vx - camera.x) / camera.zoom, y: (vy - camera.y) / camera.zoom };
}

/** A world rect → viewport coordinates (what the overlay draws in), as drawn now. */
export function toScreenRect(r: Rect): Rect {
  const c = drawnCamera(useEditor.getState().camera);
  return { x: r.x * c.zoom + c.x, y: r.y * c.zoom + c.y, w: r.w * c.zoom, h: r.h * c.zoom };
}

/** A viewport rect → world coordinates, as drawn now. */
export function toWorldRect(r: Rect): Rect {
  const c = drawnCamera(useEditor.getState().camera);
  return { x: (r.x - c.x) / c.zoom, y: (r.y - c.y) / c.zoom, w: r.w / c.zoom, h: r.h / c.zoom };
}

export function clientToViewport(cx: number, cy: number) {
  const vr = viewportEl().getBoundingClientRect();
  return { x: cx - vr.left, y: cy - vr.top };
}

export const isAbsoluteEl = (el: Element) => ["absolute", "fixed"].includes(getComputedStyle(el).position);

export type Axis = "x" | "y" | "grid";
export function layoutAxis(el: Element): Axis {
  const cs = getComputedStyle(el);
  if (cs.display.includes("grid")) return "grid";
  if (cs.display.includes("flex")) return cs.flexDirection.startsWith("row") ? "x" : "y";
  return "y";
}

/** Screen px per CSS px for an element (zoom, including any nested transforms). */
export function scaleOf(el: HTMLElement): number {
  // A turned layer's box on screen isn't its size times the zoom: measure its parent instead.
  const cs = getComputedStyle(el);
  if ((cs.rotate !== "none" || cs.transform !== "none") && el.parentElement) return scaleOf(el.parentElement);
  const w = el.offsetWidth;
  return w ? el.getBoundingClientRect().width / w : useEditor.getState().camera.zoom;
}

// ---------- snapping ----------

const SNAP = 6;
type Snap = { delta: number; at: number; other: Rect } | null;

function snapAxis(values: number[], candidates: { v: number; r: Rect }[]): Snap {
  let best: Snap = null;
  for (const v of values) {
    for (const c of candidates) {
      const d = c.v - v;
      if (Math.abs(d) <= SNAP && (!best || Math.abs(d) < Math.abs(best.delta))) best = { delta: d, at: c.v, other: c.r };
    }
  }
  return best;
}

/**
 * Snap a moving rect's edges/centers to other rects. Pass which edges move
 * (for resizing) or all of them (for moving). Returns the correction and guides.
 */
export function snapRect(
  r: Rect,
  others: Rect[],
  edges: { x: ("l" | "c" | "r")[]; y: ("t" | "m" | "b")[] } = { x: ["l", "c", "r"], y: ["t", "m", "b"] },
): { dx: number; dy: number; guides: Guide[] } {
  const xs = { l: r.x, c: r.x + r.w / 2, r: r.x + r.w };
  const ys = { t: r.y, m: r.y + r.h / 2, b: r.y + r.h };
  const xc = others.flatMap((o) => [o.x, o.x + o.w / 2, o.x + o.w].map((v) => ({ v, r: o })));
  const yc = others.flatMap((o) => [o.y, o.y + o.h / 2, o.y + o.h].map((v) => ({ v, r: o })));
  const sx = snapAxis(
    edges.x.map((k) => xs[k]),
    xc,
  );
  const sy = snapAxis(
    edges.y.map((k) => ys[k]),
    yc,
  );
  const dx = sx?.delta ?? 0;
  const dy = sy?.delta ?? 0;
  const guides: Guide[] = [];
  const moved = { x: r.x + dx, y: r.y + dy, w: r.w, h: r.h };
  if (sx) {
    const top = Math.min(moved.y, sx.other.y);
    const bottom = Math.max(moved.y + moved.h, sx.other.y + sx.other.h);
    guides.push({ x1: sx.at, y1: top, x2: sx.at, y2: bottom });
  }
  if (sy) {
    const left = Math.min(moved.x, sy.other.x);
    const right = Math.max(moved.x + moved.w, sy.other.x + sy.other.w);
    guides.push({ x1: left, y1: sy.at, x2: right, y2: sy.at });
  }
  return { dx, dy, guides };
}

/** Rects to snap against: the other frames (from the frames' index), or siblings + parent of a layer. */
export function snapTargets(ids: string[]): Rect[] {
  const vr = viewportEl().getBoundingClientRect();
  const moving = new Set(ids);
  if (ids.every((id) => isFrame(getNode(doc, id)))) {
    return currentFrames()
      .filter((id) => !moving.has(id))
      .map((id) => frameBox(id))
      .filter((b): b is Rect => !!b)
      .map(toScreenRect);
  }
  const parent = parentOf(getNode(doc, ids[0])!);
  if (!parent) return [];
  const rects = elementChildren(parent)
    .filter((c) => !moving.has(c))
    .map((c) => elementFor(c))
    .filter((el): el is HTMLElement => !!el && el.offsetParent !== null)
    .map((el) => rectOf(el, vr));
  const p = elementFor(parent);
  if (p) rects.push(rectOf(p, vr));
  // Column and row edges of the frame's layout guides.
  const frame = frameOf(doc, ids[0]);
  const fEl = frame ? elementFor(frame) : null;
  if (fEl && useEditor.getState().guidesVisible) {
    const g = guideShapes(fEl, vr);
    rects.push(...g.cols, ...g.rows);
  }
  return rects;
}

// ---------- drop targets ----------

export type Drop = { parent: string; index: number; line: Rect };

/** Where a flow layer would land if dropped at a screen point. */
export function dropAt(cx: number, cy: number, moving: Set<string>, isMoving: (id: string) => boolean): Drop | null {
  const vr = viewportEl().getBoundingClientRect();
  let under: Element | null = null;
  for (const host of hostsAt(cx, cy)) {
    under =
      (host.shadowRoot?.elementsFromPoint(cx, cy) ?? []).find((el) => {
        const id = el.getAttribute("data-id");
        return id && !isMoving(id);
      }) ?? null;
    if (under) break;
  }
  if (!under) return null;
  const underId = under.getAttribute("data-id")!;

  const underNode = getNode(doc, underId)!;
  const parent = parentOf(underNode);
  let container: string;
  if (isFrame(underNode)) container = underId;
  else if (!isContainer(underId)) {
    if (!parent) return null;
    container = parent;
  } else {
    container = underId;
    if (parent) {
      // Near the leading/trailing edge of a container means "next to it"; the middle means "inside it".
      const pEl = elementFor(parent);
      const axis = pEl ? layoutAxis(pEl) : "y";
      const r = under.getBoundingClientRect();
      const t = axis === "x" ? (cx - r.left) / r.width : (cy - r.top) / r.height;
      if (t < 0.25 || t > 0.75) container = parent;
    }
  }
  if (isMoving(container)) return null;

  const cEl = elementFor(container);
  if (!cEl) return null;
  const axis = layoutAxis(cEl);
  const kids = elementChildren(container).filter((k) => !moving.has(k));
  const kidEls = kids.map((k) => elementFor(k));
  let idx = kids.length;
  for (let i = 0; i < kids.length; i++) {
    const el = kidEls[i];
    if (!el || isAbsoluteEl(el)) continue;
    const r = el.getBoundingClientRect();
    const before =
      axis === "x"
        ? cx < r.left + r.width / 2
        : axis === "y"
          ? cy < r.top + r.height / 2
          : cy < r.top || (cy <= r.bottom && cx < r.left + r.width / 2);
    if (before) {
      idx = i;
      break;
    }
  }

  // Insertion line.
  const cr = rectOf(cEl, vr);
  let line: Rect;
  const flowEls = kidEls.filter((el): el is HTMLElement => !!el && !isAbsoluteEl(el));
  const horizontal = axis === "x";
  if (!flowEls.length) {
    line = horizontal
      ? { x: cr.x + 4, y: cr.y + 4, w: 2, h: Math.max(8, cr.h - 8) }
      : { x: cr.x + 4, y: cr.y + 4, w: Math.max(8, cr.w - 8), h: 2 };
  } else {
    const ref = idx < kids.length ? kidEls[idx] : null;
    const r = rectOf(ref ?? flowEls[flowEls.length - 1], vr);
    const edge = ref ? (horizontal ? r.x : r.y) : horizontal ? r.x + r.w : r.y + r.h;
    line = horizontal ? { x: edge - 1, y: r.y, w: 2, h: r.h } : { x: r.x, y: edge - 1, w: r.w, h: 2 };
  }

  const order = childrenOf(getNode(doc, container)!)!.toArray();
  const index = idx < kids.length ? order.indexOf(kids[idx]) : order.length;
  return { parent: container, index, line };
}

/** The nearest container at or above a hit layer (where new layers go), or null on empty canvas. */
export function containerOf(hit: string | null): string | null {
  if (!hit) return null;
  let cur: string | null = hit;
  while (cur && !isContainer(cur)) cur = parentOf(getNode(doc, cur)!);
  return cur;
}
