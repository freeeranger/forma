/**
 * Where each frame on the canvas is, in canvas (world) coordinates, without asking the page each time.
 *
 * - box: the frame's own box (what selecting it outlines; what zoom to fit, the minimap and snapping use);
 * - ink: the box with everything drawn outside it (layers overflowing a frame that doesn't clip them).
 *
 * A frame is measured again after it changes (renderer.ts onFrameChange), when it's next asked for:
 * one measurement per change, not one per question. Ink means looking at every layer of the frame, so
 * it's measured when the page is idle; until then the last ink (grown to the current box) stands in.
 * An R-tree (rbush) answers "which frames are here" for culling, marquee selection, snapping and hit tests.
 *
 * Inside a frame the browser's own layout is the index (elementsFromPoint, an element's rect): copying
 * every layer's rect here would mean measuring everything after every change.
 */
import RBush from "rbush";
import { useEditor, type Rect } from "../state/store";
import { drawnCamera } from "./motion";
import { onFrameChange, onFrameHost } from "./renderer";

type Item = { minX: number; minY: number; maxX: number; maxY: number; id: string };
type Entry = {
  id: string;
  host: HTMLElement;
  /** Null: not drawn (a hidden frame) or not measured yet. */
  box: Rect | null;
  ink: Rect | null;
  /** Has its ink been measured (at least once)? */
  inked: boolean;
  boxDirty: boolean;
  inkDirty: boolean;
  item: Item | null;
};

const entries = new Map<string, Entry>();
const tree = new RBush<Item>();
const listeners = new Set<() => void>();

/** Called (soon after) when any frame's box or ink changed, or frames came or went. */
export function onFrameGeometry(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
let notifying = false;
function notify() {
  if (notifying) return;
  notifying = true;
  queueMicrotask(() => {
    notifying = false;
    for (const fn of listeners) fn();
  });
}

onFrameHost((id, host) => {
  const old = entries.get(id);
  if (old?.item) tree.remove(old.item);
  if (host) entries.set(id, { id, host, box: null, ink: null, inked: false, boxDirty: true, inkDirty: true, item: null });
  else entries.delete(id);
  if (host) {
    flushSoon();
    idleInk();
  }
  notify();
});

onFrameChange((id) => {
  const targets = id ? [entries.get(id)] : [...entries.values()];
  let any = false;
  for (const e of targets) {
    if (!e) continue;
    any = true;
    e.boxDirty = true;
    e.inkDirty = true;
  }
  if (!any) return;
  // Measured before the next frame is drawn (its layout is needed then anyway); listeners hear of real changes only.
  flushSoon();
  idleInk();
});

let flushFrame = 0;
function flushSoon() {
  if (!flushFrame)
    flushFrame = requestAnimationFrame(() => {
      flushFrame = 0;
      flush();
    });
}

// ---------- measuring ----------

const clips = (cs: CSSStyleDeclaration) => cs.overflowX !== "visible" && cs.overflowY !== "visible";
/** The frame's own element: a child of its host's shadow root (`:scope` matches nothing in a shadow root). */
const frameElement = (e: Entry): HTMLElement | null => {
  for (const c of e.host.shadowRoot?.children ?? []) if (c.hasAttribute("data-frame")) return c as HTMLElement;
  return null;
};

/** Screen → world for a batch of measurements (the viewport and camera are read once). */
function toWorld(): ((r: DOMRect) => Rect) | null {
  const vp = document.querySelector<HTMLElement>(".viewport");
  if (!vp) return null;
  const vr = vp.getBoundingClientRect();
  const { x, y, zoom } = drawnCamera(useEditor.getState().camera);
  return (r) => ({ x: (r.left - vr.left - x) / zoom, y: (r.top - vr.top - y) / zoom, w: r.width / zoom, h: r.height / zoom });
}

const drawn = (el: Element, r: DOMRect) => r.width > 0 || r.height > 0 || el.getClientRects().length > 0;

function measureBox(e: Entry, world: (r: DOMRect) => Rect) {
  e.boxDirty = false;
  const el = frameElement(e);
  const r = el?.getBoundingClientRect();
  e.box = el && r && drawn(el, r) ? world(r) : null;
}

/**
 * The frame and everything it draws outside its box: every element's rect (and text overflowing its
 * element), not going into elements that clip what's inside them.
 */
function measureInk(e: Entry, world: (r: DOMRect) => Rect) {
  e.inkDirty = false;
  e.inked = true;
  const el = frameElement(e);
  if (!el || !e.box) {
    e.ink = null;
    return;
  }
  if (clips(getComputedStyle(el))) {
    e.ink = e.box;
    return;
  }
  const fr = el.getBoundingClientRect();
  let x0 = fr.left;
  let y0 = fr.top;
  let x1 = fr.right;
  let y1 = fr.bottom;
  const stack: Element[] = [...el.children];
  while (stack.length) {
    const c = stack.pop()!;
    if (c.tagName === "STYLE" || c.tagName === "SCRIPT") continue;
    const r = c.getBoundingClientRect();
    if (r.width > 0 || r.height > 0) {
      x0 = Math.min(x0, r.left);
      y0 = Math.min(y0, r.top);
      x1 = Math.max(x1, r.right);
      y1 = Math.max(y1, r.bottom);
    }
    const cs = getComputedStyle(c);
    if (cs.display === "none" || clips(cs)) continue;
    // Text running past its element (nowrap, a fixed size): the element's scroll size has it.
    if (c instanceof HTMLElement && c.offsetWidth && (c.scrollWidth > c.clientWidth || c.scrollHeight > c.clientHeight)) {
      const k = r.width / c.offsetWidth;
      x1 = Math.max(x1, r.left + c.scrollWidth * k);
      y1 = Math.max(y1, r.top + c.scrollHeight * k);
    }
    for (const k of c.children) stack.push(k);
  }
  e.ink = world(DOMRect.fromRect({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 }));
}

/** Put an entry's bounds (ink grown to the box) in the tree; true when they changed. */
function place(e: Entry): boolean {
  const b = e.box;
  const i = e.ink;
  const next: Item | null = b
    ? {
        id: e.id,
        minX: Math.min(b.x, i?.x ?? b.x),
        minY: Math.min(b.y, i?.y ?? b.y),
        maxX: Math.max(b.x + b.w, i ? i.x + i.w : b.x + b.w),
        maxY: Math.max(b.y + b.h, i ? i.y + i.h : b.y + b.h),
      }
    : null;
  const old = e.item;
  if (old && next && old.minX === next.minX && old.minY === next.minY && old.maxX === next.maxX && old.maxY === next.maxY) return false;
  if (!old && !next) return false;
  if (old) tree.remove(old);
  if (next) tree.insert(next);
  e.item = next;
  return true;
}

/** Measure the boxes of frames that changed (the ones asked for, or all). */
function flush(only?: Entry) {
  const dirty = only ? (only.boxDirty ? [only] : []) : [...entries.values()].filter((e) => e.boxDirty);
  if (!dirty.length) return;
  const world = toWorld();
  if (!world) return;
  let changed = false;
  for (const e of dirty) {
    measureBox(e, world);
    if (place(e)) changed = true;
  }
  if (changed) notify();
}

// Ink, when the page is idle (a few frames per idle period; Safari has no requestIdleCallback).
let inkScheduled = false;
const idle: (fn: (d?: IdleDeadline) => void) => void =
  typeof requestIdleCallback === "function" ? (fn) => requestIdleCallback(fn, { timeout: 1000 }) : (fn) => setTimeout(fn, 50);
function idleInk() {
  if (inkScheduled) return;
  inkScheduled = true;
  idle((deadline) => {
    inkScheduled = false;
    const world = toWorld();
    if (!world) return idleInk();
    const start = performance.now();
    const left = () => (deadline && !deadline.didTimeout ? deadline.timeRemaining() : 8 - (performance.now() - start));
    let changed = false;
    for (const e of entries.values()) {
      if (!e.inkDirty) continue;
      if (left() <= 0) {
        idleInk();
        break;
      }
      if (e.boxDirty) measureBox(e, world);
      measureInk(e, world);
      if (place(e)) changed = true;
    }
    if (changed) notify();
  });
}

// ---------- questions ----------

/** A frame's box in world coordinates (null: not on this page, or not drawn). */
export function frameBox(id: string): Rect | null {
  const e = entries.get(id);
  if (!e) return null;
  flush(e);
  return e.box;
}

/** A frame's box with what it draws outside it (null: not on this page, or not drawn). */
export function frameInk(id: string): Rect | null {
  const e = entries.get(id);
  if (!e) return null;
  flush(e);
  return e.item ? { x: e.item.minX, y: e.item.minY, w: e.item.maxX - e.item.minX, h: e.item.maxY - e.item.minY } : null;
}

/** Frames whose box or ink meets a world rect. Pass `boxes` to keep only those whose own box does. */
export function framesIn(r: Rect, boxes = false): string[] {
  flush();
  const hits = tree.search({ minX: r.x, minY: r.y, maxX: r.x + r.w, maxY: r.y + r.h });
  if (!boxes) return hits.map((h) => h.id);
  return hits
    .filter((h) => {
      const b = entries.get(h.id)?.box;
      return !!b && b.x < r.x + r.w && r.x < b.x + b.w && b.y < r.y + r.h && r.y < b.y + b.h;
    })
    .map((h) => h.id);
}

/** Frames whose own box is under a world point (edges included). */
export function framesAt(x: number, y: number): string[] {
  flush();
  return tree
    .search({ minX: x, minY: y, maxX: x, maxY: y })
    .filter((h) => {
      const b = entries.get(h.id)?.box;
      return !!b && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
    })
    .map((h) => h.id);
}

/**
 * Frame hosts near a point on screen (client coordinates), in the canvas's order: whose box is under it,
 * or with `slop` (screen px), whose box or ink comes within that of it.
 */
export function hostsAt(clientX: number, clientY: number, slop = 0): HTMLElement[] {
  const vp = document.querySelector<HTMLElement>(".viewport");
  if (!vp) return [];
  const vr = vp.getBoundingClientRect();
  const c = drawnCamera(useEditor.getState().camera);
  const x = (clientX - vr.left - c.x) / c.zoom;
  const y = (clientY - vr.top - c.y) / c.zoom;
  const d = slop / c.zoom;
  const ids = new Set(slop ? framesIn({ x: x - d, y: y - d, w: 2 * d, h: 2 * d }) : framesAt(x, y));
  if (!ids.size) return [];
  // Page order (frames are reordered by moving their hosts, not attaching them again).
  return [...ids]
    .map((id) => entries.get(id)!.host)
    .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
}

/** Has this frame's ink been measured (at least once)? Until it is, what it draws outside its box is unknown. */
export const inkKnown = (id: string) => !!entries.get(id)?.inked;
