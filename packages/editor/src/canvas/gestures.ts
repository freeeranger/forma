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
  createFrame, frameInfo, framesOf, getNode, isFrame, moveNodes, pasteHTML, setStyles, styleOf, updateFrame,
} from "@design/core";
import { doc, LOCAL, undoManager } from "../doc";
import { useEditor, useOverlay, type Rect } from "../state";
import {
  clientToViewport, containerOf, dropAt, intersects, isAbsoluteEl, layoutAxis, layerRect, rectOf, scaleOf,
  snapRect, snapTargets, toWorld, unionRect, viewportEl,
} from "./geometry";
import { elementFor, frameHosts } from "./renderer";
import { chainOf, elementChildren, isHidden, isLocked, topLevelOnly } from "./selection";
import { startTextEdit } from "./textEdit";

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
  document.body.classList.add("is-panning");
  track(e, (dx, dy) => setCamera({ ...camera, x: camera.x + dx, y: camera.y + dy }), () =>
    document.body.classList.remove("is-panning"),
  );
}

// ---------- move ----------

export function startMove(e: ReactPointerEvent, selection: string[]) {
  const ids = topLevelOnly(selection.filter((id) => getNode(doc, id) && !isLocked(id)));
  if (!ids.length) return;
  const free = ids.filter((id) => isFrame(getNode(doc, id)) || (elementFor(id) && isAbsoluteEl(elementFor(id)!)));
  if (free.length === ids.length) return startFreeMove(e, ids);
  // Anything in normal flow: drag to reorder / reparent.
  return startReorder(e, ids.filter((id) => !free.includes(id)));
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
      return { id, frame: true, x0: f.x, y0: f.y, fromRight: false, fromBottom: false, scale: useEditor.getState().camera.zoom };
    }
    const el = elementFor(id)!;
    const style = styleOf(n)!;
    const cs = getComputedStyle(el);
    const fromRight = style.has("right") && !style.has("left");
    const fromBottom = style.has("bottom") && !style.has("top");
    return {
      id, frame: false, fromRight, fromBottom, scale: scaleOf(el),
      x0: parseFloat(fromRight ? cs.right : cs.left) || 0,
      y0: parseFloat(fromBottom ? cs.bottom : cs.top) || 0,
    };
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
        else {
          setStyles(doc, [s.id], {
            [s.fromRight ? "right" : "left"]: px(s.fromRight ? s.x0 - wx : s.x0 + wx),
            [s.fromBottom ? "bottom" : "top"]: px(s.fromBottom ? s.y0 - wy : s.y0 + wy),
          }, LOCAL);
        }
      }
    }, LOCAL);
  });
}

function startReorder(e: ReactPointerEvent, ids: string[]) {
  const moving = new Set(ids);
  const isMoving = (id: string) => chainOf(id).some((a) => moving.has(a));
  let drop: ReturnType<typeof dropAt> = null;
  document.body.classList.add("is-dragging");
  for (const id of ids) elementFor(id)?.classList.add("design-dragging");
  track(
    e,
    (_dx, _dy, ev) => {
      drop = dropAt(ev.clientX, ev.clientY, moving, isMoving);
      useOverlay.getState().set({ insertion: drop?.line ?? null, dropTarget: drop?.parent ?? null });
    },
    () => {
      document.body.classList.remove("is-dragging");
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
  const cs = getComputedStyle(el);
  const l0 = parseFloat(cs.left) || 0;
  const t0 = parseFloat(cs.top) || 0;
  const f0 = frame ? frameInfo(doc, id) : null;
  const horiz = handle.includes("e") || handle.includes("w");
  const vert = handle.includes("n") || handle.includes("s");
  const targets = snapTargets([id]);

  track(e, (dxs, dys, ev) => {
    // New rect in screen space.
    let x = r0.x, y = r0.y, w = r0.w, h = r0.h;
    if (handle.includes("e")) w = r0.w + dxs;
    if (handle.includes("w")) { x = r0.x + dxs; w = r0.w - dxs; }
    if (handle.includes("s")) h = r0.h + dys;
    if (handle.includes("n")) { y = r0.y + dys; h = r0.h - dys; }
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
      if (handle.includes("w")) { x += s.dx; w -= s.dx; }
      if (handle.includes("s")) h += s.dy;
      if (handle.includes("n")) { y += s.dy; h -= s.dy; }
      useOverlay.getState().set({ guides: s.guides });
    }
    const W = Math.max(1, w / scale);
    const H = Math.max(1, h / scale);
    const ox = (x - r0.x) / scale; // how far the left/top edge moved, in CSS px
    const oy = (y - r0.y) / scale;

    if (frame && f0) {
      updateFrame(doc, id, {
        ...(horiz ? { width: W, x: f0.x + (handle.includes("w") ? ox : 0) } : {}),
        ...(vert ? { height: H, y: f0.y + (handle.includes("n") ? oy : 0) } : {}),
      }, LOCAL);
      return;
    }
    const styles: Record<string, string | null> = {};
    if (horiz) styles.width = px(W);
    if (vert) styles.height = px(H);
    if (horiz && !abs) styles.flex = null; // a fixed width overrides "fill"
    if (abs && handle.includes("w")) styles.left = px(l0 + ox);
    if (abs && handle.includes("n")) styles.top = px(t0 + oy);
    setStyles(doc, [id], styles, LOCAL);
  });
}

// ---------- marquee ----------

/** Drag-select. `scope` = a frame to select inside of, or null for frames on the canvas. */
export function startMarquee(e: ReactPointerEvent, scope: string | null, additive: boolean) {
  const { select, selection } = useEditor.getState();
  const base = additive ? selection : [];
  const start = clientToViewport(e.clientX, e.clientY);
  const vr = viewportEl().getBoundingClientRect();
  const candidates = scope
    ? elementChildren(scope).filter((id) => !isLocked(id) && !isHidden(id))
    : framesOf(doc).toArray().filter((id) => !isLocked(id));
  const rects = new Map(candidates.map((id) => [id, layerRect(id, vr)] as const));

  track(
    e,
    (dx, dy) => {
      const m = { x: Math.min(start.x, start.x + dx), y: Math.min(start.y, start.y + dy), w: Math.abs(dx), h: Math.abs(dy) };
      useOverlay.getState().set({ marquee: m });
      const hits = candidates.filter((id) => {
        const r = rects.get(id);
        return r && intersects(m, r);
      });
      select([...base, ...hits]);
    },
    (moved) => {
      if (!moved && !additive) select(scope ? [scope] : []);
    },
  );
}

// ---------- create ----------

const DEFAULTS = {
  frame: { name: "Frame", w: 400, h: 300, background: "#ffffff" },
  rect: { name: "Rectangle", w: 120, h: 120, background: "#d9d9d9" },
};

/** Drag (or click) with the frame / rectangle tool. */
export function startDrawShape(e: ReactPointerEvent, kind: "frame" | "rect", hit: string | null) {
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
      const style = `background: ${d.background}`;
      const id = placeLayer(
        screen,
        container,
        (size) => `<div data-name="${d.name}" style="${size}; ${style}; flex-shrink: 0"></div>`,
        { name: d.name, background: d.background },
      );
      finishCreate(id);
    },
  );
}

/** Click with the text tool. */
export function createTextAt(e: ReactPointerEvent, hit: string | null) {
  const p = clientToViewport(e.clientX, e.clientY);
  const id = placeLayer(
    { x: p.x, y: p.y, w: 0, h: 0 },
    containerOf(hit),
    (pos) => `<p data-name="Text" style="${pos ? pos + "; " : ""}font-size: 16px">Text</p>`,
    { name: "Text", background: "transparent", width: 240, html: `<p data-name="Text" style="font-size: 16px; padding: 4px 0">Text</p>` },
    { sized: false },
  );
  finishCreate(id, true);
}

/** Insert an uploaded image at a screen point (inside the layer under it, or as a new frame). */
export function placeImage(src: string, natural: { w: number; h: number }, client: { x: number; y: number }, hit: string | null, name = "Image") {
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
    const { ids: [frame] } = createFrame(doc, {
      name: asFrame.name,
      html: asFrame.html ?? "",
      x: w.x,
      y: w.y,
      width: Math.max(1, Math.round(asFrame.width ?? screen.w / zoom)),
      ...(sized && !asFrame.html ? { height: Math.max(1, Math.round(screen.h / zoom)) } : {}),
      background: asFrame.background,
    }, LOCAL);
    if (!asFrame.html) return frame;
    return elementChildren(frame)[0] ?? frame;
  }

  const cEl = elementFor(container)!;
  const scale = scaleOf(cEl);
  const W = Math.round(screen.w / scale);
  const H = Math.round(screen.h / scale);
  const size = sized ? `width: ${W}px; height: ${H}px` : "";
  const cs = getComputedStyle(cEl);
  const flow = cs.display.includes("flex") || cs.display.includes("grid");

  if (flow) {
    const vr = viewportEl().getBoundingClientRect();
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
    const at = index < kids.length ? order.indexOf(kids[index]) : order.length;
    return pasteHTML(doc, html(size), { parentId: container, index: at }, LOCAL).ids[0] ?? null;
  }

  const cr = cEl.getBoundingClientRect();
  const vr = viewportEl().getBoundingClientRect();
  const left = Math.round((screen.x + vr.left - cr.left) / scale - (parseFloat(cs.borderLeftWidth) || 0));
  const top = Math.round((screen.y + vr.top - cr.top) / scale - (parseFloat(cs.borderTopWidth) || 0));
  doc.transact(() => {
    if (cs.position === "static") setStyles(doc, [container], { position: "relative" }, LOCAL);
  }, LOCAL);
  const pos = `position: absolute; left: ${left}px; top: ${top}px${size ? "; " + size : ""}`;
  return pasteHTML(doc, html(pos), { parentId: container }, LOCAL).ids[0] ?? null;
}

export { frameHosts };
