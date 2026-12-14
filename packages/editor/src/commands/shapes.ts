/**
 * Shape commands: boolean groups, flatten, outline stroke, divide, masks and outlined text
 * (core/geometry/shapeops.ts does the work; this measures what flex and flow place, outlines
 * text first, and keeps the selection on the result).
 */
import {
  attrsOf,
  booleanLayers,
  childrenOf,
  divideLayers,
  flattenLayers,
  geometryReady,
  getNode,
  isFrame,
  isResultSvg,
  isTextLayer as coreIsText,
  maskLayers,
  outlineStroke,
  outlineText,
  parentOf,
  releaseMask,
  setAttributes,
  shapeable,
  styleOf,
  ungroupBoolean,
  type BoolOp,
  type MaskType,
  type Rects,
} from "@design/core";
import { doc, LOCAL, undoManager } from "../state/doc";
import { storeOutlines, systemFamilies } from "../state/geometry";
import { canEdit, useEditor } from "../state/store";
import { elementFor } from "../canvas/renderer";
import { isBoolean, isMaskGroup, topLevelOnly } from "../canvas/selection";
import { setBooleanPreview } from "../canvas/shapeBuilder";

const st = () => useEditor.getState();
const selected = () => topLevelOnly(st().selection.filter((id) => getNode(doc, id)));

export const OP_LABELS: Record<BoolOp, string> = {
  union: "Union",
  subtract: "Subtract",
  intersect: "Intersect",
  exclude: "Exclude",
};

/** Layers that share one parent and can be shapes (not frames, not a group's result). */
function shapeSelection(): string[] | null {
  const ids = selected();
  if (!ids.length || ids.some((id) => !shapeable(doc, id))) return null;
  const parents = new Set(ids.map((id) => parentOf(getNode(doc, id)!)));
  return parents.size === 1 ? ids : null;
}

/** Can the selection become a boolean group (or switch one's operation)? */
export const canBoolean = () => {
  const ids = shapeSelection();
  return !!ids && (ids.length >= 2 || (ids.length === 1 && isBoolean(ids[0])));
};
export const canFlatten = () => !!shapeSelection();
export const canDivide = () => (shapeSelection()?.length ?? 0) >= 2;
export const canMask = () => {
  const ids = shapeSelection();
  if (!ids) return false;
  if (ids.length >= 2) return true;
  // One layer masks the layers above it.
  const p = parentOf(getNode(doc, ids[0])!);
  const sibs = p ? childrenOf(getNode(doc, p)!)!.toArray() : [];
  return sibs.slice(sibs.indexOf(ids[0]) + 1).some((c) => getNode(doc, c)?.get("type") === "element");
};
export const canReleaseMask = () => selected().some((id) => isMaskGroup(id) || isMaskLayer(id));
/** The first layer in a mask group: the mask. */
export const isMaskLayer = (id: string) => {
  const n = getNode(doc, id);
  const p = n ? parentOf(n) : null;
  if (!p || !isMaskGroup(p)) return false;
  return (
    childrenOf(getNode(doc, p)!)!
      .toArray()
      .find((c) => getNode(doc, c)?.get("type") === "element") === id
  );
};
export const canOutlineStroke = () =>
  selected().some((id) => {
    const s = styleOf(getNode(doc, id)!);
    const shape = attrsOf(getNode(doc, id)!)?.get("data-shape");
    if (shape === "line") return true;
    if (parseFloat(s?.get("stroke-width") ?? "0") > 0 && s?.get("stroke") && s.get("stroke") !== "none") return true;
    const el = elementFor(id);
    return !!el && parseFloat(getComputedStyle(el).borderTopWidth) > 0 && getComputedStyle(el).borderTopStyle !== "none";
  });
export const canOutlineText = () => selected().some((id) => coreIsText(doc, id));

/** Each layer's layout box in its parent (before transforms), for layers flex or flow places. */
export function rectsFor(ids: string[]): Rects {
  const rects: Rects = {};
  for (const id of ids) {
    const el = elementFor(id);
    const p = parentOf(getNode(doc, id)!);
    const pEl = p ? elementFor(p) : null;
    if (!el || !pEl || !p) continue;
    if (el.offsetParent === pEl) rects[id] = { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
    else {
      const k = pEl.offsetWidth ? pEl.getBoundingClientRect().width / pEl.offsetWidth : 1;
      const r = el.getBoundingClientRect(),
        pr = pEl.getBoundingClientRect();
      rects[id] = {
        x: (r.left - pr.left) / k - pEl.clientLeft,
        y: (r.top - pr.top) / k - pEl.clientTop,
        w: el.offsetWidth,
        h: el.offsetHeight,
      };
    }
    rects[p] = { x: 0, y: 0, w: pEl.clientWidth, h: pEl.clientHeight };
  }
  return rects;
}

/** Run a shape change as one undo step, with errors as a toast. */
async function run(fn: () => string[] | undefined, texts: string[] = []) {
  if (!canEdit()) return st().notify("You can only view this file.");
  if (!geometryReady()) return st().notify("Shape tools are still loading; try again in a moment.");
  try {
    if (texts.length) {
      await storeOutlines(texts, LOCAL);
      const stand = systemFamilies(texts);
      if (stand.length) st().notify(`${stand.join(", ")} is a system font: its outline uses Inter. Pick a web font to outline it exactly.`);
    }
    const out = fn();
    undoManager.stopCapturing();
    if (out?.length) st().select(out);
  } catch (e) {
    st().notify((e as Error).message);
  }
}

const textsIn = (ids: string[]) => ids.filter((id) => coreIsText(doc, id));

/** Combine the selection into a boolean group, or switch the selected group's operation. */
export function booleanSelection(op: BoolOp) {
  setBooleanPreview(null);
  const ids = shapeSelection();
  if (!ids) return st().notify("Select two or more shapes in the same group or frame.");
  if (ids.length === 1 && isBoolean(ids[0])) return setBooleanOp(ids, op);
  return run(() => [booleanLayers(doc, ids, op, LOCAL, { rects: rectsFor(ids) })], textsIn(ids));
}

export function setBooleanOp(ids: string[], op: BoolOp) {
  if (!canEdit()) return;
  doc.transact(() => {
    for (const id of ids) if (isBoolean(id)) setAttributes(doc, id, { "data-op": op, ...renameFor(id, op) }, LOCAL);
  }, LOCAL);
  undoManager.stopCapturing();
}

/** Keep an automatic name ("Union") in step with the operation; leave a name you gave alone. */
function renameFor(id: string, op: BoolOp): Record<string, string> {
  const name = attrsOf(getNode(doc, id)!)?.get("data-name");
  return !name || Object.values(OP_LABELS).includes(name) ? { "data-name": OP_LABELS[op] } : {};
}

export function flattenSelection() {
  const ids = shapeSelection();
  if (!ids) return st().notify("Select shapes in the same group or frame to flatten.");
  return run(() => [flattenLayers(doc, ids, LOCAL, { rects: rectsFor(ids) })], textsIn(ids));
}

export function outlineStrokeSelection() {
  const ids = selected().filter((id) => !isFrame(getNode(doc, id)));
  if (!ids.length) return;
  return run(() => outlineStroke(doc, ids, LOCAL, { rects: rectsFor(ids) }));
}

export function outlineTextSelection() {
  const ids = textsIn(selected());
  if (!ids.length) return st().notify("Select text to outline.");
  return run(() => ids.map((id) => outlineText(doc, id, LOCAL, { rects: rectsFor([id]) })), ids);
}

export function divideSelection() {
  const ids = shapeSelection();
  if (!ids || ids.length < 2) return st().notify("Select two or more overlapping shapes to divide.");
  return run(() => [divideLayers(doc, ids, LOCAL, { rects: rectsFor(ids) })]);
}

/** Use as mask: the bottom layer masks the layers above it; on a mask group, release it. */
export function maskSelection(type?: MaskType) {
  const ids = selected();
  if (ids.length === 1 && (isMaskGroup(ids[0]) || isMaskLayer(ids[0]))) return releaseMaskSelection();
  const shapes = shapeSelection();
  if (!shapes) return st().notify("Select layers in the same group or frame: the bottom one becomes the mask.");
  const sorted = [...shapes];
  const order = childrenOf(getNode(doc, parentOf(getNode(doc, sorted[0])!)!)!)!.toArray();
  sorted.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const above =
    sorted.length === 1 ? order.slice(order.indexOf(sorted[0]) + 1).filter((c) => getNode(doc, c)?.get("type") === "element") : [];
  return run(() => [maskLayers(doc, sorted, LOCAL, { type, rects: rectsFor([...sorted, ...above]) })], textsIn([sorted[0]]));
}

export function releaseMaskSelection() {
  const groups = [
    ...new Set(
      selected()
        .map((id) => (isMaskGroup(id) ? id : isMaskLayer(id) ? parentOf(getNode(doc, id)!)! : null))
        .filter((x): x is string => !!x),
    ),
  ];
  if (!groups.length) return;
  return run(() => groups.flatMap((g) => releaseMask(doc, g, LOCAL, rectsFor([g]))));
}

/** Ungroup for boolean and mask groups (their shapes go back where they are now). */
export function ungroupShapes(ids: string[]): string[] {
  return ids.flatMap((id) => ungroupBoolean(doc, id, LOCAL, rectsFor([id])));
}

export const isShapeGroup = (id: string) => isBoolean(id) || isMaskGroup(id);
export { isResultSvg };
