/**
 * What covers the canvas at its edges (the phone's bottom bar, or the sheet over it), in pixels: "fit", "show
 * this" and Follow AI aim for the middle of what's left.
 */
import { viewportEl } from "./geometry";

export type Insets = { top: number; right: number; bottom: number; left: number };
const NONE: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
let insets = NONE;

export const setInsets = (next: Partial<Insets> | null) => {
  insets = next ? { ...NONE, ...next } : NONE;
};
export const getInsets = () => insets;

/** The part of the canvas that can be seen: its offset in the viewport, and its size. */
export function visibleArea() {
  const vp = viewportEl();
  const { top, right, bottom, left } = insets;
  return { x: left, y: top, w: Math.max(1, vp.clientWidth - left - right), h: Math.max(1, vp.clientHeight - top - bottom) };
}
