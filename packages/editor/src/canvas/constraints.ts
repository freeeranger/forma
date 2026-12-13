/**
 * Constraints for absolutely positioned layers: how a layer keeps its place when its parent
 * changes size, written as plain CSS.
 *
 *   left        left: X; width: W              right      right: R; width: W
 *   left-right  left: X; right: R (width auto) center     left: calc(50% + Dpx); width: W
 *   scale       left: X%; width: W%
 *
 * (and the same vertically with top/bottom/height). Moving or resizing a layer rewrites its
 * position in the same terms, so a layer pinned to the right stays pinned to the right.
 */
import { elementFor } from "./renderer";
import { geometryStyle, isUnset } from "../state/styleTarget";

export type HConstraint = "left" | "right" | "left-right" | "center" | "scale";
export type VConstraint = "top" | "bottom" | "top-bottom" | "center" | "scale";
export type Constraints = { h: HConstraint; v: VConstraint };
/** A layer's box in its containing block (the parent's padding box), in CSS px. */
export type Box = { x: number; y: number; w: number; h: number };

const isCalcCenter = (v: string | undefined) => !!v && /^calc\(\s*50%/.test(v);
const isPercent = (v: string | undefined) => !!v && /^-?\d*\.?\d+%$/.test(v.trim());

function axisOf(start: string | undefined, end: string | undefined, size: string | undefined) {
  if (start && end && !size) return "both" as const;
  if (isCalcCenter(start)) return "center" as const;
  if (isPercent(start) || (isPercent(size) && !end)) return "scale" as const;
  if (end && !start) return "end" as const;
  return "start" as const;
}

/** The constraints a layer's position expresses (at the breakpoint being edited, if any). */
export function constraintsOf(id: string): Constraints {
  const st = geometryStyle(id);
  const g = (p: string) => (isUnset(st.get(p)) ? undefined : st.get(p));
  const h = axisOf(g("left"), g("right"), g("width"));
  const v = axisOf(g("top"), g("bottom"), g("height"));
  return {
    h: ({ start: "left", end: "right", both: "left-right", center: "center", scale: "scale" } as const)[h],
    v: ({ start: "top", end: "bottom", both: "top-bottom", center: "center", scale: "scale" } as const)[v],
  };
}

const px = (n: number) => `${Math.round(n)}px`;
const pct = (n: number) => `${Math.round(n * 100) / 100}%`;
const center = (offset: number) => {
  const o = Math.round(offset);
  return o === 0 ? "50%" : `calc(50% ${o < 0 ? "-" : "+"} ${Math.abs(o)}px)`;
};

/**
 * Styles that place `box` inside a parent of size (pw, ph) under the given constraints.
 * `size`: also write the width/height (a resize); a move leaves sizes alone unless the
 * constraint is defined by them (stretch clears the size, scale keeps it in %).
 */
export function placeStyles(
  c: Constraints,
  box: Box,
  parent: { w: number; h: number },
  sizes: boolean | { w: boolean; h: boolean } = true,
): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  const want = typeof sizes === "boolean" ? { w: sizes, h: sizes } : sizes;
  const axis = (
    kind: "start" | "end" | "both" | "center" | "scale",
    pos: number,
    len: number,
    total: number,
    [start, end, dim]: [string, string, string],
  ) => {
    const size = dim === "width" ? want.w : want.h;
    switch (kind) {
      case "start":
        out[start] = px(pos);
        out[end] = null;
        if (size) out[dim] = px(len);
        break;
      case "end":
        out[end] = px(total - pos - len);
        out[start] = null;
        if (size) out[dim] = px(len);
        break;
      case "both":
        out[start] = px(pos);
        out[end] = px(total - pos - len);
        out[dim] = null;
        break;
      case "center":
        // The layer's left edge, measured from the parent's center: stays put as the parent grows.
        out[start] = center(pos - total / 2);
        out[end] = null;
        if (size) out[dim] = px(len);
        break;
      case "scale":
        out[start] = total ? pct((pos / total) * 100) : px(pos);
        out[end] = null;
        out[dim] = total ? pct((len / total) * 100) : px(len);
        break;
    }
  };
  const hk = ({ left: "start", right: "end", "left-right": "both", center: "center", scale: "scale" } as const)[c.h];
  const vk = ({ top: "start", bottom: "end", "top-bottom": "both", center: "center", scale: "scale" } as const)[c.v];
  axis(hk, box.x, box.w, parent.w, ["left", "right", "width"]);
  axis(vk, box.y, box.h, parent.h, ["top", "bottom", "height"]);
  return out;
}

/** A layer's current box in its containing block, and that block's size. */
export function measure(id: string): { box: Box; parent: { w: number; h: number } } | null {
  const el = elementFor(id);
  const cb = el?.offsetParent as HTMLElement | null;
  if (!el || !cb) return null;
  return {
    box: { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight },
    parent: { w: cb.clientWidth, h: cb.clientHeight },
  };
}

/** Styles that keep a layer exactly where it is under new constraints. */
export function restyleFor(id: string, c: Constraints): Record<string, string | null> | null {
  const m = measure(id);
  if (!m) return null;
  // Changing a constraint keeps the size the layer has now (stretch and scale define their own).
  return placeStyles(c, m.box, m.parent, true);
}
