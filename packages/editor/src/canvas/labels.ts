import { drawnZoomNow, onDrawnZoom } from "./motion";

/**
 * Frame names above the frames on the canvas: drawn at screen size for the drawn zoom (motion.ts), and
 * shortened with an ellipsis when wider than their frame.
 *
 * Not shortened with overflow and text-overflow: a clip inside the moving canvas makes Chrome repaint
 * every label whenever the zoom changes, and every repaint walks every layer of every frame. Instead a
 * name is measured when the drawn zoom, the name, its width or the fonts change, and a too-long one is
 * drawn shortened by CSS (`data-short`, styles/index.css). The full name stays the label's text.
 */

/** The labels' size on screen, in CSS pixels. */
export const LABEL_PX = 11;

type Label = { name: string; max: number | undefined };
const labels = new Map<HTMLElement, Label>();

/** Starts drawing `label` for a frame named `name`, at most `max` canvas pixels wide; returns a stop function. */
export function trackLabel(label: HTMLElement, name: string, max: number | undefined): () => void {
  const entry = { name, max };
  labels.set(label, entry);
  label.style.setProperty("--zoom", String(drawnZoomNow()));
  fit(label, entry, drawnZoomNow());
  return () => {
    if (labels.get(label) === entry) labels.delete(label);
  };
}

function refit() {
  const zoom = drawnZoomNow();
  const z = String(zoom);
  for (const [label, entry] of labels) {
    label.style.setProperty("--zoom", z);
    fit(label, entry, zoom);
  }
}

onDrawnZoom(refit);
if (typeof document !== "undefined") {
  document.fonts?.addEventListener("loadingdone", () => {
    font = "";
    widths.clear();
    refit();
  });
}

function fit(label: HTMLElement, { name, max }: Label, zoom: number) {
  const short = max === undefined ? undefined : shorten(label, name, max * zoom);
  if (short === undefined) label.removeAttribute("data-short");
  else if (label.getAttribute("data-short") !== short) label.setAttribute("data-short", short);
}

const ELLIPSIS = "…";
// Canvas and DOM text widths can differ by a fraction of a pixel.
const SLACK = 1;

/** `name` cut to fit `room` screen pixels with an ellipsis, or undefined when it fits whole. */
function shorten(label: HTMLElement, name: string, room: number): string | undefined {
  if (measure(label, name) <= room) return undefined;
  const parts = graphemes(name);
  // The longest start that fits with the ellipsis (at least nothing: just the ellipsis).
  let lo = 0;
  let hi = parts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (measure(label, cut(parts, mid)) <= room) lo = mid;
    else hi = mid - 1;
  }
  return cut(parts, lo);
}

const cut = (parts: string[], n: number) => parts.slice(0, n).join("").trimEnd() + ELLIPSIS;

const segmenter = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter() : undefined;
const graphemes = (s: string) => (segmenter ? Array.from(segmenter.segment(s), (g) => g.segment) : Array.from(s));

let context: CanvasRenderingContext2D | null | undefined;
let font = "";
// The same names (and their shortened starts) are measured again at every drawn zoom: remember their widths.
const widths = new Map<string, number>();

function measure(label: HTMLElement, text: string): number {
  const known = widths.get(text);
  if (known !== undefined) return known;
  context ??= document.createElement("canvas").getContext("2d");
  if (!context) return 0;
  if (!font) {
    // Every label has the same font; read it from the page once (again when fonts load).
    const s = getComputedStyle(label);
    font = `${s.fontStyle} ${s.fontWeight} ${LABEL_PX}px ${s.fontFamily}`;
  }
  context.font = font;
  const width = context.measureText(text).width + SLACK;
  if (widths.size > 2000) widths.clear();
  widths.set(text, width);
  return width;
}
