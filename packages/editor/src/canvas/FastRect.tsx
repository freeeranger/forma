/**
 * A rectangle that follows the pointer (a marquee, a shape being drawn, the minimap's view): its fill and
 * edges are 1px boxes on their own compositor layers, placed and sized with transforms. Moving it changes
 * no layout and paints nothing; on a big design every repaint walks every layer in view.
 */
import type { Rect } from "../state/store";

const PART = "absolute top-0 left-0 size-px origin-top-left will-change-transform";

/** Whole device pixels: a compositor layer between pixels is resampled (soft edges). */
const snap = (v: number) => {
  const dpr = typeof devicePixelRatio === "number" && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.round(v * dpr) / dpr;
};

export function FastRect({
  r,
  className,
  fill,
  edge,
  width = 1,
}: {
  r: Rect;
  /** On the wrapper, which covers its parent (a hook for tests and code). */
  className: string;
  /** Background classes for the inside and the edges. */
  fill: string;
  edge: string;
  /** Edge width in px (drawn inside the rect). */
  width?: number;
}) {
  const x = snap(r.x);
  const y = snap(r.y);
  const w = Math.max(0, snap(r.x + r.w) - x);
  const h = Math.max(0, snap(r.y + r.h) - y);
  const t = Math.min(width, w / 2, h / 2);
  const at = (px: number, py: number, sx: number, sy: number) => ({ transform: `translate(${px}px, ${py}px) scale(${sx}, ${sy})` });
  return (
    <div className={`${className} pointer-events-none absolute inset-0`} aria-hidden>
      <div className={`${PART} ${fill}`} style={at(x, y, w, h)} />
      <div className={`${PART} ${edge}`} style={at(x, y, w, t)} />
      <div className={`${PART} ${edge}`} style={at(x, y + h - t, w, t)} />
      <div className={`${PART} ${edge}`} style={at(x, y, t, h)} />
      <div className={`${PART} ${edge}`} style={at(x + w - t, y, t, h)} />
    </div>
  );
}
