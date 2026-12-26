/**
 * Pointer gestures on the canvas.
 *
 *  - pan:     space / middle mouse / hand tool, or scroll
 *  - move:    frames and absolute layers move freely (with snapping);
 *             layers in normal flow / auto layout are reordered or moved
 *             into other containers (drop indicator)
 *  - resize:  handles; Shift keeps the aspect ratio; snapping on moving edges
 *  - marquee: drag on empty canvas selects frames; inside a frame, its layers
 *  - create:  frame / rectangle / text / image tools. On the empty canvas only the frame tool makes a
 *             frame: a text, shape, line or picture goes straight on the canvas (a free layer)
 */
import type { PointerEvent as ReactPointerEvent } from "react";
import {
  attrsOf,
  createFrame,
  createFree,
  createInstance,
  freeLayers,
  isBoard,
  isFree,
  frameInfo,
  getNode,
  instanceRootOf,
  layerName,
  parentOf,
  wouldNest,
  isFrame,
  moveNodes,
  pasteHTML,
  setStyles,
  styleOf,
  updateFrame,
} from "@forma/core";
import { doc, LOCAL, sendPresence, undoManager } from "../state/doc";
import { useEditor, useOverlay, type Rect } from "../state/store";
import {
  clientToViewport,
  containerOf,
  dropAt,
  intersects,
  isAbsoluteEl,
  layoutAxis,
  layerRect,
  rectOf,
  scaleOf,
  sceneFor,
  snapScene,
  toWorld,
  toWorldRect,
  unionRect,
  viewportEl,
} from "./geometry";
import { elementFor, frameHosts } from "./renderer";
import { framesIn, hostsAt } from "./frameGeometry";
import { chainOf, elementChildren, isHidden, isLocked, topLevelOnly } from "./selection";
import { startTextEdit } from "./textEdit";
import { currentFrames } from "../state/page";
import { duplicateInPlace, revealSelection } from "../commands/editing";
import { setGesture } from "./shield";
import { flingCamera, stopCameraAnimation } from "./camera";
import { lineGeometry, lineHTML, polygonPath, serializePath, starPath, vectorHTML } from "@forma/core";
import { lineEndsOnScreen } from "./selection";
import { constraintsOf, measure, placeStyles } from "./constraints";
import { writeGeometry } from "../state/styleTarget";
import { MOVE, POINT, snapBox, type SnapMode, type SnapScene, type XEdge, type YEdge } from "./snapping";

const THRESHOLD = 3;
/** A finger is less exact than a mouse or a pen: it has to move further before a tap becomes a drag. */
const TOUCH_THRESHOLD = 8;
type Point = { clientX: number; clientY: number; pointerId?: number; pointerType?: string };

/** The drag in progress, so a second finger (touch.ts) can stop it before it does anything. */
let current: { pointerId: number | undefined; cancel: () => void } | null = null;

/**
 * Stop the drag in progress, as if it hadn't started when it hasn't moved yet; when it has,
 * it ends where it is. Returns whether there was one.
 */
export function cancelDrag(): boolean {
  if (!current) return false;
  current.cancel();
  return true;
}

export function track(
  e: Point,
  onMove: (dx: number, dy: number, ev: PointerEvent) => void,
  onEnd?: (moved: boolean, ev: PointerEvent) => void,
) {
  current?.cancel();
  stopCameraAnimation(); // a finger on a gliding canvas stops it
  const sx = e.clientX;
  const sy = e.clientY;
  const threshold = e.pointerType === "touch" ? TOUCH_THRESHOLD : THRESHOLD;
  let moved = false;
  let last: PointerEvent | null = null;
  // Only the pointer that started the drag moves it (another finger, or a mouse next to a pen, doesn't).
  const mine = (ev: PointerEvent) => e.pointerId === undefined || ev.pointerId === e.pointerId;
  const move = (ev: PointerEvent) => {
    if (!mine(ev)) return;
    last = ev;
    // The canvas doesn't see the pointer under a drag's shield (shield.ts): share it from here.
    const p = clientToViewport(ev.clientX, ev.clientY);
    sendPresence(toWorld(p.x, p.y));
    if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < threshold) return;
    moved = true;
    onMove(ev.clientX - sx, ev.clientY - sy, ev);
  };
  const stop = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    if (current === self) current = null;
    useOverlay.getState().clear();
  };
  const up = (ev: PointerEvent) => {
    if (!mine(ev)) return;
    stop();
    // A cancelled pointer (the browser took it over) ends the drag where it is, never as a click.
    if (ev.type === "pointerup" || moved) onEnd?.(moved, ev);
    undoManager.stopCapturing(); // one gesture = one undo step
  };
  const self = {
    pointerId: e.pointerId,
    cancel: () => {
      stop();
      if (moved && last) onEnd?.(true, last);
      undoManager.stopCapturing();
    },
  };
  current = self;
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

const px = (n: number) => `${Math.round(n)}px`;
const noSnap = (ev: { ctrlKey: boolean; metaKey: boolean }) => ev.ctrlKey || ev.metaKey;

type Pt = { x: number; y: number };

/**
 * Snapping for drawing in `container` (null: the canvas): the point a drag starts at, the box it
 * draws (the corner under the pointer snaps; Shift draws a square, unsnapped) and a line's end.
 * Nothing snaps in auto layout, where the new layer goes in the flow.
 */
function drawSnapper(container: string | null) {
  const cEl = container ? elementFor(container) : null;
  const flow = !!cEl && /flex|grid/.test(getComputedStyle(cEl).display);
  const scene: SnapScene | null = flow ? null : snapScene(container, []);
  const point = (p: Pt, ev: { ctrlKey: boolean; metaKey: boolean }): Pt => {
    if (!scene || noSnap(ev)) {
      useOverlay.getState().set({ snap: null });
      return p;
    }
    const s = snapBox({ x: p.x, y: p.y, w: 0, h: 0 }, scene, POINT);
    useOverlay.getState().set({ snap: s.draw });
    return { x: p.x + s.dx, y: p.y + s.dy };
  };
  const box = (start: Pt, p: Pt, ev: PointerEvent): Rect => {
    let w = Math.abs(p.x - start.x);
    let h = Math.abs(p.y - start.y);
    if (ev.shiftKey) w = h = Math.max(w, h);
    const r = { x: p.x < start.x ? start.x - w : start.x, y: p.y < start.y ? start.y - h : start.y, w, h };
    if (!scene || ev.shiftKey || noSnap(ev)) {
      useOverlay.getState().set({ snap: null });
      return r;
    }
    const x: XEdge = p.x < start.x ? "l" : "r";
    const y: YEdge = p.y < start.y ? "t" : "b";
    const s = snapBox(r, scene, { x: [x], y: [y], spacing: true, size: true });
    if (x === "l") r.x += s.dx;
    r.w += x === "l" ? -s.dx : s.dx;
    if (y === "t") r.y += s.dy;
    r.h += y === "t" ? -s.dy : s.dy;
    useOverlay.getState().set({ snap: s.draw });
    return r;
  };
  return { point, box };
}

// ---------- pan ----------

/** Drag to pan. `onTap`: what a press that doesn't move does (a finger on empty canvas pans, but a tap there deselects). */
export function startPan(e: ReactPointerEvent, onTap?: () => void) {
  const { camera, setCamera } = useEditor.getState();
  const touch = e.pointerType === "touch";
  // A finger starts the pan a few pixels in: from there, so the canvas doesn't jump to catch up.
  let from: { dx: number; dy: number } | null = null;
  /** The last moments of the pan, for the speed it's let go at. */
  let trail: { x: number; y: number; t: number }[] = [];
  track(
    e,
    (dx, dy, ev) => {
      setGesture("is-panning", true);
      from ??= touch ? { dx, dy } : { dx: 0, dy: 0 };
      setCamera({ ...camera, x: camera.x + dx - from.dx, y: camera.y + dy - from.dy });
      trail = [...trail.filter((p) => ev.timeStamp - p.t < 80), { x: ev.clientX, y: ev.clientY, t: ev.timeStamp }];
    },
    (moved, ev) => {
      setGesture("is-panning", false);
      if (!moved) return onTap?.();
      const first = trail[0];
      const dt = ev.timeStamp - (first?.t ?? 0);
      // A flick carries on (not when a second finger ended the pan to pinch, or the finger rested first).
      if (touch && ev.type === "pointerup" && first && dt > 0 && ev.timeStamp - trail[trail.length - 1].t < 60)
        flingCamera((ev.clientX - first.x) / dt, (ev.clientY - first.y) / dt);
    },
  );
}

// ---------- move ----------

export function startMove(e: ReactPointerEvent, selection: string[], copy = false) {
  const ids = topLevelOnly(selection.filter((id) => getNode(doc, id) && !isLocked(id)));
  if (!ids.length) return;
  const free = ids.filter((id) => isFrame(getNode(doc, id)) || (elementFor(id) && isAbsoluteEl(elementFor(id)!)));
  if (free.length === ids.length) return startFreeMove(e, ids, copy);
  // Anything in normal flow: drag to reorder / reparent.
  return startReorder(
    e,
    ids.filter((id) => !free.includes(id)),
    copy,
  );
}

/** Alt+drag: the copies move and the originals stay. Copies sit exactly where their originals are. */
function copiesOf(ids: string[]): string[] {
  const copies = duplicateInPlace(ids);
  useEditor.getState().select(copies);
  return copies;
}

function startFreeMove(e: ReactPointerEvent, ids0: string[], copy: boolean) {
  let ids = ids0;
  const vr = viewportEl().getBoundingClientRect();
  const r0 = unionRect(ids.map((id) => layerRect(id, vr)).filter((r): r is Rect => !!r));
  if (!r0) return;
  let scene = copy ? null : sceneFor(ids);
  let starts = ids.map((id) => {
    const n = getNode(doc, id)!;
    if (isFrame(n)) {
      const f = frameInfo(doc, id);
      return { id, frame: true, x0: f.x, y0: f.y, m: null, c: null, scale: useEditor.getState().camera.zoom };
    }
    const m = measure(id);
    return { id, frame: false, x0: m?.box.x ?? 0, y0: m?.box.y ?? 0, m, c: constraintsOf(id), scale: scaleOf(elementFor(id)!) };
  });
  // Layers placed freely can leave their container: into another one, or out onto the canvas. Layers on
  // the canvas itself (free layers, not frames) can go into a frame.
  const onCanvas = starts.every((s) => s.frame && isFree(getNode(doc, s.id)));
  const layers = onCanvas || starts.every((s) => !s.frame);
  const from = layers && !onCanvas ? parentOf(getNode(doc, ids[0])!) : null;
  let into: string | null | undefined;

  track(
    e,
    (dxs, dys, ev) => {
      if (!scene) {
        // The first move of an Alt+drag makes the copies; what's moved from here on is them.
        ids = copiesOf(ids);
        starts = starts.map((s, i) => ({ ...s, id: ids[i] }));
        scene = sceneFor(ids);
      }
      let dx = dxs;
      let dy = dys;
      // Shift keeps to one axis (decided before snapping, so snapping can't flip it).
      const axis = ev.shiftKey ? (Math.abs(dx) > Math.abs(dy) ? "x" : "y") : null;
      if (axis === "x") dy = 0;
      if (axis === "y") dx = 0;
      if (!noSnap(ev)) {
        const mode: SnapMode = { ...MOVE, x: axis === "y" ? [] : MOVE.x, y: axis === "x" ? [] : MOVE.y };
        const s = snapBox({ ...r0, x: r0.x + dx, y: r0.y + dy }, scene, mode, ev.altKey);
        dx += s.dx;
        dy += s.dy;
        useOverlay.getState().set({ snap: s.draw });
      } else useOverlay.getState().set({ snap: null });
      doc.transact(() => {
        for (const s of starts) {
          const wx = dx / s.scale;
          const wy = dy / s.scale;
          if (s.frame) updateFrame(doc, s.id, { x: s.x0 + wx, y: s.y0 + wy }, LOCAL);
          else if (s.m && s.c) {
            // Moved in the terms of its constraints: pinned right stays pinned right, centered stays centered.
            writeGeometry([s.id], placeStyles(s.c, { ...s.m.box, x: s.x0 + wx, y: s.y0 + wy }, s.m.parent, false));
          }
        }
      }, LOCAL);
      if (layers) {
        into = newParentAt(ev.clientX, ev.clientY, ids, from);
        useOverlay.getState().set({ dropTarget: into ?? null });
      }
    },
    () => {
      // Free layers dropped on the empty canvas just moved.
      if (!layers || into === undefined || (onCanvas && into === null)) return;
      try {
        reparentFree(ids, into);
      } catch (err) {
        useEditor.getState().notify((err as Error).message);
      }
    },
  );
}

/**
 * Where free layers dragged to a point would go: another container under the pointer (one that
 * places layers freely, not auto layout), null for the empty canvas, or undefined to stay put.
 */
function newParentAt(cx: number, cy: number, ids: string[], from: string | null): string | null | undefined {
  const moving = ids.map((id) => elementFor(id)).filter((el): el is HTMLElement => !!el);
  let under: string | null = null;
  let overFrame = false;
  for (const host of hostsAt(cx, cy)) {
    overFrame = true;
    const el = (host.shadowRoot?.elementsFromPoint(cx, cy) ?? []).find(
      (el) => el.hasAttribute("data-id") && !moving.some((m) => m.contains(el)),
    );
    if (el) {
      under = el.getAttribute("data-id");
      break;
    }
  }
  if (!under) return overFrame ? undefined : null;
  let target = containerOf(under);
  // Not into an instance (it would be reset), a locked layer or auto layout.
  while (target && (instanceRootOf(doc, target) || isLocked(target))) target = containerOf(parentOf(getNode(doc, target)!));
  // Only into what holds layers: frames, containers with layers in them, layers named as frames (not a plain rectangle).
  while (target && !holdsLayers(target)) target = containerOf(parentOf(getNode(doc, target)!));
  if (!target || target === from) return undefined;
  const tEl = elementFor(target);
  if (!tEl || /flex|grid/.test(getComputedStyle(tEl).display)) return undefined;
  return target;
}

const holdsLayers = (id: string) => {
  const n = getNode(doc, id)!;
  if (isFree(n)) return false;
  return isBoard(n) || elementChildren(id).length > 0 || /^frame\b/i.test(attrsOf(n)?.get("data-name") ?? "");
};

/** Move layers placed freely into `parent` (null: onto the canvas itself) without moving them on screen. */
function reparentFree(ids: string[], parent: string | null) {
  const vr = viewportEl().getBoundingClientRect();
  const boxes = ids.map((id) => {
    const el = elementFor(id)!;
    const k = scaleOf(el);
    const r = el.getBoundingClientRect();
    // The layout box (a turned layer's bounding box is bigger): centered on the same point.
    const w = el.offsetWidth * k;
    const h = el.offsetHeight * k;
    return {
      id,
      x: r.left + r.width / 2 - w / 2 - vr.left,
      y: r.top + r.height / 2 - h / 2 - vr.top,
      W: el.offsetWidth,
      H: el.offsetHeight,
    };
  });
  doc.transact(() => {
    const target = parent;
    if (!target) {
      // Out on the canvas: each one by itself, where it is now, the size it is now.
      freeLayers(
        doc,
        boxes.map((b) => {
          const w = toWorld(b.x, b.y);
          return { id: b.id, x: w.x, y: w.y };
        }),
        useEditor.getState().page ?? undefined,
        LOCAL,
      );
      for (const b of boxes) {
        const sized = !!styleOf(getNode(doc, b.id)!)?.get("height");
        setStyles(doc, [b.id], { width: px(b.W), ...(sized ? { height: px(b.H) } : {}) }, LOCAL);
      }
      return;
    }
    moveNodes(doc, ids, target, undefined, LOCAL);
    for (const b of boxes) {
      const spot = spotIn(target, b);
      if (!spot.absolute) continue;
      setStyles(
        doc,
        [b.id],
        {
          position: "absolute",
          left: px(spot.absolute.left),
          top: px(spot.absolute.top),
          right: null,
          bottom: null,
          width: px(b.W),
          height: px(b.H),
        },
        LOCAL,
      );
    }
  }, LOCAL);
}

function startReorder(e: ReactPointerEvent, ids0: string[], copy: boolean) {
  let ids = ids0;
  let moving = new Set(ids);
  const isMoving = (id: string) => chainOf(id).some((a) => moving.has(a));
  let drop: ReturnType<typeof dropAt> = null;
  let started = false;
  const start = () => {
    started = true;
    if (copy) {
      ids = copiesOf(ids);
      moving = new Set(ids);
    }
    for (const id of ids) elementFor(id)?.classList.add("forma-dragging");
  };
  track(
    e,
    (_dx, _dy, ev) => {
      if (!started) start();
      setGesture("is-dragging", true);
      drop = dropAt(ev.clientX, ev.clientY, moving, isMoving);
      useOverlay.getState().set({ insertion: drop?.line ?? null, dropTarget: drop?.parent ?? null });
    },
    () => {
      setGesture("is-dragging", false);
      for (const id of ids) elementFor(id)?.classList.remove("forma-dragging");
      if (!drop) return;
      try {
        moveNodes(doc, ids, drop.parent, drop.index, LOCAL, { insertionPoint: true });
      } catch (err) {
        useEditor.getState().notify((err as Error).message);
      }
    },
  );
}

// ---------- resize ----------

export type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
export const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

export function startResize(e: ReactPointerEvent, id: string, handle: Handle) {
  const n = getNode(doc, id);
  const el = elementFor(id);
  if (!n || !el) return;
  const vr = viewportEl().getBoundingClientRect();
  const frame = isFrame(n);
  const abs = !frame && isAbsoluteEl(el);
  const scale = scaleOf(el);
  const r0 = rectOf(el, vr);
  const m0 = abs ? measure(id) : null;
  const c0 = abs ? constraintsOf(id) : null;
  const style0 = styleOf(n)!;
  // A locked aspect ratio (aspect-ratio and no height) sizes the height from the width.
  const ratioLocked = !frame && !!style0.get("aspect-ratio") && style0.get("aspect-ratio") !== "auto" && !style0.get("height");
  const f0 = frame ? frameInfo(doc, id) : null;
  const horiz = handle.includes("e") || handle.includes("w");
  const vert = handle.includes("n") || handle.includes("s");
  const scene = sceneFor([id]);

  track(e, (dxs, dys, ev) => {
    // New rect in screen space.
    let x = r0.x,
      y = r0.y,
      w = r0.w,
      h = r0.h;
    if (handle.includes("e")) w = r0.w + dxs;
    if (handle.includes("w")) {
      x = r0.x + dxs;
      w = r0.w - dxs;
    }
    if (handle.includes("s")) h = r0.h + dys;
    if (handle.includes("n")) {
      y = r0.y + dys;
      h = r0.h - dys;
    }
    if (ev.shiftKey && horiz && vert && r0.w && r0.h) {
      const ratio = r0.w / r0.h;
      if (Math.abs(w / r0.w) > Math.abs(h / r0.h)) {
        const nh = w / ratio;
        if (handle.includes("n")) y += h - nh;
        h = nh;
      } else {
        const nw = h * ratio;
        if (handle.includes("w")) x += w - nw;
        w = nw;
      }
    }
    if (!noSnap(ev) && !ev.shiftKey) {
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
    const W = Math.max(1, w / scale);
    const H = Math.max(1, h / scale);
    const ox = (x - r0.x) / scale; // how far the left/top edge moved, in CSS px
    const oy = (y - r0.y) / scale;

    if (frame && f0) {
      updateFrame(
        doc,
        id,
        {
          ...(horiz ? { width: W, x: f0.x + (handle.includes("w") ? ox : 0) } : {}),
          ...(vert ? { height: H, y: f0.y + (handle.includes("n") ? oy : 0) } : {}),
        },
        LOCAL,
      );
      return;
    }
    const ratio = r0.w && r0.h ? r0.w / r0.h : 1;
    // With the ratio locked only the width is written; a height-only drag sets the width that gives that height.
    const sizeW = ratioLocked ? (horiz ? W : H * ratio) : W;
    if (abs && m0 && c0) {
      const box = {
        x: m0.box.x + (handle.includes("w") ? ox : 0),
        y: m0.box.y + (handle.includes("n") ? oy : 0),
        w: horiz || ratioLocked ? sizeW : m0.box.w,
        h: vert ? H : m0.box.h,
      };
      const out = placeStyles(c0, box, m0.parent, { w: horiz || ratioLocked, h: vert && !ratioLocked });
      if (ratioLocked) delete out.height;
      writeGeometry([id], out);
      return;
    }
    const styles: Record<string, string | null> = {};
    if (horiz || ratioLocked) styles.width = px(sizeW);
    if (vert && !ratioLocked) styles.height = px(H);
    if ((horiz || ratioLocked) && !abs) styles.flex = null; // a fixed width overrides "fill"
    writeGeometry([id], styles);
  });
}

// ---------- marquee ----------

/** Drag-select. `scope` = a frame to select inside of, or null for frames on the canvas. */
export function startMarquee(e: ReactPointerEvent, scope: string | null, additive: boolean) {
  const { select, selection } = useEditor.getState();
  const base = additive ? selection : [];
  const start = clientToViewport(e.clientX, e.clientY);
  // On the canvas: frames, from the frames' index (in canvas coordinates; frames out of view aren't measured).
  // In a frame: its layers, measured once at the start.
  let hitsAt: (m: Rect) => string[];
  if (scope) {
    const vr = viewportEl().getBoundingClientRect();
    const candidates = elementChildren(scope).filter((id) => !isLocked(id) && !isHidden(id));
    const rects = new Map(candidates.map((id) => [id, layerRect(id, vr)] as const));
    hitsAt = (m) =>
      candidates.filter((id) => {
        const r = rects.get(id);
        return r && intersects(m, r);
      });
  } else {
    const frames = currentFrames().filter((id) => !isLocked(id));
    hitsAt = (m) => {
      const hit = new Set(framesIn(toWorldRect(m), true));
      return frames.filter((id) => hit.has(id));
    };
  }
  let last: string[] | null = null;

  track(
    e,
    (dx, dy) => {
      const m = { x: Math.min(start.x, start.x + dx), y: Math.min(start.y, start.y + dy), w: Math.abs(dx), h: Math.abs(dy) };
      useOverlay.getState().set({ marquee: m });
      const hits = hitsAt(m);
      // Selecting re-renders whatever shows the selection: only when what's inside changes.
      if (last && hits.length === last.length && hits.every((id, i) => id === last![i])) return;
      last = hits;
      select([...base, ...hits]);
    },
    (moved) => {
      if (!moved && !additive) select(scope ? [scope] : []);
    },
  );
}

// ---------- create ----------

const DEFAULTS = {
  frame: { name: "Frame", w: 400, h: 300, background: "#ffffff", extra: "" },
  rect: { name: "Rectangle", w: 120, h: 120, background: "#d9d9d9", extra: "" },
  ellipse: { name: "Ellipse", w: 120, h: 120, background: "#d9d9d9", extra: ` data-shape="ellipse"` },
};

/** Drag (or click) with the frame / rectangle / ellipse tool. Shift draws a square or circle. */
export function startDrawShape(e: ReactPointerEvent, kind: "frame" | "rect" | "ellipse", hit: string | null) {
  const container = containerOf(hit);
  const snapper = drawSnapper(container);
  const start = snapper.point(clientToViewport(e.clientX, e.clientY), e);
  let last: Rect | null = null;
  track(
    e,
    (_dx, _dy, ev) => {
      last = snapper.box(start, clientToViewport(ev.clientX, ev.clientY), ev);
      useOverlay.getState().set({ draft: last });
    },
    (moved) => {
      const d = DEFAULTS[kind];
      const zoom = useEditor.getState().camera.zoom;
      const screen = moved && last ? last : { x: start.x, y: start.y, w: d.w * zoom, h: d.h * zoom };
      const style = `background: ${d.background}${kind === "ellipse" ? "; border-radius: 50%" : ""}`;
      const W = Math.max(1, Math.round(screen.w / zoom));
      const H = Math.max(1, Math.round(screen.h / zoom));
      const id = placeLayer(
        screen,
        container,
        (size) => `<div data-name="${d.name}"${d.extra} style="${size}; ${style}; flex-shrink: 0"></div>`,
        // On the empty canvas the frame tool makes a frame; a rectangle or an ellipse is itself.
        kind === "frame"
          ? { frame: { name: d.name, background: d.background } }
          : { free: `<div data-name="${d.name}"${d.extra} style="width: ${W}px; height: ${H}px; ${style}"></div>` },
      );
      finishCreate(id);
    },
  );
}

/** Drag with the polygon or star tool (Shift: as wide as tall). A click makes a 100×100 one. */
export function startDrawPolygon(e: ReactPointerEvent, kind: "polygon" | "star", hit: string | null) {
  const container = containerOf(hit);
  const snapper = drawSnapper(container);
  const start = snapper.point(clientToViewport(e.clientX, e.clientY), e);
  let last: Rect | null = null;
  track(
    e,
    (_dx, _dy, ev) => {
      last = snapper.box(start, clientToViewport(ev.clientX, ev.clientY), ev);
      useOverlay.getState().set({ draft: last });
    },
    (moved) => {
      const zoom = useEditor.getState().camera.zoom;
      const screen = moved && last ? last : { x: start.x, y: start.y, w: 100 * zoom, h: 100 * zoom };
      const { w, h } = screen;
      const W = Math.max(2, Math.round(w / zoom)),
        H = Math.max(2, Math.round(h / zoom));
      const path = kind === "polygon" ? polygonPath(W, H, 3) : starPath(W, H, 5, 0.38);
      const attrs: Record<string, string> = kind === "polygon" ? { "data-sides": "3" } : { "data-points": "5", "data-ratio": "0.38" };
      const html = (size: string) => {
        const pos = /position: absolute; left: (-?[\d.]+)px; top: (-?[\d.]+)px/.exec(size);
        return vectorHTML({ kind, d: serializePath(path), w: W, h: H, attrs, ...(pos ? { x: Number(pos[1]), y: Number(pos[2]) } : {}) });
      };
      const id = placeLayer(screen, container, html, { free: vectorHTML({ kind, d: serializePath(path), w: W, h: H, attrs }) });
      finishCreate(id);
    },
  );
}

/** Drag with the line or arrow tool. Shift keeps the angle to steps of 45°. */
export function startDrawLine(e: ReactPointerEvent, kind: "line" | "arrow", hit: string | null) {
  const container = containerOf(hit);
  const snapper = drawSnapper(container);
  const start = snapper.point(clientToViewport(e.clientX, e.clientY), e);
  let last: Pt | null = null;
  const endOf = (ev: PointerEvent) => {
    const p = clientToViewport(ev.clientX, ev.clientY);
    if (!ev.shiftKey) return snapper.point(p, ev);
    useOverlay.getState().set({ snap: null });
    return snapAngle(start, p, 45);
  };
  track(
    e,
    (_dx, _dy, ev) => {
      const p = endOf(ev);
      last = p;
      useOverlay.getState().set({ draftLine: { x1: start.x, y1: start.y, x2: p.x, y2: p.y, arrow: kind === "arrow" } });
    },
    (moved) => {
      const end = moved && last ? last : { x: start.x + 160 * useEditor.getState().camera.zoom, y: start.y };
      const heads = kind === "arrow" ? "end" : "none";
      const vr = viewportEl().getBoundingClientRect();
      let id: string | null = null;
      if (!container) {
        // On the empty canvas: the line by itself, placed from its top-left corner.
        const a = toWorld(start.x, start.y);
        const b = toWorld(end.x, end.y);
        const x0 = Math.round(Math.min(a.x, b.x));
        const y0 = Math.round(Math.min(a.y, b.y));
        id =
          createFree(
            doc,
            {
              html: lineHTML({ heads, a: { x: a.x - x0, y: a.y - y0 }, b: { x: b.x - x0, y: b.y - y0 }, color: canvasInk() }),
              x: x0,
              y: y0,
              page: useEditor.getState().page ?? undefined,
            },
            LOCAL,
          ).ids[0] ?? null;
      } else {
        const spot = spotIn(container, start);
        if (spot.index !== undefined) {
          // In auto layout: a horizontal line in the flow (a divider), as long as the drag.
          const length = Math.max(8, Math.round(Math.hypot(end.x - start.x, end.y - start.y) / spot.scale));
          id = pasteHTML(doc, lineHTML({ heads, length }), { parentId: container, index: spot.index }, LOCAL).ids[0] ?? null;
        } else {
          const cEl = elementFor(container)!;
          const cr = cEl.getBoundingClientRect();
          const cs = getComputedStyle(cEl);
          const toParent = (p: { x: number; y: number }) => ({
            x: (p.x + vr.left - cr.left) / spot.scale - (parseFloat(cs.borderLeftWidth) || 0),
            y: (p.y + vr.top - cr.top) / spot.scale - (parseFloat(cs.borderTopWidth) || 0),
          });
          id = pasteHTML(doc, lineHTML({ heads, a: toParent(start), b: toParent(end) }), { parentId: container }, LOCAL).ids[0] ?? null;
        }
      }
      finishCreate(id);
    },
  );
}

const snapAngle = (from: { x: number; y: number }, to: { x: number; y: number }, step: number) => {
  const len = Math.hypot(to.x - from.x, to.y - from.y);
  const angle = Math.round(Math.atan2(to.y - from.y, to.x - from.x) / ((step * Math.PI) / 180)) * ((step * Math.PI) / 180);
  return { x: from.x + len * Math.cos(angle), y: from.y + len * Math.sin(angle) };
};

/** Drag one end of a selected line; the other end stays. Shift keeps the angle to steps of 15°. */
export function startEndpointDrag(e: ReactPointerEvent, id: string, which: "start" | "end") {
  const el = elementFor(id);
  const parent = el?.offsetParent as HTMLElement | null;
  const ends = lineEndsOnScreen(id);
  if (!el || !parent || !ends) return;
  const pr = parent.getBoundingClientRect();
  const k = scaleOf(parent);
  const pcs = getComputedStyle(parent);
  const toParent = (x: number, y: number) => ({
    x: (x - pr.left) / k - (parseFloat(pcs.borderLeftWidth) || 0),
    y: (y - pr.top) / k - (parseFloat(pcs.borderTopWidth) || 0),
  });
  const fixed = which === "start" ? toParent(ends.b.x, ends.b.y) : toParent(ends.a.x, ends.a.y);
  const sw = parseFloat(getComputedStyle(el).strokeWidth) || el.offsetHeight || 2;
  // The end snaps like a point (not to the line itself).
  const scene = snapScene(parentOf(getNode(doc, id)!), [id]);
  const vr = viewportEl().getBoundingClientRect();
  track(e, (_dx, _dy, ev) => {
    let p = toParent(ev.clientX, ev.clientY);
    if (ev.shiftKey) {
      p = snapAngle(fixed, p, 15);
      useOverlay.getState().set({ snap: null });
    } else if (!noSnap(ev)) {
      const s = snapBox({ x: ev.clientX - vr.left, y: ev.clientY - vr.top, w: 0, h: 0 }, scene, POINT);
      useOverlay.getState().set({ snap: s.draw });
      p = toParent(ev.clientX + s.dx, ev.clientY + s.dy);
    } else useOverlay.getState().set({ snap: null });
    const [a, b] = which === "start" ? [p, fixed] : [fixed, p];
    writeGeometry([id], { ...lineGeometry(a, b, sw), right: null, bottom: null, position: "absolute" });
  });
}

/**
 * Ink for a new text, line or drawing straight on the canvas: nothing sits behind it there, so it
 * contrasts with the canvas (light on a dark canvas). Undefined on a light canvas: the usual dark ink.
 */
export function canvasInk(): string | undefined {
  for (let el: Element | null = viewportEl(); el; el = el.parentElement) {
    const m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/.exec(getComputedStyle(el).backgroundColor);
    if (!m || (m[4] !== undefined && Number(m[4]) === 0)) continue;
    const [r, g, b] = [m[1], m[2], m[3]].map(Number);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128 ? "#f5f5f5" : undefined;
  }
  return undefined;
}

/** Click with the text tool. */
export function createTextAt(e: ReactPointerEvent, hit: string | null) {
  const p = clientToViewport(e.clientX, e.clientY);
  const id = placeLayer(
    { x: p.x, y: p.y, w: 0, h: 0 },
    containerOf(hit),
    (pos) => `<p data-name="Text" style="${pos ? `${pos}; ` : ""}font-size: 16px">Text</p>`,
    { free: `<p data-name="Text" style="font-size: 16px${canvasInk() ? `; color: ${canvasInk()}` : ""}">Text</p>` },
    { sized: false },
  );
  finishCreate(id, true);
}

/** Insert an uploaded image at a screen point (inside the layer under it, or on the canvas by itself). */
export function placeImage(
  src: string,
  natural: { w: number; h: number },
  client: { x: number; y: number },
  hit: string | null,
  name = "Image",
) {
  const p = clientToViewport(client.x, client.y);
  const zoom = useEditor.getState().camera.zoom;
  const w = Math.min(natural.w, 480);
  const h = Math.round((natural.h / natural.w) * w);
  const id = placeLayer(
    { x: p.x, y: p.y, w: w * zoom, h: h * zoom },
    containerOf(hit),
    (size) => `<img data-name="${name}" src="${src}" alt="" style="${size}; object-fit: cover; flex-shrink: 0">`,
    { free: `<img data-name="${name}" src="${src}" alt="" style="width: ${w}px; height: ${h}px; object-fit: cover">` },
  );
  finishCreate(id);
}

function finishCreate(id: string | null, edit = false) {
  const { select, setTool } = useEditor.getState();
  setTool("move");
  if (!id) return;
  select(id);
  undoManager.stopCapturing();
  if (edit) requestAnimationFrame(() => startTextEdit(id));
}

/**
 * Put a new layer at a screen rect: into `container` (in flow for auto layout, absolutely positioned
 * otherwise), or on the empty canvas: the layer by itself (`free`), or a new frame (`frame`, the frame tool).
 * Returns the id of the layer to select.
 */
function placeLayer(
  screen: Rect,
  container: string | null,
  html: (size: string) => string,
  onCanvas: { free: string } | { frame: { name: string; background: string } },
  opts: { sized?: boolean } = {},
): string | null {
  const sized = opts.sized !== false;
  if (!container) {
    const w = toWorld(screen.x, screen.y);
    const page = useEditor.getState().page ?? undefined;
    if ("free" in onCanvas) return createFree(doc, { html: onCanvas.free, x: w.x, y: w.y, page }, LOCAL).ids[0] ?? null;
    const zoom = useEditor.getState().camera.zoom;
    return createFrame(
      doc,
      {
        name: onCanvas.frame.name,
        html: "",
        x: w.x,
        y: w.y,
        width: Math.max(1, Math.round(screen.w / zoom)),
        ...(sized ? { height: Math.max(1, Math.round(screen.h / zoom)) } : {}),
        background: onCanvas.frame.background,
        page,
      },
      LOCAL,
    ).ids[0];
  }

  const spot = spotIn(container, screen);
  const W = Math.round(screen.w / spot.scale);
  const H = Math.round(screen.h / spot.scale);
  const size = sized ? `width: ${W}px; height: ${H}px` : "";
  if (!spot.absolute) return pasteHTML(doc, html(size), { parentId: container, index: spot.index }, LOCAL).ids[0] ?? null;
  const pos = `position: absolute; left: ${spot.absolute.left}px; top: ${spot.absolute.top}px${size ? `; ${size}` : ""}`;
  return pasteHTML(doc, html(pos), { parentId: container }, LOCAL).ids[0] ?? null;
}

type Spot = { index?: number; absolute?: { left: number; top: number }; scale: number };

/**
 * Where something dropped at a screen point goes inside `container`: an
 * index in its flow (auto layout / grid), or left/top for free placement
 * (the container becomes position: relative if it was static).
 */
export function spotIn(container: string, screen: { x: number; y: number }): Spot {
  const cEl = elementFor(container)!;
  const scale = scaleOf(cEl);
  const cs = getComputedStyle(cEl);
  const vr = viewportEl().getBoundingClientRect();
  if (cs.display.includes("flex") || cs.display.includes("grid")) {
    const axis = layoutAxis(cEl);
    const kids = elementChildren(container);
    let index = kids.length;
    for (let i = 0; i < kids.length; i++) {
      const r = layerRect(kids[i], vr);
      if (!r) continue;
      if (axis === "x" ? screen.x < r.x + r.w / 2 : screen.y < r.y + r.h / 2) {
        index = i;
        break;
      }
    }
    const order = (getNode(doc, container)!.get("children") as { toArray(): string[] }).toArray();
    return { index: index < kids.length ? order.indexOf(kids[index]) : order.length, scale };
  }
  const cr = cEl.getBoundingClientRect();
  const left = Math.round((screen.x + vr.left - cr.left) / scale - (parseFloat(cs.borderLeftWidth) || 0));
  const top = Math.round((screen.y + vr.top - cr.top) / scale - (parseFloat(cs.borderTopWidth) || 0));
  if (cs.position === "static") setStyles(doc, [container], { position: "relative" }, LOCAL);
  return { absolute: { left, top }, scale };
}

/** Drop a component instance at a screen point (into the layer under it, or a new frame). */
export function placeInstance(mainId: string, client: { x: number; y: number }, hit: string | null) {
  const p = clientToViewport(client.x, client.y);
  let container = containerOf(hit);
  // Not inside another instance (it would never update): use the container around that instance.
  const around = container ? instanceRootOf(doc, container) : undefined;
  if (around) container = containerOf(parentOf(getNode(doc, around)!));
  if (container && wouldNest(doc, container, mainId)) container = null; // can't nest a component in itself
  const el = elementFor(mainId);
  let id: string | null = null;
  doc.transact(() => {
    if (!container) {
      const w = toWorld(p.x, p.y);
      const {
        ids: [frame],
      } = createFrame(
        doc,
        {
          name: layerName(doc, mainId),
          html: "",
          x: w.x,
          y: w.y,
          width: Math.max(1, Math.round(el?.offsetWidth ?? 320)),
          background: "transparent",
          page: useEditor.getState().page ?? undefined,
        },
        LOCAL,
      );
      container = frame;
      id = createInstance(doc, mainId, frame, undefined, LOCAL, { style: PLACE_IN_FLOW }).ids[0];
      return;
    }
    const spot = spotIn(container, p);
    const style = spot.absolute
      ? { ...PLACE_IN_FLOW, position: "absolute", left: `${spot.absolute.left}px`, top: `${spot.absolute.top}px` }
      : PLACE_IN_FLOW;
    id = createInstance(doc, mainId, container, spot.index, LOCAL, { style }).ids[0];
  }, LOCAL);
  finishCreate(id);
}

/**
 * Click-to-insert an instance (no drop point): never on top of existing
 * layers. Into the selected container (end of its auto layout, or below its
 * content), else beside the selected layer, else as a new frame next to the
 * page's frames. Selecting the main component itself puts the copy beside it.
 */
export function insertInstance(mainId: string) {
  const sel = useEditor.getState().selection.find((id) => getNode(doc, id)) ?? null;
  // A parent can't take the instance when it's (inside) the main itself or inside an instance.
  const blocked = (id: string) => wouldNest(doc, id, mainId) || !!instanceRootOf(doc, id);
  let parent: string | null = null;
  let beside: string | null = null;
  if (sel && isContainerId(sel) && !blocked(sel)) parent = sel;
  else if (sel) {
    beside = sel;
    parent = isFrame(getNode(doc, sel)) ? null : parentOf(getNode(doc, sel)!);
    while (parent && blocked(parent)) {
      beside = parent;
      parent = isFrame(getNode(doc, parent)) ? null : parentOf(getNode(doc, parent)!);
    }
  }
  const main = elementFor(mainId);
  let id: string | null = null;
  doc.transact(() => {
    if (!parent) {
      // A new frame, placed after the page's frames (never over them).
      const {
        ids: [frame],
      } = createFrame(
        doc,
        {
          name: layerName(doc, mainId),
          html: "",
          width: Math.max(1, Math.round(main?.offsetWidth ?? 320)),
          background: "transparent",
          page: useEditor.getState().page ?? undefined,
        },
        LOCAL,
      );
      id = createInstance(doc, mainId, frame, undefined, LOCAL, { style: PLACE_IN_FLOW }).ids[0];
      return;
    }
    const pEl = elementFor(parent);
    const cs = pEl ? getComputedStyle(pEl) : null;
    const order = (getNode(doc, parent)!.get("children") as { toArray(): string[] }).toArray();
    const index = beside ? order.indexOf(beside) + 1 : order.length;
    if (cs && (cs.display.includes("flex") || cs.display.includes("grid"))) {
      id = createInstance(doc, mainId, parent, index, LOCAL, { style: PLACE_IN_FLOW }).ids[0];
      return;
    }
    // Free layout: to the right of the layer beside it, or below the container's content.
    const bEl = beside ? elementFor(beside) : null;
    let left = 16;
    let top = 16;
    if (bEl) {
      left = bEl.offsetLeft + bEl.offsetWidth + 24;
      top = bEl.offsetTop;
    } else if (pEl) {
      const kids = [...pEl.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c.offsetParent === pEl);
      if (kids.length) top = Math.max(...kids.map((k) => k.offsetTop + k.offsetHeight)) + 16;
    }
    if (cs?.position === "static") setStyles(doc, [parent], { position: "relative" }, LOCAL);
    id = createInstance(doc, mainId, parent, index, LOCAL, {
      style: { ...PLACE_IN_FLOW, position: "absolute", left: `${Math.round(left)}px`, top: `${Math.round(top)}px` },
    }).ids[0];
  }, LOCAL);
  finishCreate(id);
  requestAnimationFrame(() => revealSelection());
}

const isContainerId = (id: string) => containerOf(id) === id;

/** Drop HTML (an icon, an image) at a screen point. */
export function placeHTMLAt(html: string, client: { x: number; y: number }, hit: string | null, name: string) {
  const p = clientToViewport(client.x, client.y);
  // Placement goes in front of the element's own styles (one style attribute, not two).
  const place = (pos: string) =>
    !pos
      ? html
      : /^<\w+[^>]*\sstyle="/.test(html)
        ? html.replace(/(^<\w+[^>]*\sstyle=")/, `$1${pos}; `)
        : html.replace(/^<(\w+)/, `<$1 style="${pos}"`);
  // On the canvas by itself it goes by the name it was picked by.
  const named = /^<\w+[^>]*\sdata-name=/.test(html) ? html : html.replace(/^<(\w+)/, `<$1 data-name="${name.replace(/[&"<]/g, "")}"`);
  const ink = canvasInk();
  const free = !ink
    ? named
    : /^<\w+[^>]*\sstyle="/.test(named)
      ? named.replace(/(^<\w+[^>]*\sstyle=")/, `$1color: ${ink}; `)
      : named.replace(/^<(\w+)/, `<$1 style="color: ${ink}"`);
  const id = placeLayer({ x: p.x, y: p.y, w: 0, h: 0 }, containerOf(hit), place, { free }, { sized: false });
  finishCreate(id);
}

/** Placement styles reset on new instances, so they flow in their new parent. */
const PLACE_IN_FLOW: Record<string, string | null> = { position: null, left: null, top: null, right: null, bottom: null, margin: null };

export { frameHosts };
