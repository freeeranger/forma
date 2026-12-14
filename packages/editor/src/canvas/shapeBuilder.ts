/**
 * The shape builder (Shift+M, with overlapping shapes selected): the regions the shapes make are
 * outlined; hover one to see it, click or drag across regions to merge them into one shape, and
 * hold Alt (Option) to delete them instead. Each gesture is one undo step; Escape or Enter (or
 * another tool) ends it with the built shapes selected.
 *
 * Also the boolean preview: hovering a boolean button shows the result on the canvas before
 * you commit to it.
 */
import type { PointerEvent as ReactPointerEvent } from "react";
import {
  buildShapes,
  combine,
  geometryReady,
  getNode,
  layerFaces,
  parentOf,
  serializePath,
  uncuttable,
  areaOf,
  type Arrangement,
  type BoolOp,
  type Pt,
} from "@design/core";
import { doc, LOCAL, undoManager } from "../state/doc";
import { canEdit, useEditor } from "../state/store";
import { canDivide, rectsFor } from "../commands/shapes";
import { elementFor } from "./renderer";
import { topLevelOnly } from "./selection";

const st = () => useEditor.getState();

/** Can the shape builder start on the selection (two or more shapes side by side)? */
export const canBuildShapes = () => canDivide();

// ---------- the parent's space on screen ----------

export type Space = { parent: string; toScreen: (p: Pt) => Pt; toLocal: (q: Pt) => Pt };

/** Map between a parent layer's coordinates (where its absolute children sit) and the screen. */
export function spaceOf(parent: string): Space | null {
  const el = elementFor(parent);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const k = el.offsetWidth ? r.width / el.offsetWidth : st().camera.zoom;
  const ox = r.left + el.clientLeft * k,
    oy = r.top + el.clientTop * k;
  return {
    parent,
    toScreen: (p) => ({ x: ox + p.x * k, y: oy + p.y * k }),
    toLocal: (q) => ({ x: (q.x - ox) / k, y: (q.y - oy) / k }),
  };
}

/** Path data in a parent's coordinates → screen coordinates (for the overlay, which draws in client px less the viewport). */
export function pathToScreen(d: string, space: Space, origin: Pt): string {
  return d.replace(/(-?[\d.]+(?:e-?\d+)?)[ ,](-?[\d.]+(?:e-?\d+)?)/gi, (_m, x, y) => {
    const s = space.toScreen({ x: Number(x), y: Number(y) });
    return `${Math.round((s.x - origin.x) * 100) / 100} ${Math.round((s.y - origin.y) * 100) / 100}`;
  });
}

// ---------- the builder ----------

type Builder = {
  ids: string[];
  parent: string;
  faces: Arrangement & { ids: string[] };
  version: number;
  hover: number;
  /** Regions the current drag has crossed. */
  picked: number[];
  points: Pt[];
  deleting: boolean;
};

let builder: Builder | null = null;
const listeners = new Set<() => void>();
const changed = () => {
  for (const f of listeners) f();
};
export const onBuilderChange = (f: () => void) => {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
};
export const builderState = () => builder;

function arrange(ids: string[]): Builder["faces"] | null {
  try {
    return layerFaces(doc, ids, rectsFor(ids));
  } catch {
    return null;
  }
}

/** Recompute the regions when the design changed under the builder (undo, someone else's edit). */
export function builderFaces(): Builder | null {
  if (!builder) return null;
  const version = st().version;
  if (builder.version !== version) {
    builder.ids = builder.ids.filter((id) => getNode(doc, id));
    const faces = builder.ids.length ? arrange(builder.ids) : null;
    if (!faces) {
      builder = null;
      return null;
    }
    builder.faces = faces;
    builder.version = version;
  }
  return builder;
}

/** Start building with the selected shapes. */
let whyNot: string | null = null;

export function startShapeBuilder(): boolean {
  whyNot = null;
  if (!geometryReady() || !canEdit()) return false;
  const ids = topLevelOnly(st().selection.filter((id) => getNode(doc, id)));
  if (ids.length < 2) return false;
  // Text, pictures and layers holding others can't be cut: say which.
  whyNot = ids.map((id) => uncuttable(doc, id)).find(Boolean) ?? null;
  if (whyNot) return false;
  const faces = arrange(ids);
  if (!faces) return false;
  builder = {
    ids: faces.ids,
    parent: parentOf(getNode(doc, ids[0])!)!,
    faces,
    version: st().version,
    hover: -1,
    picked: [],
    points: [],
    deleting: false,
  };
  changed();
  return true;
}

export function stopShapeBuilder() {
  if (!builder) return;
  const ids = builder.ids.filter((id) => getNode(doc, id));
  builder = null;
  changed();
  if (ids.length) st().select(ids);
}

// The tool switch starts and ends it.
let lastTool = st().tool;
useEditor.subscribe((s) => {
  if (s.tool === lastTool) return;
  const was = lastTool;
  lastTool = s.tool;
  if (s.tool === "shapeBuilder" && !startShapeBuilder()) {
    st().notify(whyNot ?? "Select two or more overlapping shapes in the same group or frame, then press Shift+M.");
    st().setTool("move");
  } else if (was === "shapeBuilder") stopShapeBuilder();
});

/** Hover: which region is under the pointer. */
export function builderHover(clientX: number, clientY: number, alt: boolean) {
  const b = builderFaces();
  if (!b) return;
  const space = spaceOf(b.parent);
  if (!space) return;
  const i = b.faces.faceAt(space.toLocal({ x: clientX, y: clientY }));
  if (i !== b.hover || alt !== b.deleting) {
    b.hover = i;
    if (!b.picked.length) b.deleting = alt;
    changed();
  }
}

/** Click or drag across regions: merge them (Alt: delete them) when the pointer comes up. */
export function builderPointerDown(e: ReactPointerEvent): boolean {
  const b = builderFaces();
  if (!b || e.button !== 0) return false;
  const space = spaceOf(b.parent);
  if (!space) return false;
  e.preventDefault();
  b.deleting = e.altKey;
  b.picked = [];
  b.points = [];
  const add = (x: number, y: number) => {
    const p = space.toLocal({ x, y });
    const i = b.faces.faceAt(p);
    if (i >= 0 && !b.picked.includes(i)) {
      b.picked.push(i);
      b.points.push(p);
      changed();
    }
    if (i !== b.hover) {
      b.hover = i;
      changed();
    }
  };
  add(e.clientX, e.clientY);
  const move = (ev: PointerEvent) => {
    // Sample along the way so a quick drag doesn't skip a region.
    for (const c of ev.getCoalescedEvents?.() ?? [ev]) add(c.clientX, c.clientY);
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    const points = b.points;
    const mode = b.deleting ? "delete" : "merge";
    b.picked = [];
    b.points = [];
    changed();
    if (!points.length || builder !== b) return;
    try {
      const out = buildShapes(doc, b.ids, points, mode, LOCAL, { rects: rectsFor(b.ids) });
      undoManager.stopCapturing();
      b.ids = out.ids;
      b.version = -1; // the regions changed
      if (!out.ids.length) st().setTool("move");
      else if (out.ids.length < 2) {
        // One shape left: nothing more to build.
        st().select(out.ids);
        st().setTool("move");
      } else st().select(out.ids);
    } catch (err) {
      st().notify((err as Error).message);
    }
    changed();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
  return true;
}

// ---------- boolean preview ----------

let preview: { op: BoolOp; ids: string[] } | null = null;
/** Show (or clear) what a boolean operation would make of the selection, on the canvas. */
export function setBooleanPreview(op: BoolOp | null) {
  const ids = op ? topLevelOnly(st().selection.filter((id) => getNode(doc, id))) : [];
  const next = op && ids.length >= 2 ? { op, ids } : null;
  if (JSON.stringify(next) === JSON.stringify(preview)) return;
  preview = next;
  changed();
}

/** The previewed result: path data in its parent's coordinates. */
export function booleanPreview(): { d: string; rule: "nonzero" | "evenodd"; parent: string } | null {
  if (!preview || !geometryReady()) return null;
  const { op, ids } = preview;
  // Only while it's still what's selected (it isn't once the operation ran).
  const sel = topLevelOnly(st().selection.filter((id) => getNode(doc, id)));
  if (sel.length !== ids.length || sel.some((id, i) => id !== ids[i])) return null;
  const parent = parentOf(getNode(doc, ids[0])!);
  if (!parent || ids.some((id) => parentOf(getNode(doc, id)!) !== parent)) return null;
  try {
    const rects = rectsFor(ids);
    const order = (getNode(doc, parent)!.get("children") as { toArray(): string[] }).toArray();
    const sorted = [...ids].sort((a, b) => order.indexOf(a) - order.indexOf(b));
    const shapes = sorted.map((id) => areaOf(doc, id, rects)).filter((s): s is NonNullable<typeof s> => !!s);
    const r = combine(
      shapes.map((s) => ({ d: serializePath(s.path), rule: s.rule })),
      op,
    );
    return { d: r.d, rule: r.rule ?? "nonzero", parent };
  } catch {
    return null;
  }
}
