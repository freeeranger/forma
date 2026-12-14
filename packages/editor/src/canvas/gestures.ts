/**
 * Pointer gestures on the canvas.
 *
 *  - pan:     space / middle mouse / hand tool, or scroll
 *  - move:    frames and absolute layers move freely (with snapping);
 *             layers in normal flow / auto layout are reordered or moved
 *             into other containers (drop indicator)
 *  - resize:  handles; Shift keeps the aspect ratio; snapping on moving edges
 *  - marquee: drag on empty canvas selects frames; inside a frame, its layers
 *  - create:  frame / rectangle / text / image tools
 */
import type { PointerEvent as ReactPointerEvent } from "react";
import {
  createFrame,
  createInstance,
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
} from "@design/core";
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
  snapRect,
  snapTargets,
  toWorld,
  toWorldRect,
  unionRect,
  viewportEl,
} from "./geometry";
import { elementFor, frameHosts } from "./renderer";
import { framesIn } from "./frameGeometry";
import { chainOf, elementChildren, isHidden, isLocked, topLevelOnly } from "./selection";
import { startTextEdit } from "./textEdit";
import { currentFrames } from "../state/page";
import { revealSelection } from "../commands/editing";
import { setGesture } from "./shield";
import { lineGeometry, lineHTML, polygonPath, serializePath, starPath, vectorHTML } from "@design/core";
import { lineEndsOnScreen } from "./selection";
import { constraintsOf, measure, placeStyles } from "./constraints";
import { writeGeometry } from "../state/styleTarget";

const THRESHOLD = 3;
type Point = { clientX: number; clientY: number };

export function track(
  e: Point,
  onMove: (dx: number, dy: number, ev: PointerEvent) => void,
  onEnd?: (moved: boolean, ev: PointerEvent) => void,
) {
  const sx = e.clientX;
  const sy = e.clientY;
  let moved = false;
  const move = (ev: PointerEvent) => {
    // The canvas doesn't see the pointer under a drag's shield (shield.ts): share it from here.
    const p = clientToViewport(ev.clientX, ev.clientY);
    sendPresence(toWorld(p.x, p.y));
    if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < THRESHOLD) return;
    moved = true;
    onMove(ev.clientX - sx, ev.clientY - sy, ev);
  };
  const up = (ev: PointerEvent) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    undoManager.stopCapturing(); // one gesture = one undo step
    useOverlay.getState().clear();
    onEnd?.(moved, ev);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

const px = (n: number) => `${Math.round(n)}px`;
const noSnap = (ev: PointerEvent) => ev.ctrlKey || ev.metaKey;

// ---------- pan ----------

export function startPan(e: ReactPointerEvent) {
  const { camera, setCamera } = useEditor.getState();
  track(
    e,
    (dx, dy) => {
      setGesture("is-panning", true);
      setCamera({ ...camera, x: camera.x + dx, y: camera.y + dy });
    },
    () => setGesture("is-panning", false),
  );
}

// ---------- move ----------

export function startMove(e: ReactPointerEvent, selection: string[]) {
  const ids = topLevelOnly(selection.filter((id) => getNode(doc, id) && !isLocked(id)));
  if (!ids.length) return;
  const free = ids.filter((id) => isFrame(getNode(doc, id)) || (elementFor(id) && isAbsoluteEl(elementFor(id)!)));
  if (free.length === ids.length) return startFreeMove(e, ids);
  // Anything in normal flow: drag to reorder / reparent.
  return startReorder(
    e,
    ids.filter((id) => !free.includes(id)),
  );
}

function startFreeMove(e: ReactPointerEvent, ids: string[]) {
  const vr = viewportEl().getBoundingClientRect();
  const r0 = unionRect(ids.map((id) => layerRect(id, vr)).filter((r): r is Rect => !!r));
  if (!r0) return;
  const targets = snapTargets(ids);
  const starts = ids.map((id) => {
    const n = getNode(doc, id)!;
    if (isFrame(n)) {
      const f = frameInfo(doc, id);
      return { id, frame: true, x0: f.x, y0: f.y, m: null, c: null, scale: useEditor.getState().camera.zoom };
    }
    const m = measure(id);
    return { id, frame: false, x0: m?.box.x ?? 0, y0: m?.box.y ?? 0, m, c: constraintsOf(id), scale: scaleOf(elementFor(id)!) };
  });

  track(e, (dxs, dys, ev) => {
    let dx = dxs;
    let dy = dys;
    if (!noSnap(ev)) {
      const s = snapRect({ ...r0, x: r0.x + dx, y: r0.y + dy }, targets);
      dx += s.dx;
      dy += s.dy;
      useOverlay.getState().set({ guides: s.guides });
    } else useOverlay.getState().set({ guides: [] });
    if (ev.shiftKey) {
      if (Math.abs(dx) > Math.abs(dy)) dy = 0;
      else dx = 0;
    }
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
  });
}

function startReorder(e: ReactPointerEvent, ids: string[]) {
  const moving = new Set(ids);
  const isMoving = (id: string) => chainOf(id).some((a) => moving.has(a));
  let drop: ReturnType<typeof dropAt> = null;
  for (const id of ids) elementFor(id)?.classList.add("design-dragging");
  track(
    e,
    (_dx, _dy, ev) => {
      setGesture("is-dragging", true);
      drop = dropAt(ev.clientX, ev.clientY, moving, isMoving);
      useOverlay.getState().set({ insertion: drop?.line ?? null, dropTarget: drop?.parent ?? null });
    },
    () => {
      setGesture("is-dragging", false);
      for (const id of ids) elementFor(id)?.classList.remove("design-dragging");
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
  const targets = snapTargets([id]);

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
      const s = snapRect({ x, y, w, h }, targets, {
        x: handle.includes("e") ? ["r"] : handle.includes("w") ? ["l"] : [],
        y: handle.includes("s") ? ["b"] : handle.includes("n") ? ["t"] : [],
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
      useOverlay.getState().set({ guides: s.guides });
    }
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
  const start = clientToViewport(e.clientX, e.clientY);
  const container = containerOf(hit);
  track(
    e,
    (dx, dy) => {
      useOverlay.getState().set({
        draft: { x: Math.min(start.x, start.x + dx), y: Math.min(start.y, start.y + dy), w: Math.abs(dx), h: Math.abs(dy) },
      });
    },
    (moved, ev) => {
      const end = clientToViewport(ev.clientX, ev.clientY);
      const d = DEFAULTS[kind];
      const zoom = useEditor.getState().camera.zoom;
      const screen = moved
        ? { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), w: Math.abs(end.x - start.x), h: Math.abs(end.y - start.y) }
        : { x: start.x, y: start.y, w: d.w * zoom, h: d.h * zoom };
      if (moved && ev.shiftKey) {
        const side = Math.max(screen.w, screen.h);
        if (end.x < start.x) screen.x = start.x - side;
        if (end.y < start.y) screen.y = start.y - side;
        screen.w = screen.h = side;
      }
      const style = `background: ${d.background}${kind === "ellipse" ? "; border-radius: 50%" : ""}`;
      const W = Math.max(1, Math.round(screen.w / zoom));
      const H = Math.max(1, Math.round(screen.h / zoom));
      const id = placeLayer(
        screen,
        container,
        (size) => `<div data-name="${d.name}"${d.extra} style="${size}; ${style}; flex-shrink: 0"></div>`,
        // An ellipse on the empty canvas goes in a frame of its size (a frame is a rectangle).
        kind === "ellipse"
          ? {
              name: d.name,
              background: "transparent",
              width: W,
              html: `<div data-name="${d.name}"${d.extra} style="width: ${W}px; height: ${H}px; ${style}"></div>`,
            }
          : { name: d.name, background: d.background },
      );
      finishCreate(id);
    },
  );
}

/** Drag with the polygon or star tool (Shift: as wide as tall). A click makes a 100×100 one. */
export function startDrawPolygon(e: ReactPointerEvent, kind: "polygon" | "star", hit: string | null) {
  const start = clientToViewport(e.clientX, e.clientY);
  const container = containerOf(hit);
  track(
    e,
    (dx, dy, ev) => {
      let w = Math.abs(dx),
        h = Math.abs(dy);
      if (ev.shiftKey) w = h = Math.max(w, h);
      useOverlay.getState().set({ draft: { x: dx < 0 ? start.x - w : start.x, y: dy < 0 ? start.y - h : start.y, w, h } });
    },
    (moved, ev) => {
      const zoom = useEditor.getState().camera.zoom;
      const end = clientToViewport(ev.clientX, ev.clientY);
      let w = moved ? Math.abs(end.x - start.x) : 100 * zoom,
        h = moved ? Math.abs(end.y - start.y) : 100 * zoom;
      if (moved && ev.shiftKey) w = h = Math.max(w, h);
      const screen = { x: moved && end.x < start.x ? start.x - w : start.x, y: moved && end.y < start.y ? start.y - h : start.y, w, h };
      const W = Math.max(2, Math.round(w / zoom)),
        H = Math.max(2, Math.round(h / zoom));
      const path = kind === "polygon" ? polygonPath(W, H, 3) : starPath(W, H, 5, 0.38);
      const attrs: Record<string, string> = kind === "polygon" ? { "data-sides": "3" } : { "data-points": "5", "data-ratio": "0.38" };
      const html = (size: string) => {
        const pos = /position: absolute; left: (-?[\d.]+)px; top: (-?[\d.]+)px/.exec(size);
        return vectorHTML({ kind, d: serializePath(path), w: W, h: H, attrs, ...(pos ? { x: Number(pos[1]), y: Number(pos[2]) } : {}) });
      };
      const id = placeLayer(screen, container, html, {
        name: kind === "polygon" ? "Polygon" : "Star",
        background: "transparent",
        width: W,
        html: vectorHTML({ kind, d: serializePath(path), w: W, h: H, attrs }),
      });
      finishCreate(id);
    },
  );
}

/** Drag with the line or arrow tool. Shift keeps the angle to steps of 45°. */
export function startDrawLine(e: ReactPointerEvent, kind: "line" | "arrow", hit: string | null) {
  const start = clientToViewport(e.clientX, e.clientY);
  const container = containerOf(hit);
  const endOf = (ev: PointerEvent, moved: boolean) => {
    if (!moved) return { x: start.x + 160 * useEditor.getState().camera.zoom, y: start.y };
    const p = clientToViewport(ev.clientX, ev.clientY);
    return ev.shiftKey ? snapAngle(start, p, 45) : p;
  };
  track(
    e,
    (_dx, _dy, ev) => {
      const p = endOf(ev, true);
      useOverlay.getState().set({ draftLine: { x1: start.x, y1: start.y, x2: p.x, y2: p.y, arrow: kind === "arrow" } });
    },
    (moved, ev) => {
      const end = endOf(ev, moved);
      const heads = kind === "arrow" ? "end" : "none";
      const vr = viewportEl().getBoundingClientRect();
      let id: string | null = null;
      if (!container) {
        // On the empty canvas: a see-through frame around the line.
        const a = toWorld(start.x, start.y);
        const b = toWorld(end.x, end.y);
        const pad = 8;
        const x0 = Math.min(a.x, b.x) - pad;
        const y0 = Math.min(a.y, b.y) - pad;
        const {
          ids: [frame],
        } = createFrame(
          doc,
          {
            name: kind === "arrow" ? "Arrow" : "Line",
            html: lineHTML({ heads, a: { x: a.x - x0, y: a.y - y0 }, b: { x: b.x - x0, y: b.y - y0 } }),
            x: Math.round(x0),
            y: Math.round(y0),
            width: Math.max(1, Math.round(Math.abs(b.x - a.x) + pad * 2)),
            height: Math.max(1, Math.round(Math.abs(b.y - a.y) + pad * 2)),
            background: "transparent",
            page: useEditor.getState().page ?? undefined,
          },
          LOCAL,
        );
        setStyles(doc, [frame], { position: "relative" }, LOCAL);
        id = elementChildren(frame)[0] ?? frame;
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
  track(e, (_dx, _dy, ev) => {
    let p = toParent(ev.clientX, ev.clientY);
    if (ev.shiftKey) p = snapAngle(fixed, p, 15);
    const [a, b] = which === "start" ? [p, fixed] : [fixed, p];
    writeGeometry([id], { ...lineGeometry(a, b, sw), right: null, bottom: null, position: "absolute" });
  });
}

/** Click with the text tool. */
export function createTextAt(e: ReactPointerEvent, hit: string | null) {
  const p = clientToViewport(e.clientX, e.clientY);
  const id = placeLayer(
    { x: p.x, y: p.y, w: 0, h: 0 },
    containerOf(hit),
    (pos) => `<p data-name="Text" style="${pos ? `${pos}; ` : ""}font-size: 16px">Text</p>`,
    { name: "Text", background: "transparent", width: 240, html: `<p data-name="Text" style="font-size: 16px; padding: 4px 0">Text</p>` },
    { sized: false },
  );
  finishCreate(id, true);
}

/** Insert an uploaded image at a screen point (inside the layer under it, or as a new frame). */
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
    { name, background: "transparent", html: `<img data-name="${name}" src="${src}" alt="" style="width: 100%; height: auto">` },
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
 * Put a new layer at a screen rect: into `container` (in flow for auto
 * layout, absolutely positioned otherwise), or as a new frame on the canvas.
 * Returns the id of the layer to select.
 */
function placeLayer(
  screen: Rect,
  container: string | null,
  html: (size: string) => string,
  asFrame: { name: string; background: string; width?: number; html?: string },
  opts: { sized?: boolean } = {},
): string | null {
  const sized = opts.sized !== false;
  if (!container) {
    const w = toWorld(screen.x, screen.y);
    const zoom = useEditor.getState().camera.zoom;
    const {
      ids: [frame],
    } = createFrame(
      doc,
      {
        name: asFrame.name,
        html: asFrame.html ?? "",
        x: w.x,
        y: w.y,
        width: Math.max(1, Math.round(asFrame.width ?? screen.w / zoom)),
        ...(sized && !asFrame.html ? { height: Math.max(1, Math.round(screen.h / zoom)) } : {}),
        background: asFrame.background,
        page: useEditor.getState().page ?? undefined,
      },
      LOCAL,
    );
    if (!asFrame.html) return frame;
    return elementChildren(frame)[0] ?? frame;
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
  const id = placeLayer(
    { x: p.x, y: p.y, w: 0, h: 0 },
    containerOf(hit),
    place,
    { name, background: "transparent", width: 240, html },
    { sized: false },
  );
  finishCreate(id);
}

/** Placement styles reset on new instances, so they flow in their new parent. */
const PLACE_IN_FLOW: Record<string, string | null> = { position: null, left: null, top: null, right: null, bottom: null, margin: null };

export { frameHosts };
