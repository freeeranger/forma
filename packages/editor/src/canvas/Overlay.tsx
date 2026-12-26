import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { frameOf, getNode, isBoard } from "@forma/core";
import { doc } from "../state/doc";
import { changeCount } from "../state/changes";
import { currentFrames } from "../state/page";
import { useEditor, useOverlay, type Camera, type Guide, type Rect } from "../state/store";
import { rectOf, toScreenRect, unionRect } from "./geometry";
import { frameBox } from "./frameGeometry";
import { drawnCamera, onCameraRest, onDrawnZoom } from "./motion";
import { animatingFrames, elementFor, frameHosts, onFrameChange, onFrameHost } from "./renderer";
import { isLine, lineEndsOnScreen } from "./selection";
import { guideShapesAt, guidesOf, type GuideShapes } from "./guides";
import { HANDLES, type Handle } from "./gestures";
import { FastRect } from "./FastRect";
import { QuickAsk } from "./QuickAsk";
import { ROTATE_CURSOR } from "./transform";
import { Sparkle } from "@/ui/icons";
import type { Mark, SnapDraw } from "./snapping";
import { withKeys } from "../commands/keys";
import { isPhone, usePhone } from "../lib/phone";

// Static class strings (the overlay re-renders often, so nothing is computed per box).
// Class names before the utilities are hooks for tests and code.
const LINE = { h: "h-0 border-t border-guide", v: "w-0 border-l border-guide" };
const HANDLE_AT: Record<Handle, string> = {
  nw: "left-0 top-0 cursor-nwse-resize",
  n: "left-1/2 top-0 cursor-ns-resize",
  ne: "left-full top-0 cursor-nesw-resize",
  e: "left-full top-1/2 cursor-ew-resize",
  se: "left-full top-full cursor-nwse-resize",
  s: "left-1/2 top-full cursor-ns-resize",
  sw: "left-0 top-full cursor-nesw-resize",
  w: "left-0 top-1/2 cursor-ew-resize",
};
/** Rotate zones: a 16px square diagonally outside each corner. */
const ROTATE_ZONES = [
  ["nw", "-top-4 -left-4"],
  ["ne", "-top-4 -right-4"],
  ["se", "-right-4 -bottom-4"],
  ["sw", "-bottom-4 -left-4"],
] as const;
const HANDLE = "pointer-events-auto absolute -mt-1 -ml-1 size-2 rounded-xs border-[1.5px] border-primary bg-white";
// Name tags on people's and the agent's boxes, sitting on the box's top edge.
const TAG = "absolute -top-4.5 rounded-t-sm px-1 text-3xs leading-4 whitespace-nowrap text-white";

type Labeled = Rect & { label: string; color?: string };
/** A layer an agent just changed: highlighted, fading out over AGENT_MS from `at` (Date.now()). */
type AgentBox = Rect & { label: string; at: number };
type Arrow = { x1: number; y1: number; x2: number; y2: number };
type Measured = {
  /** The camera (as drawn) these were measured at: the follow layer moves them with the camera since. */
  cam: Camera;
  agent: AgentBox[];
  peers: Labeled[];
  arrows: Arrow[];
  boxes: Rect[];
  single: (Rect & { dw: number; dh: number }) | null;
  union: Rect | null;
  hover: Rect | null;
  drop: Rect | null;
  measure: Guide[];
  /** Cells of the selected grid (or of the grid the selected layer is in). */
  cells: Rect[];
  /** A selected absolute line: its ends (it gets end handles, not a box). */
  line: Arrow | null;
  /** The one selected layer can be turned on the canvas (not a frame). */
  rotatable: boolean;
  /** Layout guides of the page's frames. */
  guides: GuideShapes;
};
const EMPTY: Measured = {
  cam: { x: 0, y: 0, zoom: 1 },
  agent: [],
  peers: [],
  arrows: [],
  boxes: [],
  single: null,
  union: null,
  hover: null,
  drop: null,
  measure: [],
  cells: [],
  line: null,
  rotatable: false,
  guides: { cols: [], rows: [], grids: [] },
};
/** How long an agent's change stays highlighted. */
const AGENT_MS = 2500;

/** The cells of a CSS grid, in viewport coordinates (computed track sizes are in px). */
function gridCells(el: HTMLElement, vr: DOMRect): Rect[] {
  const cs = getComputedStyle(el);
  if (!cs.display.includes("grid")) return [];
  const tracks = (v: string) =>
    v === "none"
      ? []
      : v
          .split(/\s+/)
          .map((t) => parseFloat(t))
          .filter((n) => Number.isFinite(n));
  const cols = tracks(cs.gridTemplateColumns);
  const rows = tracks(cs.gridTemplateRows);
  if (!cols.length || !rows.length || cols.length * rows.length > 400) return [];
  const r = el.getBoundingClientRect();
  const k = el.offsetWidth ? r.width / el.offsetWidth : 1;
  const cg = parseFloat(cs.columnGap) || 0;
  const rg = parseFloat(cs.rowGap) || 0;
  const x0 = r.left - vr.left + ((parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.paddingLeft) || 0)) * k;
  const y0 = r.top - vr.top + ((parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.paddingTop) || 0)) * k;
  const out: Rect[] = [];
  let y = y0;
  for (const rh of rows) {
    let x = x0;
    for (const cw of cols) {
      out.push({ x, y, w: cw * k, h: rh * k });
      x += (cw + cg) * k;
    }
    y += (rh + rg) * k;
  }
  return out;
}

/** Layers that link to a frame (prototype links), found again only when the structure changes (data-link is part of it). */
let linkCache: { key: string; ids: string[] } = { key: "", ids: [] };
function linkSources(): string[] {
  const hosts = [...frameHosts()];
  const key = `${changeCount(["structure"])} ${hosts.length}`;
  if (linkCache.key !== key) {
    const ids: string[] = [];
    for (const host of hosts)
      for (const el of host.shadowRoot?.querySelectorAll("[data-link]") ?? []) {
        const id = el.getAttribute("data-id");
        if (id) ids.push(id);
      }
    linkCache = { key, ids };
  }
  return linkCache.ids;
}

/** Arrows from linked layers to their target frames (both on this page). */
function linkArrows(vr: DOMRect): Arrow[] {
  const out: Arrow[] = [];
  for (const id of linkSources()) {
    const el = elementFor(id);
    const target = el?.getAttribute("data-link");
    const box = target ? frameBox(target) : null;
    if (!el || !box) continue;
    const a = el.getBoundingClientRect();
    const t = toScreenRect(box);
    const b = { left: t.x + vr.left, right: t.x + t.w + vr.left, top: t.y + vr.top, height: t.h };
    const toLeft = b.left > a.right || b.right > a.right;
    out.push({
      x1: (toLeft ? a.right : a.left) - vr.left,
      y1: a.top + a.height / 2 - vr.top,
      x2: (toLeft ? b.left : b.right) - vr.left,
      y2: b.top + Math.min(40, b.height / 2) - vr.top,
    });
    if (out.length > 200) break;
  }
  return out;
}

/** Frames with layout guides, found again only when frames change (guides are a frame attribute). */
let guideCache: { key: string; ids: string[] } = { key: "", ids: [] };
function framesWithGuides(): string[] {
  const frames = currentFrames();
  const key = `${changeCount(["frames", "structure"])} ${useEditor.getState().page} ${frames.length}`;
  if (guideCache.key !== key) guideCache = { key, ids: frames.filter((id) => guidesOf(id).length > 0) };
  return guideCache.ids;
}

/** Distances between two rects (Alt + hover), Figma-style. */
function measureLines(a: Rect, b: Rect, scale: number): Guide[] {
  const out: Guide[] = [];
  const label = (d: number) => String(Math.round(d / scale));
  const inside = b.x <= a.x && b.y <= a.y && b.x + b.w >= a.x + a.w && b.y + b.h >= a.y + a.h;
  const cx = a.x + a.w / 2;
  const cy = a.y + a.h / 2;
  if (inside) {
    if (a.y > b.y) out.push({ x1: cx, y1: b.y, x2: cx, y2: a.y, label: label(a.y - b.y) });
    if (b.y + b.h > a.y + a.h) out.push({ x1: cx, y1: a.y + a.h, x2: cx, y2: b.y + b.h, label: label(b.y + b.h - a.y - a.h) });
    if (a.x > b.x) out.push({ x1: b.x, y1: cy, x2: a.x, y2: cy, label: label(a.x - b.x) });
    if (b.x + b.w > a.x + a.w) out.push({ x1: a.x + a.w, y1: cy, x2: b.x + b.w, y2: cy, label: label(b.x + b.w - a.x - a.w) });
    return out;
  }
  const midY = Math.max(a.y, b.y) < Math.min(a.y + a.h, b.y + b.h) ? (Math.max(a.y, b.y) + Math.min(a.y + a.h, b.y + b.h)) / 2 : cy;
  const midX = Math.max(a.x, b.x) < Math.min(a.x + a.w, b.x + b.w) ? (Math.max(a.x, b.x) + Math.min(a.x + a.w, b.x + b.w)) / 2 : cx;
  if (a.x + a.w <= b.x) out.push({ x1: a.x + a.w, y1: midY, x2: b.x, y2: midY, label: label(b.x - a.x - a.w) });
  if (b.x + b.w <= a.x) out.push({ x1: b.x + b.w, y1: midY, x2: a.x, y2: midY, label: label(a.x - b.x - b.w) });
  if (a.y + a.h <= b.y) out.push({ x1: midX, y1: a.y + a.h, x2: midX, y2: b.y, label: label(b.y - a.y - a.h) });
  if (b.y + b.h <= a.y) out.push({ x1: midX, y1: b.y + b.h, x2: midX, y2: a.y, label: label(a.y - b.y - b.h) });
  return out;
}

function Line({ g, className }: { g: Guide; className: string }) {
  const horizontal = g.y1 === g.y2;
  const style = horizontal
    ? { left: Math.min(g.x1, g.x2), top: g.y1, width: Math.abs(g.x2 - g.x1) }
    : { left: g.x1, top: Math.min(g.y1, g.y2), height: Math.abs(g.y2 - g.y1) };
  return (
    <div className={`${className} absolute ${horizontal ? LINE.h : LINE.v}`} style={style}>
      {g.label && (
        <span className="guide-label absolute top-1/2 left-1/2 -translate-1/2 rounded-sm bg-guide px-1 text-3xs leading-4 whitespace-nowrap text-white tabular-nums">
          {g.label}
        </span>
      )}
    </div>
  );
}

const LABEL = "absolute -translate-1/2 rounded-sm px-1 text-3xs leading-4 whitespace-nowrap text-white tabular-nums";

/** A marker line with short ticks across both ends (spacing, sizes). */
function ticked(g: Mark): string {
  const horizontal = g.y1 === g.y2;
  const t = 3;
  return horizontal
    ? `M${g.x1} ${g.y1}H${g.x2}M${g.x1} ${g.y1 - t}V${g.y1 + t}M${g.x2} ${g.y2 - t}V${g.y2 + t}`
    : `M${g.x1} ${g.y1}V${g.y2}M${g.x1 - t} ${g.y1}H${g.x1 + t}M${g.x2 - t} ${g.y2}H${g.x2 + t}`;
}

/**
 * Smart guides (snapping.ts): alignment lines with an × where they meet each box, equal gaps in
 * pink with their size, matching sizes, and distances to neighbors.
 */
function SmartGuides({ d }: { d: SnapDraw }) {
  const mid = (g: Mark) => ({ left: (g.x1 + g.x2) / 2, top: (g.y1 + g.y2) / 2 });
  return (
    <>
      <svg className="smart-guides absolute inset-0 size-full overflow-visible" aria-hidden>
        {d.gaps.map((g, i) =>
          g.area ? <rect key={`a${i}`} x={g.area.x} y={g.area.y} width={g.area.w} height={g.area.h} className="fill-spacing/15" /> : null,
        )}
        <g className="stroke-guide" strokeWidth={1} shapeRendering="crispEdges">
          {d.lines.map((g, i) => (
            <line key={`l${i}`} className="snap-line" x1={g.x1} y1={g.y1} x2={g.x2} y2={g.y2} />
          ))}
          {d.sizes.map((g, i) => (
            <path key={`s${i}`} className="snap-size fill-none" d={ticked(g)} />
          ))}
        </g>
        <g className="stroke-guide" strokeWidth={1}>
          {d.points.map((p, i) => (
            <path key={`p${i}`} className="snap-point" d={`M${p.x - 2.5} ${p.y - 2.5}l5 5m0 -5l-5 5`} />
          ))}
        </g>
        <g className="stroke-spacing" strokeWidth={1} shapeRendering="crispEdges">
          {d.gaps.map((g, i) => (
            <path key={`g${i}`} className="snap-gap fill-none" d={ticked(g)} />
          ))}
        </g>
      </svg>
      {d.gaps.map((g, i) => (
        <span key={`gl${i}`} className={`snap-gap-label ${LABEL} bg-spacing`} style={mid(g)}>
          {g.label}
        </span>
      ))}
      {d.sizes.map((g, i) => (
        // A height's label sits outside its line, clear of the box.
        <span
          key={`sl${i}`}
          className={`snap-size-label ${LABEL} bg-guide ${g.x1 === g.x2 ? "-translate-x-[calc(100%+4px)]" : ""}`}
          style={g.x1 === g.x2 ? { left: g.x1, top: (g.y1 + g.y2) / 2 } : mid(g)}
        >
          {g.label}
        </span>
      ))}
      {d.distances.map((g, i) => (
        <Line key={`d${i}`} g={g} className="snap-distance" />
      ))}
    </>
  );
}

/**
 * Would a smart guide's label sit on the size label (centered under the selection)? Then the size
 * label steps aside while it's there. `r` is in the follow layer's terms (measured at `cam`).
 */
function labelsUnder(d: SnapDraw, r: Rect, cam: Camera): boolean {
  const c = drawnCamera(useEditor.getState().camera);
  const k = c.zoom / cam.zoom;
  const x = r.x * k + c.x - cam.x * k + (r.w * k) / 2;
  const y = (r.y + r.h) * k + c.y - cam.y * k + 8;
  const hit = (g: Guide) => Math.abs((g.x1 + g.x2) / 2 - x) < 52 && (g.y1 + g.y2) / 2 > y - 12 && (g.y1 + g.y2) / 2 < y + 30;
  return [...d.gaps, ...d.sizes, ...d.distances].some(hit);
}

/** Move the follow layer from the camera its contents were measured at to the camera now. */
function placeFollow(el: HTMLElement, at: Camera) {
  const c = drawnCamera(useEditor.getState().camera);
  const k = c.zoom / at.zoom;
  el.style.transform = k === 1 && c.x === at.x && c.y === at.y ? "" : `translate(${c.x - at.x * k}px, ${c.y - at.y * k}px) scale(${k})`;
}

/**
 * Everything drawn above the canvas in screen space: selection, hover, resize handles, snapping
 * guides, drop indicator, marquee, Alt-measurement, people's and agents' boxes, prototype links.
 *
 * Measured from the page when something they show may have changed (the selection, the hover, a
 * frame's DOM, a load, a font, a resize; frame by frame only while a CSS animation runs in a frame
 * they're in), never just because the camera moved: they sit in a layer that follows the camera with
 * a transform (motion.ts), and are measured again when the camera rests or the zoom is far from the
 * one they were drawn at. What gestures draw (marquee, guides, drafts) is already in screen terms.
 */
export function Overlay({ viewport }: { viewport: RefObject<HTMLDivElement | null> }) {
  const [m, setM] = useState<Measured>(EMPTY);
  const [alt, setAlt] = useState(false);
  const follow = useRef<HTMLDivElement>(null);
  const { guides, snap, insertion, marquee, draft, draftLine, angle } = useOverlay();
  const editing = useEditor((s) => s.editing);
  const editable = useEditor((s) => s.me?.role !== "view");
  const chat = useEditor((s) => s.features.chat);
  const quickAsk = useEditor((s) => s.quickAsk);
  // There the bar at the bottom and the selection's sheet ask.
  const phone = usePhone();
  // Editing a vector's points: VectorOverlay draws instead of the box and its handles.
  const pointEditing = useEditor((s) => !!s.vectorEdit);

  useEffect(() => {
    const down = (e: KeyboardEvent) => e.key === "Alt" && setAlt(true);
    const up = (e: KeyboardEvent) => e.key === "Alt" && setAlt(false);
    const blur = () => setAlt(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  // The follow layer: what was measured at m.cam, moved and scaled to the camera now (after each render, and on camera moves).
  const at = useRef(m.cam);
  at.current = m.cam;
  useLayoutEffect(() => {
    if (follow.current) placeFollow(follow.current, at.current);
  });
  useLayoutEffect(
    () =>
      useEditor.subscribe((s, prev) => {
        if (s.camera !== prev.camera && follow.current) placeFollow(follow.current, at.current);
      }),
    [],
  );

  useEffect(() => {
    let raf = 0;
    let last = "";
    let expiry = 0;
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    const measure = () => {
      raf = 0;
      const vp = viewport.current;
      if (!vp) return;
      const vr = vp.getBoundingClientRect();
      const st = useEditor.getState();
      const { selection, hover, agentActivity, peers, page, rightTab } = st;
      const { dropTarget } = useOverlay.getState();
      const cam = drawnCamera(st.camera);
      // The frames of everything measured: a CSS animation running in one of them means measuring again next frame.
      const inFrames = new Set<string>();
      const rect = (id: string | null) => {
        if (!id) return null;
        const el = elementFor(id);
        if (!el?.isConnected) return null;
        const f = frameOf(doc, id);
        if (f) inFrames.add(f);
        return rectOf(el, vr);
      };
      const boxes = selection.map(rect).filter((r): r is Rect => !!r);
      const el = selection.length === 1 ? elementFor(selection[0]) : null;
      const single = el && boxes[0] ? { ...boxes[0], dw: el.offsetWidth, dh: el.offsetHeight } : null;
      const union = selection.length > 1 ? unionRect(boxes) : null;
      const hoverRect = hover && !selection.includes(hover) ? rect(hover) : null;
      const distances = alt && single && hoverRect ? measureLines(single, hoverRect, cam.zoom) : [];
      // Layers an agent just changed (fading out on their own), others' selections, prototype links.
      const now = Date.now();
      const agent: AgentBox[] = [];
      let soonest = Number.POSITIVE_INFINITY;
      for (const a of agentActivity) {
        if (now - a.at >= AGENT_MS) continue;
        soonest = Math.min(soonest, a.at + AGENT_MS);
        for (const id of a.ids.slice(0, 50)) {
          const r = rect(id);
          if (r) agent.push({ ...r, label: a.agent, at: a.at });
        }
      }
      const me = st.me?.user.id;
      const peerBoxes: Labeled[] = peers
        .filter((p) => p.page === page && p.id !== me)
        .flatMap((p) => p.selection.slice(0, 20).map((id) => ({ r: rect(id), p })))
        .filter((x) => x.r)
        .map(({ r, p }) => ({ ...r!, label: p.name, color: p.color }));
      const arrows: Arrow[] = rightTab === "prototype" ? linkArrows(vr) : [];
      // A selected grid shows its cells; so does the grid a selected layer sits in.
      const gridEl =
        el && (getComputedStyle(el).display.includes("grid") ? el : (el.parentElement?.closest("[data-id]") as HTMLElement | null));
      const cells = gridEl && rightTab === "design" && !isPhone() ? gridCells(gridEl, vr) : [];
      let line: Arrow | null = null;
      if (el && isLine(selection[0]) && getComputedStyle(el).position === "absolute") {
        const ends = lineEndsOnScreen(selection[0]);
        if (ends) line = { x1: ends.a.x - vr.left, y1: ends.a.y - vr.top, x2: ends.b.x - vr.left, y2: ends.b.y - vr.top };
      }
      // Layout guides, from the frames' boxes (no page measuring: frames out of view may not be drawn).
      const layoutGuides: GuideShapes = { cols: [], rows: [], grids: [] };
      if (st.guidesVisible) {
        for (const id of framesWithGuides()) {
          const box = frameBox(id);
          if (!box) continue;
          const g = guideShapesAt(id, toScreenRect(box), cam.zoom);
          layoutGuides.cols.push(...g.cols);
          layoutGuides.rows.push(...g.rows);
          layoutGuides.grids.push(...g.grids);
        }
      }
      const next: Measured = {
        cam,
        agent,
        peers: peerBoxes,
        arrows,
        boxes,
        single,
        union,
        hover: hoverRect,
        drop: rect(dropTarget),
        measure: distances,
        cells,
        line,
        rotatable: !!el && !isBoard(getNode(doc, selection[0])),
        guides: layoutGuides,
      };
      const key = JSON.stringify(next);
      if (key !== last) {
        last = key;
        setM(next);
      }
      // Measure again when the oldest agent highlight is done, and every frame while something here animates.
      window.clearTimeout(expiry);
      if (soonest < Number.POSITIVE_INFINITY) expiry = window.setTimeout(schedule, soonest - now + 16);
      if (inFrames.size && animatingFrames().some((f) => inFrames.has(f))) schedule();
    };

    const offEditor = useEditor.subscribe((s, p) => {
      if (
        s.selection !== p.selection ||
        s.hover !== p.hover ||
        s.agentActivity !== p.agentActivity ||
        s.peers !== p.peers ||
        s.page !== p.page ||
        s.rightTab !== p.rightTab ||
        s.guidesVisible !== p.guidesVisible ||
        s.editing !== p.editing ||
        s.me !== p.me
      )
        schedule();
    });
    const offOverlay = useOverlay.subscribe((s, p) => s.dropTarget !== p.dropTarget && schedule());
    const offs = [offEditor, offOverlay, onFrameChange(schedule), onFrameHost(schedule), onDrawnZoom(schedule), onCameraRest(schedule)];
    const ro = new ResizeObserver(schedule);
    if (viewport.current) ro.observe(viewport.current);
    schedule();
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(expiry);
      ro.disconnect();
      for (const off of offs) off();
    };
  }, [viewport, alt]);

  const box = (r: Rect) => ({ left: r.x, top: r.y, width: r.w, height: r.h });
  const sizeOf = m.single ?? (m.union ? { ...m.union, dw: m.union.w / m.cam.zoom, dh: m.union.h / m.cam.zoom } : null);
  const now = Date.now();

  return (
    <div className="overlay pointer-events-none absolute inset-0">
      {/* Its own compositor layer: moving it with the camera repaints nothing. */}
      <div ref={follow} className="overlay-follow absolute inset-0 origin-top-left will-change-transform">
        {m.peers.map((r, i) => (
          <div
            key={`p${i}`}
            className="peer-box absolute outline-[1.5px] outline-(--peer)"
            style={{ ...box(r), ["--peer" as string]: r.color }}
          >
            <span className={`peer-tag ${TAG} left-[-1.5px] bg-(--peer)`}>{r.label}</span>
          </div>
        ))}
        {m.agent.map((r, i) => (
          <div
            key={`a${i}`}
            className="agent-box absolute rounded-xs bg-ai/8 outline-2 outline-ai"
            // The fade runs on its own (a CSS animation, started where it is now): no measuring while it fades.
            style={{ ...box(r), animation: `agent-fade ${AGENT_MS}ms linear ${Math.min(0, r.at - now)}ms forwards` }}
          >
            {/* Top right: the top left is where frame names and people's tags go. The accent fill: --of-ai is too light for white text in dark mode. */}
            {i === 0 && <span className={`agent-tag ${TAG} -right-0.5 bg-primary px-1.5`}>{r.label}</span>}
          </div>
        ))}
        {m.arrows.length > 0 && (
          <svg className="link-arrows absolute inset-0 size-full overflow-visible" aria-hidden>
            <defs>
              <marker id="link-head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0 0 L10 5 L0 10 z" className="fill-primary" />
              </marker>
            </defs>
            {m.arrows.map((a, i) => {
              const dx = Math.max(40, Math.abs(a.x2 - a.x1) / 2);
              return (
                <path
                  key={i}
                  className="fill-none stroke-primary stroke-[1.5px]"
                  d={`M${a.x1} ${a.y1} C${a.x1 + dx} ${a.y1}, ${a.x2 - dx} ${a.y2}, ${a.x2} ${a.y2}`}
                  markerEnd="url(#link-head)"
                />
              );
            })}
          </svg>
        )}
        {m.guides.grids.map((g, i) => (
          <div
            key={`lg${i}`}
            className="layout-grid absolute"
            style={{
              ...box(g.rect),
              // Lines every `step` px; hidden when they'd be closer than 4px on screen.
              backgroundImage:
                g.step >= 4
                  ? `linear-gradient(to right, ${g.color} 1px, transparent 1px), linear-gradient(to bottom, ${g.color} 1px, transparent 1px)`
                  : undefined,
              backgroundSize: `${g.step}px ${g.step}px`,
            }}
          />
        ))}
        {m.guides.cols.map((r, i) => (
          <div key={`lc${i}`} className="layout-column absolute" style={{ ...box(r), background: r.color }} />
        ))}
        {m.guides.rows.map((r, i) => (
          <div key={`lr${i}`} className="layout-row absolute" style={{ ...box(r), background: r.color }} />
        ))}
        {m.cells.map((r, i) => (
          <div
            key={`g${i}`}
            className="grid-track absolute bg-primary/4 outline-1 -outline-offset-1 outline-primary/45 outline-dashed"
            style={box(r)}
          />
        ))}
        {m.hover && <div className="hover-box absolute inset-ring-[1.5px] inset-ring-primary" style={box(m.hover)} />}
        {m.drop && <div className="drop-box absolute bg-primary/6 inset-ring-2 inset-ring-primary" style={box(m.drop)} />}
        {!m.line &&
          !pointEditing &&
          m.boxes.map((r, i) => (
            <div
              key={i}
              className={
                m.union
                  ? "selection-box is-member absolute outline-1 outline-primary outline-dashed"
                  : "selection-box absolute outline-[1.5px] outline-primary"
              }
              style={box(r)}
            />
          ))}
        {m.line && (
          <svg className="line-selection absolute inset-0 size-full overflow-visible" aria-hidden>
            <line x1={m.line.x1} y1={m.line.y1} x2={m.line.x2} y2={m.line.y2} className="stroke-primary stroke-[1.5px]" />
          </svg>
        )}
        {m.line &&
          !editing &&
          editable &&
          (["start", "end"] as const).map((end) => (
            <div
              key={end}
              className={`line-end line-end-${end} pointer-events-auto absolute -mt-1.25 -ml-1.25 size-2.5 cursor-move rounded-full border-[1.5px] border-primary bg-white`}
              data-endpoint={end}
              style={end === "start" ? { left: m.line!.x1, top: m.line!.y1 } : { left: m.line!.x2, top: m.line!.y2 }}
            />
          ))}
        {m.union && <div className="selection-box absolute outline-[1.5px] outline-primary" style={box(m.union)} />}
        {(m.single ?? m.union) && !m.line && !pointEditing && !editing && editable && (
          <div className="handles absolute" style={box((m.single ?? m.union)!)}>
            {/* Turning: just outside the corners (one layer, not a frame), under the handles. */}
            {m.single &&
              m.rotatable &&
              ROTATE_ZONES.map(([corner, at]) => (
                <div
                  key={corner}
                  className={`rotate-zone rotate-${corner} pointer-events-auto absolute size-4 phone:hidden ${at}`}
                  style={{ cursor: ROTATE_CURSOR[corner] }}
                  data-rotate={corner}
                />
              ))}
            {HANDLES.map((h) => (
              // On a phone only the corners: between them a finger would take a handle for the layer.
              <div
                key={h}
                className={`handle handle-${h} ${HANDLE} ${HANDLE_AT[h]} ${h.length === 1 ? "phone:hidden" : ""}`}
                data-handle={h}
              />
            ))}
          </div>
        )}

        {sizeOf && !editing && !pointEditing && !(snap && labelsUnder(snap, sizeOf, m.cam)) && (
          <div
            className="size-label phone:[body:not(.is-dragging)_&]:hidden absolute -translate-x-1/2 translate-y-2 rounded-sm bg-primary px-1.5 text-2xs leading-4.5 whitespace-nowrap text-primary-foreground tabular-nums"
            style={{ left: sizeOf.x + sizeOf.w / 2, top: sizeOf.y + sizeOf.h }}
          >
            {m.line
              ? `${Math.round(sizeOf.dw)} · ${Math.round((Math.atan2(m.line.y2 - m.line.y1, m.line.x2 - m.line.x1) * 180) / Math.PI)}°`
              : `${Math.round(sizeOf.dw)} × ${Math.round(sizeOf.dh)}`}
          </div>
        )}
        {chat &&
          !phone &&
          editable &&
          !editing &&
          !pointEditing &&
          (m.single ?? m.union) &&
          guides.length === 0 &&
          !snap &&
          !insertion &&
          !marquee &&
          !draft &&
          (quickAsk ? <QuickAsk r={(m.single ?? m.union)!} /> : <AskAI r={(m.single ?? m.union)!} />)}
        {m.measure.map((g, i) => (
          <Line key={`m${i}`} g={g} className="measure" />
        ))}
      </div>
      {guides.map((g, i) => (
        <Line key={i} g={g} className="guide" />
      ))}
      {snap && <SmartGuides d={snap} />}
      {angle && (
        <div
          className="angle-label absolute translate-x-3 translate-y-3 rounded-sm bg-primary px-1.5 text-2xs leading-4.5 whitespace-nowrap text-primary-foreground tabular-nums"
          style={{ left: angle.x, top: angle.y }}
        >
          {angle.deg}°
        </div>
      )}
      {insertion && <div className="insertion absolute min-h-0.5 min-w-0.5 rounded-full bg-primary" style={box(insertion)} />}
      {marquee && <FastRect r={marquee} className="marquee" fill="bg-primary/8" edge="bg-primary" />}
      {draft && <FastRect r={draft} className="draft" fill="bg-primary/4" edge="bg-primary" width={1.5} />}
      {draftLine && (
        <svg className="draft-line absolute inset-0 size-full overflow-visible" aria-hidden>
          <line x1={draftLine.x1} y1={draftLine.y1} x2={draftLine.x2} y2={draftLine.y2} className="stroke-primary stroke-[1.5px]" />
          {draftLine.arrow && <circle cx={draftLine.x2} cy={draftLine.y2} r={3} className="fill-primary" />}
        </svg>
      )}
    </div>
  );
}

/**
 * "Ask AI" below the selection's bottom right, on the size label's line: the shortest
 * way from "this part" to the AI. It opens the quick ask there. Below, not above,
 * because frame names (which you click) sit above frames.
 */
function AskAI({ r }: { r: Rect }) {
  // Clear of the centered size label on narrow selections.
  const right = Math.max(r.x + r.w, r.x + r.w / 2 + 112);
  return (
    <button
      type="button"
      // `ask-ai`: a test hook.
      className="ask-ai pointer-events-auto absolute flex h-5 -translate-x-full translate-y-2 items-center gap-1 rounded-full bg-primary px-2 text-2xs font-medium whitespace-nowrap text-white shadow-[0_1px_2px_rgb(0_0_0/0.25),0_0_0_1px_rgb(255_255_255/0.08)_inset] hover:brightness-110 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring"
      style={{ left: right, top: r.y + r.h }}
      title={withKeys("Ask AI about the selection", "Mod+Enter")}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => useEditor.getState().set({ quickAsk: true })}
    >
      <Sparkle className="size-3" aria-hidden />
      Ask AI
    </button>
  );
}
