/**
 * Commands on the selection beyond the basics in editing.ts: copying and pasting properties,
 * pasting in place or over the selection, flipping, selecting matching layers, tidying up,
 * and copying as PNG or SVG.
 */
import {
  childrenOf,
  deleteNodes,
  exportCode,
  frameInfo,
  getNode,
  instanceMain,
  isFrame,
  parentOf,
  pasteHTML,
  setStyles,
  styleOf,
  tokensCss,
  updateFrame,
  isBoard,
} from "@forma/core";
import { constraintsOf, measure, placeStyles } from "../canvas/constraints";
import { isAbsoluteEl, rectOf, scaleOf, unionRect, viewportEl } from "../canvas/geometry";
import { elementFor } from "../canvas/renderer";
import { elementChildren, isHidden, topLevelOnly } from "../canvas/selection";
import { apiUrl } from "../lib/api";
import { isPhone } from "../lib/phone";
import { doc, LOCAL, undoManager } from "../state/doc";
import { currentFrames } from "../state/page";
import { canEdit, useEditor, type Rect } from "../state/store";
import { effectiveStyle, writeGeometry } from "../state/styleTarget";
import { formatKeys } from "./keys";

const state = () => useEditor.getState();
const selected = () => state().selection.filter((id) => getNode(doc, id));

function run(fn: () => void) {
  if (!canEdit()) return state().notify("You can only view this file.");
  try {
    fn();
    undoManager.stopCapturing();
  } catch (e) {
    state().notify((e as Error).message);
  }
}

// ---------- copy / paste properties ----------

/** Where a layer is and how big: not part of its look, so copying properties leaves these alone. */
const GEOMETRY =
  /^(position|inset|left|top|right|bottom|width|height|min-width|max-width|min-height|max-height|aspect-ratio|margin.*|flex|flex-grow|flex-shrink|flex-basis|align-self|justify-self|place-self|order|grid-(area|column|row)(-start|-end)?|z-index|rotate|scale|translate|transform)$/;

let copiedLook: Record<string, string> | null = null;

/** Mod+Alt+C: the selected layer's look (fills, strokes, effects, text, radius, layout inside). */
export function copyProperties() {
  const id = selected()[0];
  if (!id) return;
  const n = getNode(doc, id)!;
  copiedLook = Object.fromEntries([...(styleOf(n)?.entries() ?? [])].filter(([p]) => !GEOMETRY.test(p)));
  state().notify("Copied properties");
}

/** Mod+Alt+V: the copied look onto the selection (its own look goes; position and size stay). */
export function pasteProperties() {
  const look = copiedLook;
  const ids = selected();
  if (!ids.length) return;
  if (!look)
    return state().notify(isPhone() ? "Copy a layer's properties first." : `Copy a layer's properties first (${formatKeys("Mod+Alt+C")}).`);
  run(() => {
    doc.transact(() => {
      for (const id of ids) {
        const out: Record<string, string | null> = { ...look };
        for (const [p] of styleOf(getNode(doc, id)!)?.entries() ?? []) if (!GEOMETRY.test(p) && !(p in look)) out[p] = null;
        setStyles(doc, [id], out, LOCAL);
      }
    }, LOCAL);
  });
}

export const hasCopiedProperties = () => copiedLook !== null;

// ---------- paste in place / paste to replace ----------

/** What this editor copied last: the HTML, and where each copied layer came from. */
type Copied = { html: string; parents: (string | null)[]; frames: { x: number; y: number }[] };
let copied: Copied | null = null;

/** Called by copy and cut: remember where the layers were, for paste in place. */
export function rememberCopy(html: string, ids: string[]) {
  copied = {
    html,
    parents: ids.map((id) => (isFrame(getNode(doc, id)) ? null : parentOf(getNode(doc, id)!))),
    frames: ids.filter((id) => isFrame(getNode(doc, id))).map((id) => frameInfo(doc, id)),
  };
}

/** The clipboard's HTML: the system clipboard when it can be read, else what this editor copied. */
async function clipboardHTML(): Promise<string | null> {
  try {
    if (navigator.clipboard?.read) {
      for (const item of await navigator.clipboard.read()) {
        if (item.types.includes("text/html")) return await (await item.getType("text/html")).text();
        if (item.types.includes("text/plain")) return await (await item.getType("text/plain")).text();
      }
    } else if (navigator.clipboard?.readText) return await navigator.clipboard.readText();
  } catch {
    // not allowed to read it: what we copied ourselves
  }
  return copied?.html ?? null;
}

/** Mod+Shift+V: paste where the copied layers were (same container, same place; frames at their x/y). */
export async function pasteInPlace(fromEvent?: string) {
  const html = fromEvent ?? (await clipboardHTML());
  if (!html?.trim()) return;
  const same = copied && sameMarkup(copied.html, html) ? copied : null;
  run(() => {
    let ids: string[] = [];
    doc.transact(() => {
      const parent = same?.parents.find((p) => p && getNode(doc, p)) ?? null;
      ids = pasteHTML(doc, html, parent ? { parentId: parent } : null, LOCAL, { page: state().page ?? undefined }).ids;
      // Frames back at the copied frames' places.
      let f = 0;
      for (const id of ids) {
        if (!isFrame(getNode(doc, id)) || !same) continue;
        const at = same.frames[f++];
        if (at) updateFrame(doc, id, { x: at.x, y: at.y }, LOCAL);
      }
    }, LOCAL);
    if (ids.length) state().select(ids);
  });
}

const sameMarkup = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();

/** Mod+Shift+R: the clipboard's layers replace each selected layer (same place, same container). */
export async function pasteToReplace() {
  const targets = topLevelOnly(selected());
  if (!targets.length) return;
  const html = await clipboardHTML();
  if (!html?.trim()) return state().notify("Nothing to paste: copy a layer first.");
  run(() => {
    const out: string[] = [];
    doc.transact(() => {
      for (const t of targets) {
        const n = getNode(doc, t)!;
        if (isFrame(n)) {
          const f = frameInfo(doc, t);
          const ids = pasteHTML(doc, html, null, LOCAL, { page: state().page ?? undefined, framePosition: { x: f.x, y: f.y } }).ids;
          out.push(...ids);
        } else {
          const parent = parentOf(n)!;
          const index = childrenOf(getNode(doc, parent)!)!.toArray().indexOf(t);
          const el = elementFor(t);
          const m = el && isAbsoluteEl(el) ? measure(t) : null;
          const ids = pasteHTML(doc, html, { parentId: parent, index }, LOCAL).ids;
          // A free layer's replacement takes its place: its top left where the old one's was.
          if (m)
            for (const id of ids)
              setStyles(doc, [id], { position: "absolute", left: `${m.box.x}px`, top: `${m.box.y}px`, right: null, bottom: null }, LOCAL);
          out.push(...ids);
        }
        deleteNodes(doc, [t], LOCAL);
      }
    }, LOCAL);
    state().select(out);
  });
}

// ---------- flip ----------

/** Shift+H / Shift+V: mirror the selection (the CSS `scale` property, -1 on that axis). */
export function flip(axis: "x" | "y") {
  const ids = topLevelOnly(selected());
  if (!ids.length) return;
  run(() => {
    doc.transact(() => {
      for (const id of ids) {
        const v = effectiveStyle(id).get("scale")?.trim();
        const parts = !v || v === "none" ? [1, 1] : v.split(/\s+/).map((p) => (p.endsWith("%") ? parseFloat(p) / 100 : Number(p)));
        let [sx, sy] = [parts[0] ?? 1, parts[1] ?? parts[0] ?? 1];
        if (axis === "x") sx = -sx;
        else sy = -sy;
        writeGeometry([id], { scale: sx === 1 && sy === 1 ? null : `${sx} ${sy}` });
      }
    }, LOCAL);
  });
}

// ---------- select matching ----------

export type Match = "layers" | "fill" | "stroke" | "font" | "instance";

/** Every layer on the page (frames and what's in them), in order. */
function allLayers(): string[] {
  const out: string[] = [];
  const visit = (id: string) => {
    out.push(id);
    for (const c of elementChildren(id)) visit(c);
  };
  for (const f of currentFrames()) visit(f);
  return out;
}

const STROKE = [
  "border-top-width",
  "border-top-style",
  "border-top-color",
  "outline-style",
  "outline-width",
  "outline-color",
  "stroke",
  "stroke-width",
];
const FONT = ["font-family", "font-size", "font-weight", "font-style"];
const ownText = (el: Element) => [...el.childNodes].some((c) => c.nodeType === Node.TEXT_NODE && c.textContent?.trim());

/** What a layer is compared by, for each kind of match ("" never matches). */
function signature(id: string, by: Match): string {
  const n = getNode(doc, id);
  const el = elementFor(id);
  if (!n || !el) return "";
  const cs = getComputedStyle(el);
  const pick = (props: string[]) => props.map((p) => cs.getPropertyValue(p)).join("|");
  switch (by) {
    case "fill": {
      const fill = el instanceof SVGElement ? cs.fill : `${cs.backgroundColor}|${cs.backgroundImage}`;
      return fill === "rgba(0, 0, 0, 0)|none" || fill === "none" ? "" : fill;
    }
    case "stroke": {
      const border = cs.borderTopStyle !== "none" && parseFloat(cs.borderTopWidth) > 0;
      const outline = cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0;
      const svgStroke = el instanceof SVGElement && !!cs.stroke && cs.stroke !== "none";
      return border || outline || svgStroke ? pick(STROKE) : "";
    }
    case "font":
      return ownText(el) ? pick(FONT) : "";
    case "instance":
      return instanceMain(doc, id) ?? "";
    case "layers": {
      // The same kind of layer with the same look (position and size aside).
      const look = [...(styleOf(n)?.entries() ?? [])]
        .filter(([p]) => !GEOMETRY.test(p))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([p, v]) => `${p}:${v}`)
        .join(";");
      return `${isBoard(n) ? "frame" : el.tagName}|${el.getAttribute("data-shape") ?? ""}|${instanceMain(doc, id) ?? ""}|${look}`;
    }
  }
}

/** Mod+Alt+A: select the layers on this page that match the selection (by look, fill, stroke, font or component). */
export function selectMatching(by: Match = "layers") {
  const ids = selected();
  if (!ids.length) return;
  const want = new Set(ids.map((id) => signature(id, by)).filter(Boolean));
  if (!want.size) return state().notify(by === "layers" ? "Nothing else matches." : `The selection has no ${by} to match.`);
  // Frames match frames, layers match layers (at any depth).
  const frames = ids.every((id) => isBoard(getNode(doc, id)));
  const hits = allLayers().filter((id) => isBoard(getNode(doc, id)) === frames && !isHidden(id) && want.has(signature(id, by)));
  state().select(topLevelOnly(hits.length ? hits : ids));
  const extra = hits.length - ids.length;
  state().notify(extra > 0 ? `Selected ${hits.length} matching layers` : "Nothing else matches.");
}

// ---------- tidy up ----------

/**
 * Mod+Alt+T: arrange free layers (or frames) into an even grid: the rows and columns they're
 * roughly in now, each column as wide as its widest layer, with one gap (the typical gap now).
 */
export function tidyUp() {
  const ids = topLevelOnly(selected());
  if (ids.length < 2) return state().notify("Select two or more layers to tidy up.");
  const frames = ids.every((id) => isFrame(getNode(doc, id)));
  const parent = frames ? null : parentOf(getNode(doc, ids[0])!);
  const free = ids.every((id) => {
    const n = getNode(doc, id)!;
    if (frames) return true;
    const el = elementFor(id);
    return !isFrame(n) && parentOf(n) === parent && !!el && isAbsoluteEl(el);
  });
  if (!free) return state().notify("Tidy up arranges frames, or free layers in one container (auto layout arranges itself).");
  const vr = viewportEl().getBoundingClientRect();
  const items = ids
    .map((id) => ({ id, r: rectOf(elementFor(id)!, vr), k: frames ? state().camera.zoom : scaleOf(elementFor(id)!) }))
    .filter((i) => i.r.w || i.r.h);
  // Rows: by vertical center, a new row where a layer starts below the current row's middle.
  items.sort((a, b) => a.r.y + a.r.h / 2 - (b.r.y + b.r.h / 2));
  const rows: (typeof items)[] = [];
  for (const it of items) {
    const row = rows[rows.length - 1];
    const mid = row ? Math.max(...row.map((x) => x.r.y + x.r.h / 2)) : 0;
    const bottom = row ? Math.max(...row.map((x) => x.r.y + x.r.h)) : 0;
    if (row && it.r.y < bottom && it.r.y + it.r.h / 2 - mid < Math.max(...row.map((x) => x.r.h)) / 2) row.push(it);
    else rows.push([it]);
  }
  for (const row of rows) row.sort((a, b) => a.r.x - b.r.x);
  const cols = Math.max(...rows.map((r) => r.length));
  const colW = Array.from({ length: cols }, (_, c) => Math.max(0, ...rows.map((r) => r[c]?.r.w ?? 0)));
  const rowH = rows.map((r) => Math.max(...r.map((x) => x.r.h)));
  // The gap: the median of the gaps there are now, never negative.
  const median = (xs: number[]) => {
    const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
    return s.length ? Math.max(0, s[Math.floor(s.length / 2)]) : 0;
  };
  const gapX = median(rows.flatMap((r) => r.slice(1).map((x, i) => x.r.x - (r[i].r.x + r[i].r.w))));
  const gapY = median(rows.slice(1).map((r, i) => Math.min(...r.map((x) => x.r.y)) - Math.max(...rows[i].map((x) => x.r.y + x.r.h))));
  const origin = unionRect(items.map((i) => i.r))!;
  run(() => {
    doc.transact(() => {
      let y = origin.y;
      rows.forEach((row, ri) => {
        let x = origin.x;
        row.forEach((it, ci) => {
          moveTo(it.id, it.r, { x, y }, it.k);
          x += colW[ci] + gapX;
        });
        y += rowH[ri] + gapY;
      });
    }, LOCAL);
  });
}

/** Move a layer whose box on screen is `r` so its top left is at `to` (screen px; k: screen px per CSS px). */
function moveTo(id: string, r: Rect, to: { x: number; y: number }, k: number) {
  const dx = Math.round((to.x - r.x) / k);
  const dy = Math.round((to.y - r.y) / k);
  if (!dx && !dy) return;
  if (isFrame(getNode(doc, id))) {
    const f = frameInfo(doc, id);
    updateFrame(doc, id, { x: f.x + dx, y: f.y + dy }, LOCAL);
    return;
  }
  const m = measure(id);
  if (m) writeGeometry([id], placeStyles(constraintsOf(id), { ...m.box, x: m.box.x + dx, y: m.box.y + dy }, m.parent, false));
}

// ---------- copy as PNG / SVG ----------

/** Mod+Shift+C: the first selected layer as a PNG (2x) on the clipboard, rendered like Export. */
export async function copyAsPNG() {
  const id = selected()[0];
  if (!id) return;
  const q = new URLSearchParams({ ids: id, format: "png", scale: "2" });
  // The blob as a promise: the clipboard write starts while the click still counts as the person's (Safari).
  const png = fetch(apiUrl(`/api/export?${q}`), { credentials: "same-origin" }).then(async (res) => {
    if (!res.ok) throw new Error((await res.text().catch(() => "")) || "Rendering failed.");
    return new Blob([await res.blob()], { type: "image/png" });
  });
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    state().notify(selected().length > 1 ? "Copied the first layer as PNG" : "Copied as PNG");
  } catch (e) {
    const msg = (e as Error).message;
    state().notify(
      /render|chromium/i.test(msg) ? `Couldn't render the PNG: ${msg}` : "Your browser blocked the clipboard. Use Export instead.",
    );
  }
}

/**
 * Copy as SVG: SVG layers as they are; anything else as its HTML inside an SVG (foreignObject),
 * which browsers and design tools that take SVG show as it looks here.
 */
export async function copyAsSVG() {
  const id = selected()[0];
  const el = id ? elementFor(id) : null;
  if (!id || !el) return;
  let svg: string;
  if (el instanceof SVGSVGElement) {
    const clone = el.cloneNode(true) as SVGSVGElement;
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    // Its size, without where it sits on the canvas.
    const k = scaleOf(el as unknown as HTMLElement);
    const r = el.getBoundingClientRect();
    clone.setAttribute("width", String(Math.round((r.width / k) * 100) / 100));
    clone.setAttribute("height", String(Math.round((r.height / k) * 100) / 100));
    for (const p of ["position", "left", "top", "right", "bottom", "width", "height", "margin", "rotate", "scale", "translate"])
      clone.style.removeProperty(p);
    if (!clone.getAttribute("style")) clone.removeAttribute("style");
    for (const n of [clone, ...clone.querySelectorAll("*")]) {
      n.removeAttribute("data-id");
      n.removeAttribute("data-name");
    }
    svg = new XMLSerializer().serializeToString(clone);
  } else {
    const { html, css } = exportCode(doc, id, "inline", tokensCss(doc));
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    // Its own position goes: the SVG is the layer's box.
    const tpl = document.createElement("template");
    tpl.innerHTML = html;
    const root = tpl.content.firstElementChild as HTMLElement | null;
    if (root)
      for (const p of ["position", "left", "top", "right", "bottom", "margin", "rotate", "scale", "translate"])
        root.style.removeProperty(p);
    const body = new XMLSerializer().serializeToString(tpl.content);
    const style = css ? `<style>${css.replace(/</g, "\\3c ")}</style>` : "";
    svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><foreignObject x="0" y="0" width="${w}" height="${h}"><div xmlns="http://www.w3.org/1999/xhtml">${style}${body}</div></foreignObject></svg>`;
  }
  try {
    await navigator.clipboard.writeText(svg);
    state().notify("Copied as SVG");
  } catch {
    state().notify("Your browser blocked the clipboard.");
  }
}
