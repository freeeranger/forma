/**
 * Align and distribute, Figma-style. Several layers align to their combined
 * bounds; one layer aligns inside its parent. Frames move on the canvas (x/y),
 * absolute layers by left/top (right/bottom when anchored there).
 *
 * Layers that follow their parent's layout can't be placed freely, so:
 *  - one layer in auto layout aligns across the parent's direction with
 *    align-self, and along it through the parent's alignment (justify-content)
 *    when it's the only layer in the flow; in a grid with justify-/align-self;
 *  - otherwise the action says why it can't run (menus and the panel show it).
 * Every action is one undo step.
 */
import { frameInfo, getNode, isFrame, parentOf, setStyles, styleOf, updateFrame } from "@design/core";
import { doc, LOCAL, undoManager } from "../doc";
import { canEdit, useEditor, type Rect } from "../state";
import { isAbsoluteEl, layerRect, scaleOf, unionRect, viewportEl } from "./geometry";
import { elementFor } from "./renderer";
import { elementChildren, isHidden, isLocked, topLevelOnly } from "./selection";

export type AlignKind = "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom";
export type Axis = "x" | "y";

const AXIS: Record<AlignKind, Axis> = { left: "x", hcenter: "x", right: "x", top: "y", vcenter: "y", bottom: "y" };
/** 0 = start, 0.5 = center, 1 = end. */
const AT: Record<AlignKind, number> = { left: 0, hcenter: 0.5, right: 1, top: 0, vcenter: 0.5, bottom: 1 };

type Item = { id: string; rect: Rect; kind: "frame" | "absolute" | "flow" };
/** What an action would do: `apply` it, or the `reason` it can't. */
type Plan = { apply: () => void; reason?: undefined } | { reason: string; apply?: undefined };

const NOT_FREE = "Some of these layers are placed by their parent's layout. Make them Absolute (Position) to align them.";

/**
 * The align row plans all eight actions on every render: measure the selection once per task
 * (a selection can be hundreds of layers), not once per button.
 */
let measured: Item[] | string | null = null;
function items(): Item[] | string {
  if (measured === null) {
    measured = measureItems();
    queueMicrotask(() => (measured = null));
  }
  return measured;
}

function measureItems(): Item[] | string {
  const vr = viewportEl().getBoundingClientRect();
  const ids = topLevelOnly(useEditor.getState().selection.filter((id) => getNode(doc, id)));
  if (!ids.length) return "Select layers to align them.";
  if (ids.some(isLocked)) return "Locked layers can't move. Unlock them first.";
  const out: Item[] = [];
  for (const id of ids) {
    const el = elementFor(id);
    const rect = layerRect(id, vr);
    if (!el || !rect || isHidden(id)) return "Hidden layers can't be aligned.";
    out.push({ id, rect, kind: isFrame(getNode(doc, id)) ? "frame" : isAbsoluteEl(el) ? "absolute" : "flow" });
  }
  return out;
}

/** Move free layers (frames, absolute layers) by screen-pixel deltas, in one undo step. */
function moveBy(moves: { id: string; dx: number; dy: number }[]) {
  const writes = moves.filter((m) => Math.abs(m.dx) > 0.01 || Math.abs(m.dy) > 0.01).map((m) => {
    const n = getNode(doc, m.id)!;
    if (isFrame(n)) {
      const f = frameInfo(doc, m.id);
      const zoom = useEditor.getState().camera.zoom;
      return () => updateFrame(doc, m.id, { x: Math.round(f.x + m.dx / zoom), y: Math.round(f.y + m.dy / zoom) }, LOCAL);
    }
    const el = elementFor(m.id)!;
    const scale = scaleOf(el);
    const style = styleOf(n)!;
    const cs = getComputedStyle(el);
    const fromRight = style.has("right") && !style.has("left");
    const fromBottom = style.has("bottom") && !style.has("top");
    const x0 = parseFloat(fromRight ? cs.right : cs.left) || 0;
    const y0 = parseFloat(fromBottom ? cs.bottom : cs.top) || 0;
    const dx = m.dx / scale;
    const dy = m.dy / scale;
    const styles: Record<string, string> = {};
    if (Math.abs(dx) > 0.01) styles[fromRight ? "right" : "left"] = `${Math.round(fromRight ? x0 - dx : x0 + dx)}px`;
    if (Math.abs(dy) > 0.01) styles[fromBottom ? "bottom" : "top"] = `${Math.round(fromBottom ? y0 - dy : y0 + dy)}px`;
    return () => setStyles(doc, [m.id], styles, LOCAL);
  });
  commit(() => writes.forEach((w) => w()));
}

function commit(fn: () => void) {
  undoManager.stopCapturing();
  doc.transact(fn, LOCAL);
  undoManager.stopCapturing();
}

/** A parent's padding box (inside its border), where its absolute children sit, in screen pixels. */
function innerRect(id: string): Rect | null {
  const el = elementFor(id);
  if (!el) return null;
  const vr = viewportEl().getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const s = scaleOf(el);
  return { x: r.left - vr.left + el.clientLeft * s, y: r.top - vr.top + el.clientTop * s, w: el.clientWidth * s, h: el.clientHeight * s };
}

export function planAlign(kind: AlignKind): Plan {
  const list = items();
  if (typeof list === "string") return { reason: list };
  const axis = AXIS[kind];
  const at = AT[kind];
  const place = (r: Rect, target: Rect) =>
    axis === "x" ? target.x + (target.w - r.w) * at - r.x : target.y + (target.h - r.h) * at - r.y;

  if (list.length > 1) {
    if (list.some((i) => i.kind === "flow")) return { reason: NOT_FREE };
    const bounds = unionRect(list.map((i) => i.rect))!;
    return {
      apply: () => moveBy(list.map((i) => {
        const d = place(i.rect, bounds);
        return { id: i.id, dx: axis === "x" ? d : 0, dy: axis === "y" ? d : 0 };
      })),
    };
  }

  const [one] = list;
  if (one.kind === "frame") return { reason: "Select two or more frames to align them." };
  const parent = parentOf(getNode(doc, one.id)!);
  const pEl = parent ? elementFor(parent) : null;
  if (!parent || !pEl) return { reason: "This layer has no parent to align in." };
  if (one.kind === "absolute") {
    const target = innerRect(parent)!;
    const d = place(one.rect, target);
    return { apply: () => moveBy([{ id: one.id, dx: axis === "x" ? d : 0, dy: axis === "y" ? d : 0 }]) };
  }
  return planFlow(one.id, parent, pEl, axis, at);
}

/** One layer that follows its parent's layout: align it the way that layout allows. */
function planFlow(id: string, parent: string, pEl: HTMLElement, axis: Axis, at: number): Plan {
  const cs = getComputedStyle(pEl);
  const set = (target: string, styles: Record<string, string>) => ({ apply: () => commit(() => setStyles(doc, [target], styles, LOCAL)) });
  if (cs.display.includes("grid")) {
    const v = ["start", "center", "end"][at * 2];
    return set(id, { [axis === "x" ? "justify-self" : "align-self"]: v });
  }
  if (!cs.display.includes("flex")) {
    return { reason: "This layer is placed by the layout. Make it Absolute (Position), or add auto layout to its parent, to align it." };
  }
  const main: Axis = cs.flexDirection.startsWith("row") ? "x" : "y";
  const edge = (reversed: boolean) => ["flex-start", "center", "flex-end"][(reversed ? 1 - at : at) * 2];
  if (axis !== main) return set(id, { "align-self": edge(cs.flexWrap === "wrap-reverse") });
  // Along the auto layout's direction only the parent's alignment can move it, and that moves every layer in the flow.
  const inFlow = elementChildren(parent).filter((c) => {
    const el = elementFor(c);
    return el && !isAbsoluteEl(el) && getComputedStyle(el).display !== "none";
  });
  if (inFlow.length > 1) {
    return { reason: "Auto layout places this layer along its direction. Reorder it, or change the parent's alignment." };
  }
  return set(parent, { "justify-content": edge(cs.flexDirection.endsWith("reverse")) });
}

export function planDistribute(axis: Axis): Plan {
  const list = items();
  if (typeof list === "string") return { reason: list };
  if (list.length < 3) return { reason: "Select three or more layers to distribute them." };
  if (list.some((i) => i.kind === "flow")) return { reason: NOT_FREE.replace("align", "distribute") };
  const start = (r: Rect) => (axis === "x" ? r.x : r.y);
  const size = (r: Rect) => (axis === "x" ? r.w : r.h);
  // In order of their centers; the first and last stay where they are.
  const sorted = [...list].sort((a, b) => start(a.rect) + size(a.rect) / 2 - (start(b.rect) + size(b.rect) / 2));
  const first = start(sorted[0].rect);
  const last = sorted[sorted.length - 1].rect;
  const total = sorted.reduce((sum, i) => sum + size(i.rect), 0);
  const gap = (start(last) + size(last) - first - total) / (sorted.length - 1);
  let pos = first;
  const moves = sorted.map((i) => {
    const d = pos - start(i.rect);
    pos += size(i.rect) + gap;
    return { id: i.id, dx: axis === "x" ? d : 0, dy: axis === "y" ? d : 0 };
  });
  return { apply: () => moveBy(moves) };
}

/** Run an align / distribute action, or say why it can't run. */
function run(plan: Plan) {
  if (!canEdit()) return useEditor.getState().notify("You can only view this file.");
  if (plan.reason !== undefined) return useEditor.getState().notify(plan.reason);
  plan.apply();
}

export const align = (kind: AlignKind) => run(planAlign(kind));
export const distribute = (axis: Axis) => run(planDistribute(axis));
