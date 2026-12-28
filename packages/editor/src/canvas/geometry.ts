import { guideShapes } from "./guides";
import { childrenOf, frameOf, getNode, isFrame, pageGuides, parentOf, isBoard } from "@forma/core";
import { doc } from "../state/doc";
import { useEditor, type Rect } from "../state/store";
import { elementFor } from "./renderer";
import { frameBox, hostsAt } from "./frameGeometry";
import { currentFrames } from "../state/page";
import { elementChildren, isContainer, isHidden } from "./selection";
import { SNAP, type SnapScene } from "./snapping";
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

/** The part they share, if any. */
export function overlap(a: Rect, b: Rect): Rect | null {
  if (!intersects(a, b)) return null;
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return { x, y, w: Math.min(a.x + a.w, b.x + b.w) - x, h: Math.min(a.y + a.h, b.y + b.h) - y };
}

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

/** The page's ruler guides as snap targets, in screen px (while the rulers show). */
function guideLines(): { x: number[]; y: number[] } {
  const st = useEditor.getState();
  if (!st.rulers || !st.page) return { x: [], y: [] };
  const g = pageGuides(doc, st.page);
  const c = drawnCamera(st.camera);
  return { x: g.x.map((v) => v * c.zoom + c.x), y: g.y.map((v) => v * c.zoom + c.y) };
}

/** At most this many layers to snap to (the ones in view; more is noise and time). */
const MAX_LAYERS = 1500;

/** Layers inside `root` that are in view (screen rects), except the ones `skip` says. */
function layersInView(root: HTMLElement, vr: DOMRect, skip: (el: Element) => boolean, out: Rect[]) {
  const view = { x: -SNAP, y: -SNAP, w: vr.width + 2 * SNAP, h: vr.height + 2 * SNAP };
  for (const el of root.querySelectorAll("[data-id]")) {
    if (out.length >= MAX_LAYERS) return;
    if (skip(el)) continue;
    const r = rectOf(el, vr);
    if ((r.w > 0 || r.h > 0) && intersects(r, view)) out.push(r);
  }
}

/**
 * What a box snaps to, in screen terms. `parent`: the layer it's in (null: the canvas, so other
 * frames and what's in them); `moving`: the layers being moved or resized (left out, with what's in them).
 */
export function snapScene(parent: string | null, moving: string[]): SnapScene {
  const vr = viewportEl().getBoundingClientRect();
  const zoom = drawnCamera(useEditor.getState().camera).zoom;
  const movingSet = new Set(moving);
  const movingEls = moving.map((id) => elementFor(id)).filter((el): el is HTMLElement => !!el);
  const skip = (el: Element) => movingEls.some((m) => m.contains(el));
  const rects: Rect[] = [];
  const view = { x: 0, y: 0, w: vr.width, h: vr.height };

  if (!parent) {
    // On the canvas: the other frames, and the layers inside the ones in view.
    const peers: Rect[] = [];
    for (const id of currentFrames()) {
      if (movingSet.has(id) || isHidden(id)) continue;
      const box = frameBox(id);
      if (!box) continue;
      const r = toScreenRect(box);
      peers.push(r);
      const root = intersects(r, view) ? elementFor(id) : null;
      if (root && rects.length < MAX_LAYERS) layersInView(root, vr, skip, rects);
    }
    return { rects: [...peers, ...rects], peers, grids: [], scale: zoom, parent: null, lines: guideLines() };
  }

  const pEl = elementFor(parent);
  const frame = frameOf(doc, parent) ?? parent;
  const root = elementFor(frame);
  // Siblings: neighbors for spacing and sizes.
  const peers = elementChildren(parent)
    .filter((id) => !movingSet.has(id) && !isHidden(id))
    .map((id) => elementFor(id))
    .filter((el): el is HTMLElement => !!el && el.offsetParent !== null)
    .map((el) => rectOf(el, vr));
  // Everything in view in the same frame (the frame too), to align with.
  if (root) {
    rects.push(rectOf(root, vr));
    layersInView(root, vr, skip, rects);
  }
  const grids: SnapScene["grids"] = [];
  if (root && useEditor.getState().guidesVisible) {
    const g = guideShapes(root, vr);
    rects.push(...g.cols, ...g.rows);
    grids.push(...g.grids.map((s) => ({ rect: s.rect, step: s.step })));
  }
  const first = movingEls[0] ?? pEl;
  return {
    rects,
    peers,
    grids,
    scale: first ? scaleOf(first) : zoom,
    parent: pEl ? rectOf(pEl, vr) : null,
    lines: guideLines(),
  };
}

/** The scene for moving or resizing layers: frames snap on the canvas, layers in their parent. */
export function sceneFor(ids: string[]): SnapScene {
  if (ids.every((id) => isFrame(getNode(doc, id)))) return snapScene(null, ids);
  return snapScene(parentOf(getNode(doc, ids[0])!), ids);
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
  if (isBoard(underNode)) container = underId;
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
