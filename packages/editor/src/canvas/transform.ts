/**
 * Transforms beyond one layer's resize:
 *
 *  - resizing several layers at once: their box (the union) resizes, and each layer's position
 *    and size scale with it;
 *  - the scale tool (K): the same, with the contents scaling too (text, padding, gaps, radii,
 *    borders, what's inside), always keeping the proportions;
 *  - turning a layer on the canvas: drag just outside a corner (Shift: steps of 15°).
 */
import type { PointerEvent as ReactPointerEvent } from "react";
import { childrenOf, frameInfo, getNode, isFrame, setStyles, styleOf, updateFrame, type YNode, isBoard } from "@design/core";
import { doc, LOCAL } from "../state/doc";
import { useEditor, useOverlay, type Rect } from "../state/store";
import { effectiveStyle, writeGeometry } from "../state/styleTarget";
import { constraintsOf, measure, placeStyles } from "./constraints";
import { isAbsoluteEl, rectOf, scaleOf, sceneFor, unionRect, viewportEl } from "./geometry";
import type { Handle } from "./gestures";
import { elementFor } from "./renderer";
import { isLocked, topLevelOnly } from "./selection";
import { snapBox } from "./snapping";
import { track } from "./gestures";

const px = (n: number) => `${Math.round(n)}px`;
const noSnap = (ev: { ctrlKey: boolean; metaKey: boolean }) => ev.ctrlKey || ev.metaKey;

/**
 * The box a handle drag gives, in screen px: `r0` dragged by (dx, dy) at `handle`. Shift (or
 * `keepRatio`) keeps the proportions; the moving edges snap unless Ctrl/Cmd is held.
 */
function draggedBox(
  r0: Rect,
  handle: Handle,
  dx: number,
  dy: number,
  ev: PointerEvent,
  scene: ReturnType<typeof sceneFor>,
  keepRatio: boolean,
): Rect {
  let { x, y, w, h } = r0;
  if (handle.includes("e")) w = r0.w + dx;
  if (handle.includes("w")) {
    x = r0.x + dx;
    w = r0.w - dx;
  }
  if (handle.includes("s")) h = r0.h + dy;
  if (handle.includes("n")) {
    y = r0.y + dy;
    h = r0.h - dy;
  }
  const horiz = handle.includes("e") || handle.includes("w");
  const vert = handle.includes("n") || handle.includes("s");
  const ratio = keepRatio || (ev.shiftKey && horiz && vert);
  if (!ratio && !noSnap(ev)) {
    const s = snapBox({ x, y, w, h }, scene, {
      x: handle.includes("e") ? ["r"] : handle.includes("w") ? ["l"] : [],
      y: handle.includes("s") ? ["b"] : handle.includes("n") ? ["t"] : [],
      spacing: true,
      size: true,
    });
    if (handle.includes("e")) w += s.dx;
    if (handle.includes("w")) {
      x += s.dx;
      w -= s.dx;
    }
    if (handle.includes("s")) h += s.dy;
    if (handle.includes("n")) {
      y += s.dy;
      h -= s.dy;
    }
    useOverlay.getState().set({ snap: s.draw });
  } else useOverlay.getState().set({ snap: null });
  if (ratio && r0.w && r0.h) {
    // One factor for both sides: from the side that moved (the larger change on a corner).
    const k = horiz && vert ? (Math.abs(w / r0.w - 1) > Math.abs(h / r0.h - 1) ? w / r0.w : h / r0.h) : horiz ? w / r0.w : h / r0.h;
    const nw = r0.w * k;
    const nh = r0.h * k;
    // The opposite side (or corner) stays; an edge handle keeps the other axis centered.
    x = handle.includes("w") ? r0.x + r0.w - nw : handle.includes("e") ? r0.x : r0.x + (r0.w - nw) / 2;
    y = handle.includes("n") ? r0.y + r0.h - nh : handle.includes("s") ? r0.y : r0.y + (r0.h - nh) / 2;
    w = nw;
    h = nh;
  }
  return { x, y, w: Math.max(1, w), h: Math.max(1, h) };
}

type Start = {
  id: string;
  /** Its box on screen when the drag started. */
  r: Rect;
  frame: { x: number; y: number; w: number; h: number } | null;
  abs: { m: NonNullable<ReturnType<typeof measure>>; c: ReturnType<typeof constraintsOf> } | null;
  scale: number;
  /** The scale tool: the styles of the layer and everything in it, to scale from. */
  styles: Map<string, Record<string, string>> | null;
  /** Text without a font size of its own: the size it has now, to scale from. */
  fonts: Map<string, number> | null;
};

/**
 * Resize several layers together by their union box (`scaleContents`: the scale tool, also for
 * one layer). Frames and free layers move and resize; layers in auto layout only resize.
 */
export function startTransform(e: ReactPointerEvent, selection: string[], handle: Handle, scaleContents: boolean) {
  const ids = topLevelOnly(selection.filter((id) => getNode(doc, id) && !isLocked(id)));
  const vr = viewportEl().getBoundingClientRect();
  const starts: Start[] = [];
  for (const id of ids) {
    const el = elementFor(id);
    if (!el) continue;
    const frame = isFrame(getNode(doc, id));
    const f = frame ? frameInfo(doc, id) : null;
    const m = !frame && isAbsoluteEl(el) ? measure(id) : null;
    starts.push({
      id,
      r: rectOf(el, vr),
      frame: f ? { x: f.x, y: f.y, w: el.offsetWidth, h: el.offsetHeight } : null,
      abs: m ? { m, c: constraintsOf(id) } : null,
      scale: frame ? useEditor.getState().camera.zoom : scaleOf(el),
      styles: scaleContents ? subtreeStyles(id) : null,
      fonts: scaleContents ? textSizes(el) : null,
    });
  }
  const r0 = unionRect(starts.map((s) => s.r));
  if (!r0?.w || !r0.h) return;
  const scene = sceneFor(ids);
  const horiz = handle.includes("e") || handle.includes("w");
  const vert = handle.includes("n") || handle.includes("s");

  track(e, (dx, dy, ev) => {
    const r = draggedBox(r0, handle, dx, dy, ev, scene, scaleContents);
    const sx = r.w / r0.w;
    const sy = r.h / r0.h;
    doc.transact(() => {
      for (const s of starts) {
        // Its new box on screen: where it sat in the union, scaled.
        const nx = r.x + (s.r.x - r0.x) * sx;
        const ny = r.y + (s.r.y - r0.y) * sy;
        const W = Math.max(1, (s.r.w * sx) / s.scale);
        const H = Math.max(1, (s.r.h * sy) / s.scale);
        const ox = (nx - s.r.x) / s.scale;
        const oy = (ny - s.r.y) / s.scale;
        if (s.frame) {
          updateFrame(
            doc,
            s.id,
            {
              ...(horiz || scaleContents ? { width: W, x: s.frame.x + ox } : {}),
              ...(vert || scaleContents ? { height: H, y: s.frame.y + oy } : {}),
            },
            LOCAL,
          );
        } else if (s.abs) {
          const box = { x: s.abs.m.box.x + ox, y: s.abs.m.box.y + oy, w: W, h: H };
          writeGeometry([s.id], placeStyles(s.abs.c, box, s.abs.m.parent, { w: horiz || scaleContents, h: vert || scaleContents }));
        } else {
          const out: Record<string, string | null> = {};
          if (horiz || scaleContents) {
            out.width = px(W);
            out.flex = null;
          }
          if (vert || scaleContents) out.height = px(H);
          writeGeometry([s.id], out);
        }
        if (s.styles) scaleSubtree(s.id, s.styles, s.fonts!, sx);
      }
    }, LOCAL);
  });
}

// ---------- scaling contents ----------

/** Position and size of the layer itself: the box above sets them. */
const OWN_GEOMETRY = new Set(["left", "top", "right", "bottom", "width", "height"]);
/** px values that don't scale with the design. */
const KEEP = new Set(["transition", "animation", "transition-duration", "z-index"]);

function subtreeStyles(rootId: string): Map<string, Record<string, string>> {
  const out = new Map<string, Record<string, string>>();
  const visit = (id: string) => {
    const n = getNode(doc, id) as YNode | undefined;
    if (n?.get("type") !== "element") return;
    out.set(id, Object.fromEntries(styleOf(n)?.entries() ?? []));
    for (const c of childrenOf(n)?.toArray() ?? []) visit(c);
  };
  visit(rootId);
  return out;
}

/** Layers with text of their own and no font size set on them: they inherit one, which won't scale by itself. */
function textSizes(root: HTMLElement): Map<string, number> {
  const out = new Map<string, number>();
  const els = [root, ...root.querySelectorAll<HTMLElement>("[data-id]")];
  for (const el of els) {
    const id = el.getAttribute("data-id")!;
    const own = [...el.childNodes].some((c) => c.nodeType === Node.TEXT_NODE && c.textContent?.trim());
    if (!own) continue;
    const n = getNode(doc, id);
    if (n && !styleOf(n)?.get("font-size")) out.set(id, parseFloat(getComputedStyle(el).fontSize) || 16);
  }
  return out;
}

const scalePx = (v: string, k: number) => v.replace(/(-?\d*\.?\d+)px\b/g, (_m, n: string) => `${Math.round(Number(n) * k * 100) / 100}px`);

function scaleSubtree(rootId: string, styles: Map<string, Record<string, string>>, fonts: Map<string, number>, k: number) {
  for (const [id, st] of styles) {
    const out: Record<string, string | null> = {};
    for (const [p, v] of Object.entries(st)) {
      if (id === rootId && OWN_GEOMETRY.has(p)) continue;
      if (KEEP.has(p) || !v.includes("px")) continue;
      out[p] = scalePx(v, k);
    }
    const f = fonts.get(id);
    if (f) out["font-size"] = `${Math.round(f * k * 100) / 100}px`;
    if (Object.keys(out).length) setStyles(doc, [id], out, LOCAL);
  }
}

// ---------- rotate ----------

const degOf = (v: string | undefined) => {
  const m = v ? /(-?\d*\.?\d+)(deg|turn|rad)?/.exec(v) : null;
  if (!m) return 0;
  const n = Number(m[1]);
  return m[2] === "turn" ? n * 360 : m[2] === "rad" ? (n * 180) / Math.PI : n;
};

/** Turn a layer around its center by dragging outside a corner. */
export function startRotate(e: ReactPointerEvent, id: string) {
  const el = elementFor(id);
  if (!el || isBoard(getNode(doc, id)) || isLocked(id)) return;
  const b = el.getBoundingClientRect();
  const cx = b.left + b.width / 2;
  const cy = b.top + b.height / 2;
  const start = degOf(effectiveStyle(id).get("rotate"));
  const a0 = Math.atan2(e.clientY - cy, e.clientX - cx);
  const vr = viewportEl().getBoundingClientRect();
  track(e, (_dx, _dy, ev) => {
    let deg = start + ((Math.atan2(ev.clientY - cy, ev.clientX - cx) - a0) * 180) / Math.PI;
    deg = ev.shiftKey ? Math.round(deg / 15) * 15 : Math.round(deg);
    deg = ((((deg + 180) % 360) + 360) % 360) - 180; // -180 … 179
    writeGeometry([id], { rotate: deg === 0 ? null : `${deg}deg` });
    useOverlay.getState().set({ angle: { x: ev.clientX - vr.left, y: ev.clientY - vr.top, deg } });
  });
}

/** A curved two-headed arrow, turned for each corner (the arc bulges away from the box). */
const rotateCursor = (turn: number) =>
  `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24'><g transform='rotate(${turn} 12 12)'><path d='M7 17A10 10 0 0 1 17 7' fill='none' stroke='white' stroke-width='4' stroke-linecap='round'/><path d='M7 17A10 10 0 0 1 17 7' fill='none' stroke='black' stroke-width='1.5'/><path d='M3.5 15.5h7L7 20.5z M15.5 3.5v7l5-3.5z' fill='black' stroke='white' stroke-width='1' stroke-linejoin='round'/></g></svg>`,
  )}") 12 12, crosshair`;
export const ROTATE_CURSOR: Record<"nw" | "ne" | "se" | "sw", string> = {
  nw: rotateCursor(0),
  ne: rotateCursor(90),
  se: rotateCursor(180),
  sw: rotateCursor(270),
};
