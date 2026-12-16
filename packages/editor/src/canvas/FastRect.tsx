/**
 * A rectangle that follows the pointer (a marquee, a shape being drawn, the minimap's view). It sits on its
 * own compositor layer, placed with a transform and sized in a contained box: a move or resize lays out and
 * repaints only the rectangle, never the design under it (on a big design every repaint walks every layer
 * in view).
 *
 * Not 1px boxes stretched with scale(): with a fractional device pixel ratio (an interface scale like 110%)
 * Chromium draws those away from where they are, the edges drifting off the fill.
 */
import type { Rect } from "../state/store";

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
  return (
    <div className={`${className} pointer-events-none absolute inset-0 overflow-hidden`} aria-hidden>
      <div
        className={`absolute top-0 left-0 contain-strict will-change-transform ${fill}`}
        style={{ transform: `translate(${x}px, ${y}px)`, width: w, height: h }}
      >
        <div className={`absolute inset-x-0 top-0 ${edge}`} style={{ height: t }} />
        <div className={`absolute inset-x-0 bottom-0 ${edge}`} style={{ height: t }} />
        <div className={`absolute inset-y-0 left-0 ${edge}`} style={{ width: t }} />
        <div className={`absolute inset-y-0 right-0 ${edge}`} style={{ width: t }} />
      </div>
    </div>
  );
}
