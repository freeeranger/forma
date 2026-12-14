/**
 * Layout guides: columns, rows and a square grid drawn over a frame while you design (never
 * exported). They live in the frame's data-guides attribute as JSON, so they're shared and
 * undoable; Shift+G shows or hides them. Moving and resizing layers snaps to column and row edges.
 */
import { attrsOf, getNode, setAttributes } from "@design/core";
import { doc, LOCAL, undoManager } from "../state/doc";
import { useEditor, type Rect } from "../state/store";

export type Band = { type: "columns" | "rows"; count: number; gutter: number; margin: number; color: string };
export type GridGuide = { type: "grid"; size: number; color: string };
export type LayoutGuide = Band | GridGuide;

export const GUIDE_COLORS = { columns: "rgba(255, 0, 0, 0.1)", rows: "rgba(0, 120, 255, 0.1)", grid: "rgba(255, 0, 0, 0.12)" };

export function guidesOf(frameId: string): LayoutGuide[] {
  const raw = attrsOf(getNode(doc, frameId)!)?.get("data-guides");
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as LayoutGuide[];
    return Array.isArray(v) ? v.filter((g) => g && (g.type === "columns" || g.type === "rows" || g.type === "grid")) : [];
  } catch {
    return [];
  }
}

export function setGuides(frameId: string, guides: LayoutGuide[], final = true) {
  setAttributes(doc, frameId, { "data-guides": guides.length ? JSON.stringify(guides) : null }, LOCAL);
  if (final) undoManager.stopCapturing();
}

export const newGuide = (type: LayoutGuide["type"]): LayoutGuide =>
  type === "grid"
    ? { type, size: 8, color: GUIDE_COLORS.grid }
    : { type, count: type === "columns" ? 12 : 6, gutter: 24, margin: type === "columns" ? 80 : 0, color: GUIDE_COLORS[type] };

/** Column or row bands across `len` px (with margins and gutters): [start, size] pairs. */
export function bands(len: number, g: Band): [number, number][] {
  const n = Math.max(1, Math.round(g.count));
  const inner = len - 2 * g.margin;
  const size = (inner - (n - 1) * g.gutter) / n;
  if (size <= 0) return [];
  return Array.from({ length: n }, (_, i) => [g.margin + i * (size + g.gutter), size]);
}

export type GuideShapes = {
  cols: (Rect & { color: string })[];
  rows: (Rect & { color: string })[];
  grids: { rect: Rect; step: number; color: string }[];
};

/** A frame's guides in screen terms, from its box on screen (`r`, viewport coordinates) and the zoom (`k`). */
export function guideShapesAt(id: string, r: Rect, k: number): GuideShapes {
  const out: GuideShapes = { cols: [], rows: [], grids: [] };
  if (!getNode(doc, id) || !k) return out;
  const w = r.w / k;
  const h = r.h / k;
  for (const g of guidesOf(id)) {
    if (g.type === "grid") out.grids.push({ rect: r, step: Math.max(1, g.size) * k, color: g.color });
    else if (g.type === "columns")
      for (const [s, bw] of bands(w, g)) out.cols.push({ x: r.x + s * k, y: r.y, w: bw * k, h: r.h, color: g.color });
    else for (const [s, bh] of bands(h, g)) out.rows.push({ x: r.x, y: r.y + s * k, w: r.w, h: bh * k, color: g.color });
  }
  return out;
}

/** A frame element's guides in screen terms (relative to `vr`), for drawing and snapping. */
export function guideShapes(el: HTMLElement, vr: DOMRect): GuideShapes {
  const id = el.getAttribute("data-id");
  if (!id) return { cols: [], rows: [], grids: [] };
  const r = el.getBoundingClientRect();
  const k = el.offsetWidth ? r.width / el.offsetWidth : 1;
  return guideShapesAt(id, { x: r.left - vr.left, y: r.top - vr.top, w: r.width, h: r.height }, k);
}

const KEY = "design-guides";
let initial = true;
try {
  initial = localStorage.getItem(KEY) !== "off";
} catch {
  // remembered or not: fine
}
useEditor.setState({ guidesVisible: initial });

export function toggleGuides() {
  const st = useEditor.getState();
  const next = !st.guidesVisible;
  st.set({ guidesVisible: next });
  try {
    localStorage.setItem(KEY, next ? "on" : "off");
  } catch {
    // not remembered
  }
  st.notify(next ? "Layout guides shown" : "Layout guides hidden");
}
