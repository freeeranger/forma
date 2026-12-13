/**
 * Which layer a click selects, Figma-style:
 * - First click in a frame selects its top-level layer.
 * - Clicking inside the selection keeps it (so you can drag it).
 * - Clicking elsewhere selects at the same depth as the current selection.
 * - Double-click (or Cmd/Ctrl+click) goes deeper; double-click on the selected text layer edits it.
 * Locked layers can't be picked on the canvas; the click goes to their parent.
 */
import { attrsOf, childrenOf, getNode, isFrame, isVectorShape, parentOf } from "@design/core";
import { doc } from "../state/doc";
import { frameHosts } from "./renderer";

/** Ancestors from the frame down to `id` (inclusive). */
export function chainOf(id: string): string[] {
  const out: string[] = [];
  let cur: string | null = id;
  while (cur) {
    out.unshift(cur);
    const n = getNode(doc, cur);
    if (!n || isFrame(n)) break;
    cur = parentOf(n);
  }
  return out;
}

export const hasAttr = (id: string, attr: string) => !!attrsOf(getNode(doc, id)!)?.has(attr);
export const isLocked = (id: string) => getNode(doc, id) !== undefined && hasAttr(id, "data-locked");
export const isHidden = (id: string) => getNode(doc, id) !== undefined && hasAttr(id, "hidden");

/** A line layer (core/shapes.ts): a box with the SVG that draws it inside. */
export const isLine = (id: string) => attrsOf(getNode(doc, id)!)?.get("data-shape") === "line";
/** A vector, polygon or star (core/vector.ts). */
export const isVector = (id: string) => isVectorShape(attrsOf(getNode(doc, id)!)?.get("data-shape"));
/** Shapes drawn by an SVG inside a box: their insides aren't layers. */
const isDrawnShape = (id: string) => isLine(id) || isVector(id);

/** A paragraph inside a text layer (core setText): part of the text, not a layer. */
export const isParagraph = (id: string) => getNode(doc, id)?.get("tag") === "span" && !!attrsOf(getNode(doc, id)!)?.has("data-p");

/** Parts of a shape (the SVG inside a line, the paths of an icon) aren't layers you pick: the shape is. */
function shapeRoot(id: string): string {
  const chain = chainOf(id);
  const para = chain.findIndex(isParagraph);
  if (para > 0) return chain[para - 1];
  const line = chain.find((a) => getNode(doc, a) && isDrawnShape(a));
  if (line) return line;
  return chain.find((a) => tagOf(a) === "svg") ?? id;
}

/** The layer under a pointer event: { id, label } where label = clicked a frame's name tag. */
export function hitFromEvent(e: Event): { id: string; label: boolean } | null {
  for (const t of e.composedPath()) {
    if (!(t instanceof Element)) continue;
    const label = t.getAttribute("data-frame-label");
    if (label) return { id: label, label: true };
    const id = t.getAttribute("data-id");
    if (id && getNode(doc, id)) return unlocked(shapeRoot(id));
    if (t.classList.contains("viewport")) break;
  }
  return null;
}

/**
 * The ends of a line layer on screen (client coordinates). Turning a box keeps its center, so
 * the ends are the center ± half the length along the angle (getScreenCTM disagrees between
 * engines about CSS transforms).
 */
export function lineEndsOnScreen(id: string): { a: DOMPoint; b: DOMPoint } | null {
  const el = [...frameHosts()].map((h) => h.shadowRoot?.querySelector(`[data-id="${CSS.escape(id)}"]`)).find(Boolean) as
    | HTMLElement
    | undefined;
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const parent = el.parentElement;
  const k = parent?.offsetWidth ? parent.getBoundingClientRect().width / parent.offsetWidth : 1;
  const rot = getComputedStyle(el).rotate;
  const deg = rot && rot !== "none" ? parseFloat(rot.split(" ").pop()!) || 0 : 0;
  const t = (deg * Math.PI) / 180;
  const half = (el.offsetWidth * k) / 2;
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  return {
    a: new DOMPoint(cx - half * Math.cos(t), cy - half * Math.sin(t)),
    b: new DOMPoint(cx + half * Math.cos(t), cy + half * Math.sin(t)),
  };
}

/** A line layer within `tolerance` screen pixels of a point, if any (the nearest). */
export function lineNear(x: number, y: number, tolerance = 6): string | null {
  let best: string | null = null;
  let bestD = tolerance;
  for (const host of frameHosts()) {
    for (const el of host.shadowRoot?.querySelectorAll('[data-shape="line"]') ?? []) {
      const id = el.getAttribute("data-id");
      if (!id || !getNode(doc, id) || isLocked(id) || isHidden(id)) continue;
      const ends = lineEndsOnScreen(id);
      if (!ends) continue;
      const { a, b } = ends;
      const dx = b.x - a.x,
        dy = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy));
      if (d <= bestD) {
        bestD = d;
        best = id;
      }
    }
  }
  return best;
}

/** The deepest layer at a screen point. */
export function hitAtPoint(x: number, y: number, hosts: Iterable<HTMLElement>): string | null {
  for (const host of hosts) {
    const r = host.getBoundingClientRect();
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
    for (const el of host.shadowRoot?.elementsFromPoint(x, y) ?? []) {
      const id = el.getAttribute("data-id");
      if (id && getNode(doc, id)) return unlocked(shapeRoot(id))?.id ?? null;
    }
  }
  return null;
}

function unlocked(id: string): { id: string; label: false } | null {
  const chain = chainOf(id);
  const i = chain.findIndex(isLocked);
  if (i === 0) return null;
  return { id: i > 0 ? chain[i - 1] : id, label: false };
}

export function resolveClick(hit: string, selection: string[]): string {
  const chain = chainOf(hit);
  for (const s of selection) if (chain.includes(s)) return s;
  let depth = 0;
  for (const s of selection) {
    const ancestors = chainOf(s).slice(0, -1);
    for (let i = chain.length - 1; i >= 0; i--) {
      if (ancestors.includes(chain[i])) {
        depth = Math.max(depth, i);
        break;
      }
    }
  }
  return chain[Math.min(depth + 1, chain.length - 1)];
}

/** One level deeper than the current selection, towards `hit`. */
export function deeper(hit: string, selection: string[]): string {
  const chain = chainOf(hit);
  for (const s of selection) {
    const i = chain.indexOf(s);
    if (i >= 0) return chain[Math.min(i + 1, chain.length - 1)];
  }
  return resolveClick(hit, selection);
}

const NOT_CONTAINERS = new Set(["img", "svg", "video", "canvas", "input", "textarea", "select", "br", "hr", "iframe", "picture", "audio"]);
const TEXT_TAGS = new Set([
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "span",
  "a",
  "label",
  "li",
  "strong",
  "em",
  "b",
  "i",
  "small",
  "button",
  "blockquote",
  "figcaption",
  "code",
  "dt",
  "dd",
  "td",
  "th",
]);

export const tagOf = (id: string) => String(getNode(doc, id)?.get("tag") ?? "");
const isText = (id: string) => getNode(doc, id)?.get("type") === "text";
/** A layer's child layers (a line's insides aren't layers). */
export const elementChildren = (id: string) =>
  isDrawnShape(id) || tagOf(id) === "select"
    ? []
    : (childrenOf(getNode(doc, id)!)?.toArray() ?? []).filter((c) => getNode(doc, c)?.get("type") === "element" && !isParagraph(c));

function insideSvg(id: string): boolean {
  return chainOf(id)
    .slice(0, -1)
    .some((a) => tagOf(a) === "svg");
}

/** Can other layers be dropped into this one? */
export function isContainer(id: string): boolean {
  const n = getNode(doc, id);
  if (n?.get("type") !== "element") return false;
  if (isFrame(n)) return true;
  if (NOT_CONTAINERS.has(tagOf(id)) || insideSvg(id) || isDrawnShape(id) || attrsOf(n)?.get("data-shape") === "ellipse") return false;
  const kids = childrenOf(n)?.toArray() ?? [];
  if (kids.some((k) => isText(k) || isParagraph(k))) return false;
  return !(kids.length === 0 && TEXT_TAGS.has(tagOf(id)));
}

/** Can this layer's text be edited in place? */
export function isTextEditable(id: string): boolean {
  const n = getNode(doc, id);
  if (n?.get("type") !== "element" || isFrame(n)) return false;
  if (NOT_CONTAINERS.has(tagOf(id)) || insideSvg(id)) return false;
  const kids = childrenOf(n)?.toArray() ?? [];
  if (kids.length === 0) return TEXT_TAGS.has(tagOf(id));
  return kids.every((k) => isText(k) || isParagraph(k));
}

export function isTextLayer(id: string): boolean {
  const n = getNode(doc, id);
  if (!n || isFrame(n)) return false;
  const kids = childrenOf(n)?.toArray() ?? [];
  return (kids.length > 0 && kids.some((k) => isText(k) || isParagraph(k))) || (kids.length === 0 && TEXT_TAGS.has(tagOf(id)));
}

/** Keep only the outermost of the given layers (drop ones inside others), in document order. */
export function topLevelOnly(ids: string[]): string[] {
  const set = new Set(ids);
  return ids.filter(
    (id) =>
      !chainOf(id)
        .slice(0, -1)
        .some((a) => set.has(a)),
  );
}
