/**
 * Picking colors: the eyedropper (I, or the pipette in a color picker) and the colors a picker
 * offers besides tokens: the ones used in this design and the ones picked lately.
 *
 * The eyedropper samples the screen where the browser can (the EyeDropper API: Chrome, Edge,
 * the desktop app). Elsewhere it takes the color of the layer you click (its fill, or a text
 * layer's text color).
 */
import { getNode, nodesOf, setStyles, styleOf, tokensCss } from "@forma/core";
import { colorTokens, toHex } from "../panels/properties/model";
import { changeCount } from "../state/changes";
import { doc, LOCAL, undoManager } from "../state/doc";
import { canEdit, useEditor } from "../state/store";
import { hitAtPoint, isTextLayer, topLevelOnly } from "../canvas/selection";
import { elementFor } from "../canvas/renderer";
import { isPhone } from "../lib/phone";

type EyeDropperCtor = new () => { open: (o?: { signal?: AbortSignal }) => Promise<{ sRGBHex: string }> };
const native = () => (window as unknown as { EyeDropper?: EyeDropperCtor }).EyeDropper;

const state = () => useEditor.getState();

/**
 * Pick a color. With `onPick` (a color picker's pipette) it goes there; otherwise it fills the
 * selection (text layers: their text), or with nothing selected it's copied as hex.
 */
export async function eyedropper(onPick?: (hex: string) => void) {
  const hex = await pick();
  if (!hex) return;
  remember(hex);
  if (onPick) return onPick(hex);
  const ids = topLevelOnly(state().selection.filter((id) => getNode(doc, id)));
  if (!ids.length) {
    await navigator.clipboard?.writeText(hex).catch(() => {});
    return state().notify(`Copied ${hex}`);
  }
  if (!canEdit()) return;
  doc.transact(() => {
    for (const id of ids) setStyles(doc, [id], fillStyles(id, hex), LOCAL);
  }, LOCAL);
  undoManager.stopCapturing();
}

/** Where a color goes on a layer: text color for text, fill for SVG shapes, the background otherwise. */
function fillStyles(id: string, hex: string): Record<string, string | null> {
  const el = elementFor(id);
  if (isTextLayer(id)) return { color: hex };
  if (el instanceof SVGElement) return { fill: hex };
  return { background: hex };
}

let picking: AbortController | null = null;

async function pick(): Promise<string | null> {
  const Ctor = native();
  if (Ctor) {
    try {
      picking?.abort();
      picking = new AbortController();
      return (await new Ctor().open({ signal: picking.signal })).sRGBHex;
    } catch {
      return null; // Escape
    }
  }
  return pickFromLayer();
}

const hint = () => `${isPhone() ? "Tap" : "Click"} a layer to take its color`;

/** Without screen sampling: the next click on the canvas takes that layer's color (Escape cancels). */
function pickFromLayer(): Promise<string | null> {
  const text = hint();
  state().notify(text);
  document.documentElement.classList.add("is-picking-color");
  return new Promise((resolve) => {
    const done = (hex: string | null) => {
      document.documentElement.classList.remove("is-picking-color");
      if (state().toast?.text === text) useEditor.setState({ toast: null });
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
      resolve(hex);
    };
    const down = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.(".viewport")) return done(null);
      e.preventDefault();
      e.stopPropagation();
      const id = hitAtPoint(e.clientX, e.clientY);
      done(id ? colorOfLayer(id) : null);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      done(null);
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
  });
}

/** A layer's own color: text color for text, else its fill, else the first painted layer around it. */
function colorOfLayer(id: string): string | null {
  for (let el: Element | null = elementFor(id); el && el instanceof Element; el = el.parentElement) {
    const cs = getComputedStyle(el);
    const c = el === elementFor(id) && isTextLayer(id) ? cs.color : el instanceof SVGElement ? cs.fill : cs.backgroundColor;
    const hex = cssToHex(c);
    if (hex) return hex;
  }
  return null;
}

/** rgb()/rgba() as #rrggbb(aa); null for transparent or anything else. */
export function cssToHex(c: string): string | null {
  const m = /^rgba?\(([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+%?))?\)$/.exec(c.trim());
  if (!m) return /^#[0-9a-f]{3,8}$/i.test(c.trim()) ? c.trim().toLowerCase() : null;
  const a = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : Number(m[4]);
  if (a === 0) return null;
  const h = (n: number) => Math.round(n).toString(16).padStart(2, "0");
  return `#${h(+m[1])}${h(+m[2])}${h(+m[3])}${a < 1 ? h(a * 255) : ""}`;
}

export const canSampleScreen = () => !!native();

// ---------- recent and document colors ----------

const RECENT_KEY = "forma-recent-colors";
const MAX_RECENT = 10;

export function recentColors(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as unknown;
    return Array.isArray(list) ? list.filter((c): c is string => typeof c === "string").slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

/** A color just used (picked, typed, chosen): first in the recent list. */
export function remember(color: string) {
  const c = color.trim().toLowerCase();
  if (!/^#[0-9a-f]{3,8}$/.test(c)) return;
  const next = [c, ...recentColors().filter((x) => x !== c)].slice(0, MAX_RECENT);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // not remembered
  }
}

const COLOR = /#[0-9a-f]{8}\b|#[0-9a-f]{6}\b|#[0-9a-f]{3}\b|rgba?\([^)]*\)|hsla?\([^)]*\)/gi;
let docColors: { key: number; list: [string, number][] } = { key: -1, list: [] };

const VAR = /var\((--[\w-]+)\)/g;

/**
 * The colors this design uses most, most used first: `value` is how it writes them (a hex, or `var(--name)` for a
 * variable). Variables nothing uses yet come last.
 */
export function palette(limit = 20): { hex: string; value: string }[] {
  const vars = new Map<string, string>();
  for (const t of colorTokens(tokensCss(doc))) {
    const hex = toHex(t.value);
    if (hex) vars.set(`var(${t.name})`, hex);
  }
  const uses = new Map<string, number>();
  for (const [, n] of nodesOf(doc)) {
    if (n.get("type") !== "element") continue;
    for (const [, v] of styleOf(n)?.entries() ?? [])
      for (const m of String(v).match(VAR) ?? []) if (vars.has(m)) uses.set(m, (uses.get(m) ?? 0) + 1);
  }
  const all = [
    ...[...vars].map(([value, hex]) => ({ value, hex, uses: uses.get(value) ?? 0 })),
    ...countColors().map(([hex, n]) => ({ value: hex, hex, uses: n })),
  ].sort((a, b) => b.uses - a.uses);
  const seen = new Set<string>();
  return all.filter((c) => !seen.has(c.hex) && seen.add(c.hex)).slice(0, limit);
}

/** The colors this design uses most (from its layers' styles), most used first. */
export const documentColors = (limit = 16): string[] =>
  countColors()
    .slice(0, limit)
    .map(([c]) => c);

function countColors(): [string, number][] {
  const key = changeCount(["any"]);
  if (docColors.key === key) return docColors.list;
  const counts = new Map<string, number>();
  for (const [, n] of nodesOf(doc)) {
    if (n.get("type") !== "element") continue;
    for (const [p, v] of styleOf(n)?.entries() ?? []) {
      if (!/color|background|fill|stroke|border|outline|shadow/.test(p)) continue;
      for (const m of String(v).match(COLOR) ?? []) {
        const hex = cssToHex(m) ?? (m.startsWith("#") ? m.toLowerCase() : null);
        if (!hex) continue;
        const full = hex.length === 4 ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : hex;
        counts.set(full, (counts.get(full) ?? 0) + 1);
      }
    }
  }
  const list = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  docColors = { key, list };
  return list;
}
