/**
 * Rulers along the canvas's top and left edges (Shift+R), in canvas px, with the selection's
 * extent marked on them. Drag from a ruler to make a guide (top ruler: horizontal, left ruler:
 * vertical); drag a guide to move it, back onto its ruler to remove it. Guides belong to the
 * page (saved with it) and layers snap to them.
 */
import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { pageGuides, setPageGuides, type PageGuides } from "@design/core";
import { doc, LOCAL, undoManager } from "../state/doc";
import { useChanges } from "../state/changes";
import { canEdit, useEditor, type Rect } from "../state/store";
import { layerRect, toWorldRect, unionRect, viewportEl } from "./geometry";
import { drawnCamera, onCameraRest, onDrawnZoom } from "./motion";
import { onFrameChange } from "./renderer";
import { setGesture } from "./shield";

/** Ruler thickness, px. */
export const RULER = 20;
/** Tick steps (canvas px) to choose from: the smallest at least ~60px apart on screen. */
const STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000];

/** The page's ruler guides (canvas px). */
export function currentGuides(): PageGuides {
  const page = useEditor.getState().page;
  return page ? pageGuides(doc, page) : { x: [], y: [] };
}

function saveGuides(g: PageGuides) {
  const page = useEditor.getState().page;
  if (page) setPageGuides(doc, page, g, LOCAL);
}

/** The selection's box in canvas px (null: nothing selected). */
function selectionBox(): Rect | null {
  const vr = viewportEl()?.getBoundingClientRect();
  if (!vr) return null;
  const rects = useEditor
    .getState()
    .selection.map((id) => layerRect(id, vr))
    .filter((r): r is Rect => !!r);
  const u = unionRect(rects);
  return u ? toWorldRect(u) : null;
}

/** Draw one ruler: ticks every step, numbers every major tick, the selection's extent shaded. */
function paint(canvas: HTMLCanvasElement, axis: "x" | "y", sel: Rect | null) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const dpr = devicePixelRatio || 1;
  const len = axis === "x" ? canvas.clientWidth : canvas.clientHeight;
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  // Theme colors: the canvas element's text color (muted), the accent from the theme.
  const cs = getComputedStyle(canvas);
  const muted = cs.color;
  const bg = cs.backgroundColor;
  const accent = cs.getPropertyValue("--color-primary").trim() || "#0d99ff";
  const cam = drawnCamera(useEditor.getState().camera);
  const origin = (axis === "x" ? cam.x : cam.y) - RULER; // screen offset of canvas 0 within this ruler
  const zoom = cam.zoom;
  const major = STEPS.find((s) => s * zoom >= 60) ?? STEPS[STEPS.length - 1];
  const minor = major / (String(major).startsWith("5") ? 5 : String(major).startsWith("2") ? 4 : 10);
  const at = (v: number) => origin + v * zoom;

  // The selection's extent.
  if (sel) {
    const a = at(axis === "x" ? sel.x : sel.y);
    const b = at(axis === "x" ? sel.x + sel.w : sel.y + sel.h);
    ctx.fillStyle = accent;
    ctx.globalAlpha = 0.18;
    if (axis === "x") ctx.fillRect(a, 0, b - a, H);
    else ctx.fillRect(0, a, W, b - a);
    ctx.globalAlpha = 1;
  }

  ctx.strokeStyle = muted;
  ctx.globalAlpha = 0.5;
  ctx.lineWidth = 1;
  ctx.beginPath();
  const first = Math.floor(-origin / zoom / minor) * minor;
  for (let v = first; at(v) <= len; v += minor) {
    const p = Math.round(at(v)) + 0.5;
    const isMajor = Math.abs(v / major - Math.round(v / major)) < 1e-6;
    const size = isMajor ? 8 : 4;
    if (axis === "x") {
      ctx.moveTo(p, H);
      ctx.lineTo(p, H - size);
    } else {
      ctx.moveTo(W, p);
      ctx.lineTo(W - size, p);
    }
  }
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.fillStyle = muted;
  ctx.font = "9px system-ui, sans-serif";
  ctx.textBaseline = "top";
  const firstMajor = Math.floor(-origin / zoom / major) * major;
  // Numbers that would run into the selection's edge numbers give way to them.
  const edges = sel ? (axis === "x" ? [sel.x, sel.x + sel.w] : [sel.y, sel.y + sel.h]).map(at) : [];
  for (let v = firstMajor; at(v) <= len; v += major) {
    const p = Math.round(at(v));
    const label = String(Math.round(v));
    const w = ctx.measureText(label).width + 6;
    if (edges.some((e) => p + w > e - 24 && p < e + 24)) continue;
    if (axis === "x") ctx.fillText(label, p + 3, 2);
    else {
      ctx.save();
      ctx.translate(2, p - 3);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText(label, 0, 0);
      ctx.restore();
    }
  }

  // The selection's edges, as numbers on the ruler.
  if (sel) {
    ctx.fillStyle = accent;
    ctx.font = "600 9px system-ui, sans-serif";
    for (const v of axis === "x" ? [sel.x, sel.x + sel.w] : [sel.y, sel.y + sel.h]) {
      const p = Math.round(at(v));
      const label = String(Math.round(v));
      const w = ctx.measureText(label).width + 6;
      ctx.save();
      if (axis === "y") {
        ctx.translate(0, p);
        ctx.rotate(-Math.PI / 2);
        ctx.translate(-p, 0);
      }
      const x = p - w / 2;
      ctx.fillStyle = bg;
      ctx.fillRect(x, 0, w, 12);
      ctx.fillStyle = accent;
      ctx.fillText(label, x + 3, 2);
      ctx.restore();
    }
  }
}

/** A guide being dragged: which kind, where (canvas px), and which one it was (null: new). */
type Drag = { axis: "x" | "y"; value: number; index: number | null; off: boolean } | null;

export function Rulers() {
  const visible = useEditor((s) => s.rulers);
  if (!visible) return null;
  return <RulersOn />;
}

function RulersOn() {
  const top = useRef<HTMLCanvasElement>(null);
  const left = useRef<HTMLCanvasElement>(null);
  const camera = useEditor((s) => s.camera);
  useChanges(["structure"]);
  const page = useEditor((s) => s.page);
  const [drag, setDrag] = useState<Drag>(null);
  const guides = page ? pageGuides(doc, page) : { x: [], y: [] };

  // Repaint on camera moves (drawn camera, zoom animations), selection changes and layers moving.
  useLayoutEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = 0;
      const sel = selectionBox();
      if (top.current) paint(top.current, "x", sel);
      if (left.current) paint(left.current, "y", sel);
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(draw);
    };
    draw();
    const offs = [
      useEditor.subscribe((s, p) => (s.camera !== p.camera || s.selection !== p.selection) && schedule()),
      onDrawnZoom(schedule),
      onCameraRest(schedule),
      onFrameChange(schedule),
    ];
    const ro = new ResizeObserver(schedule);
    if (top.current) ro.observe(top.current);
    if (left.current) ro.observe(left.current);
    const theme = new MutationObserver(schedule);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme"] });
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      theme.disconnect();
      for (const off of offs) off();
    };
  }, []);

  const cam = drawnCamera(camera);
  const toScreen = (axis: "x" | "y", v: number) => (axis === "x" ? v * cam.zoom + cam.x : v * cam.zoom + cam.y);

  /** Drag a guide (a new one from a ruler, or an existing one): back onto its ruler removes it. */
  const startDrag = (e: ReactPointerEvent, axis: "x" | "y", index: number | null) => {
    if (e.button !== 0 || !canEdit()) return;
    e.preventDefault();
    e.stopPropagation();
    const vp = viewportEl().getBoundingClientRect();
    const valueAt = (ev: { clientX: number; clientY: number }) => {
      const c = drawnCamera(useEditor.getState().camera);
      const s = axis === "x" ? ev.clientX - vp.left : ev.clientY - vp.top;
      return Math.round((s - (axis === "x" ? c.x : c.y)) / c.zoom);
    };
    const offRuler = (ev: { clientX: number; clientY: number }) => (axis === "x" ? ev.clientX - vp.left : ev.clientY - vp.top) > RULER;
    const base = currentGuides();
    const without = { ...base, [axis]: base[axis].filter((_, i) => i !== index) };
    let last: Drag = { axis, value: valueAt(e), index, off: offRuler(e) };
    setDrag(last);
    setGesture("is-dragging", true);
    const move = (ev: PointerEvent) => {
      last = { axis, value: valueAt(ev), index, off: offRuler(ev) };
      setDrag(last);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setGesture("is-dragging", false);
      setDrag(null);
      if (!last) return;
      // Dropped on the ruler: a new guide isn't made, an existing one goes.
      if (!last.off) {
        if (index !== null) saveGuides(without);
      } else saveGuides({ ...without, [axis]: [...without[axis], last.value] });
      undoManager.stopCapturing();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const line = (axis: "x" | "y", v: number, i: number | null, active: boolean) => {
    const s = toScreen(axis, v);
    return (
      <div
        key={`${axis}${i ?? "new"}`}
        className={
          axis === "x"
            ? "ruler-guide is-vertical pointer-events-auto absolute top-0 bottom-0 -ml-0.5 w-1.25 cursor-col-resize"
            : "ruler-guide is-horizontal pointer-events-auto absolute right-0 left-0 -mt-0.5 h-1.25 cursor-row-resize"
        }
        style={axis === "x" ? { left: s } : { top: s }}
        data-value={v}
        onPointerDown={(e) => startDrag(e, axis, i)}
      >
        <div
          className={axis === "x" ? "mx-auto h-full w-px bg-guide" : "my-auto mt-0.5 h-px w-full bg-guide"}
          style={{ opacity: active ? 1 : 0.8 }}
        />
      </div>
    );
  };

  return (
    <div className="rulers pointer-events-none absolute inset-0 z-20 overflow-hidden">
      {/* Guides (the one being dragged shows where it is). */}
      {guides.x.map((v, i) => (drag?.axis === "x" && drag.index === i ? null : line("x", v, i, false)))}
      {guides.y.map((v, i) => (drag?.axis === "y" && drag.index === i ? null : line("y", v, i, false)))}
      {drag?.off && line(drag.axis, drag.value, -1, true)}
      {drag?.off && (
        <div
          className="ruler-label absolute rounded-sm bg-guide px-1 text-2xs leading-4 text-white tabular-nums"
          style={
            drag.axis === "x"
              ? { left: toScreen("x", drag.value) + 6, top: RULER + 6 }
              : { top: toScreen("y", drag.value) + 6, left: RULER + 6 }
          }
        >
          {drag.value}
        </div>
      )}
      <canvas
        ref={top}
        className="ruler ruler-top pointer-events-auto absolute top-0 right-0 cursor-row-resize border-b bg-background text-muted-foreground"
        style={{ left: RULER, height: RULER, width: `calc(100% - ${RULER}px)` }}
        aria-hidden
        onPointerDown={(e) => startDrag(e, "y", null)}
      />
      <canvas
        ref={left}
        className="ruler ruler-left pointer-events-auto absolute bottom-0 left-0 cursor-col-resize border-r bg-background text-muted-foreground"
        style={{ top: RULER, width: RULER, height: `calc(100% - ${RULER}px)` }}
        aria-hidden
        onPointerDown={(e) => startDrag(e, "x", null)}
      />
      <div className="ruler-corner absolute top-0 left-0 border-r border-b bg-background" style={{ width: RULER, height: RULER }} />
    </div>
  );
}
