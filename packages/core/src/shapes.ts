/**
 * Shapes that are plain HTML and CSS underneath.
 *
 * Ellipse: a box with border-radius: 50% (fill, stroke and effects work as on any layer).
 *
 * Line and arrow: a box as long as the line and as tall as its stroke, turned with `rotate`
 * around its left middle (where the line starts). The stroke is CSS on the box (stroke,
 * stroke-width, stroke-dasharray…, inherited by the SVG inside), so it's edited like any
 * other style. Inside, an SVG draws the line across the middle and the arrowheads at the ends:
 *
 *   <div data-shape="line" data-heads="end" style="position: absolute; left: 40px; top: 99px;
 *        width: 200px; height: 2px; rotate: 30deg; transform-origin: 0 50%; stroke: #1e1e1e;
 *        stroke-width: 2px; fill: none; …">
 *     <svg …><line x1="0" y1="50%" x2="100%" y2="50%"/><svg x="100%" y="50%" overflow="visible">
 *       <polyline points="-10,-6 0,0 -10,6"/></svg></svg>
 *   </div>
 *
 * (A wrapper div rather than a bare <svg>: HTML boxes have offsets, so constraints, moving
 * and resizing treat a line like any other layer.)
 */

import type * as Y from "yjs";
import { attrsOf, childrenOf, styleOf } from "./doc";
import { deleteSubtree, insertHTML, requireElement } from "./ops";

export type Heads = "none" | "start" | "end" | "both";
export type Point = { x: number; y: number };

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** Arrowhead size for a stroke width: long enough to read at 1px, not huge at 8px. */
export function headSize(strokeWidth: number) {
  return { len: round(strokeWidth * 3 + 4), half: round(strokeWidth * 2 + 2) };
}

/** The SVG inside a line layer (the line, and an open arrowhead at each end that has one). */
export function lineInnerHTML(strokeWidth: number, heads: Heads): string {
  const { len, half } = headSize(strokeWidth);
  const head = (at: "start" | "end") => {
    const d = at === "end" ? -len : len;
    return `<svg x="${at === "end" ? "100%" : "0"}" y="50%" overflow="visible"><polyline points="${d},${-half} 0,0 ${d},${half}"></polyline></svg>`;
  };
  const ends = (heads === "start" || heads === "both" ? head("start") : "") + (heads === "end" || heads === "both" ? head("end") : "");
  return `<svg style="display: block; width: 100%; height: 100%; overflow: visible"><line x1="0" y1="50%" x2="100%" y2="50%"></line>${ends}</svg>`;
}

/** left/top/width/rotate for a line from a to b (in its parent's coordinates). */
export function lineGeometry(a: Point, b: Point, strokeWidth: number): Record<string, string> {
  const len = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
  const angle = round((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI, 2);
  return {
    left: `${round(a.x)}px`,
    top: `${round(a.y - strokeWidth / 2)}px`,
    width: `${round(len)}px`,
    height: `${round(strokeWidth)}px`,
    rotate: angle ? `${angle}deg` : "0deg",
  };
}

/** The ends of a line layer from its geometry (inverse of lineGeometry). */
export function lineEnds(left: number, top: number, width: number, height: number, rotateDeg: number): { a: Point; b: Point } {
  const a = { x: left, y: top + height / 2 };
  const r = (rotateDeg * Math.PI) / 180;
  return { a, b: { x: a.x + width * Math.cos(r), y: a.y + width * Math.sin(r) } };
}

export const LINE_STYLE =
  "transform-origin: 0 50%; stroke: #1e1e1e; stroke-width: 2px; stroke-linecap: round; stroke-linejoin: round; fill: none";

/** A whole line layer. `absolute`: placed from a to b; otherwise a horizontal line in the flow (a divider). */
export function lineHTML(opts: {
  name?: string;
  heads?: Heads;
  a?: Point;
  b?: Point;
  length?: number;
  strokeWidth?: number;
  color?: string;
}): string {
  const sw = opts.strokeWidth ?? 2;
  const heads = opts.heads ?? "none";
  const geometry =
    opts.a && opts.b
      ? Object.entries({ position: "absolute", ...lineGeometry(opts.a, opts.b, sw) })
          .map(([k, v]) => `${k}: ${v}`)
          .join("; ")
      : `width: ${opts.length ?? 200}px; height: ${sw}px; flex-shrink: 0`;
  const style = `${geometry}; ${LINE_STYLE.replace("#1e1e1e", opts.color ?? "#1e1e1e").replace("stroke-width: 2px", `stroke-width: ${sw}px`)}`;
  const name = opts.name ?? (heads === "none" ? "Line" : "Arrow");
  return `<div data-name="${name}" data-shape="line"${heads === "none" ? "" : ` data-heads="${heads}"`} style="${style}">${lineInnerHTML(sw, heads)}</div>`;
}

/**
 * Redraw a line layer's insides for its arrowheads and stroke width (the heads are sized to
 * the stroke). Also keeps the box as tall as the stroke, so the line stays centered on it.
 */
export function updateLine(doc: Y.Doc, id: string, opts: { heads?: Heads; strokeWidth?: number }, origin: unknown) {
  const n = requireElement(doc, id);
  const attrs = attrsOf(n)!;
  const heads = opts.heads ?? (attrs.get("data-heads") as Heads | undefined) ?? "none";
  const sw = opts.strokeWidth ?? (parseFloat(styleOf(n)?.get("stroke-width") ?? "") || 2);
  doc.transact(() => {
    const kids = childrenOf(n)!;
    for (const c of kids.toArray()) deleteSubtree(doc, c);
    kids.delete(0, kids.length);
    if (heads === "none") attrs.delete("data-heads");
    else attrs.set("data-heads", heads);
    if (opts.strokeWidth !== undefined) {
      const style = styleOf(n)!;
      // Keep the line where it is: the box grows around its middle.
      const top = parseFloat(style.get("top") ?? "");
      const h = parseFloat(style.get("height") ?? "");
      if (Number.isFinite(top) && Number.isFinite(h)) style.set("top", `${round(top + h / 2 - sw / 2)}px`);
      style.set("height", `${round(sw)}px`);
      style.set("stroke-width", `${round(sw)}px`);
    }
    insertHTML(doc, id, lineInnerHTML(sw, heads), 0, origin);
  }, origin);
}
