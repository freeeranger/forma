/**
 * Shape geometry in the editor: loads the engine (WebAssembly) and keeps boolean groups, vector
 * modifiers and masks current as you edit (core/geometry/generated.ts), in the same undo step.
 * Text that booleans and masks use is outlined here too (it's rendered here): its words'
 * places from the page, its glyphs from the font file (fontkit, files through the server).
 */
import PathKitInit from "pathkit-wasm/bin/pathkit.js";
import wasmUrl from "pathkit-wasm/bin/pathkit.wasm?url";
import {
  attrsOf,
  changedLayers,
  familyList,
  frameOf,
  getNode,
  initGeometry,
  measureTextLayer,
  setAttributes,
  staleTextOutlines,
  textNeedsOutline,
  textOutline,
  watchGenerated,
  type GlyphFont,
  type PathKitModule,
  type TextMeasure,
} from "@design/core";
import { api } from "../lib/api";
import { elementFor } from "../canvas/renderer";
import { doc } from "./doc";

/** Outlines refreshed after a text change: not an undo step of their own (they follow the text). */
export const OUTLINES = "outlines";

type Kit = PathKitModule;

let started = false;
/** Load the engine and start following changes (once). */
export function startGeometry() {
  if (started) return;
  started = true;
  void initGeometry(
    () =>
      new Promise<Kit>((resolve, reject) => {
        // Emscripten's module is a thenable that resolves to itself: unwrap it once.
        (PathKitInit as unknown as (o: object) => { then: (f: (k: Kit) => void) => void })({ locateFile: () => wasmUrl }).then((k) =>
          resolve(k),
        );
        setTimeout(() => reject(new Error("The geometry engine didn't load.")), 30_000);
      }),
  ).catch((e) => console.warn("[design] geometry engine:", e));
  watchGenerated(doc);
  watchTextOutlines();
}

// ---------- text outlines ----------

type Face = { family: string; fallback: boolean; ranges: [number, number][] | null; data: string };
type FontkitFont = GlyphFont & {
  variationAxes?: Record<string, { min: number; max: number }>;
  getVariation?: (v: Record<string, number>) => FontkitFont;
  fonts?: FontkitFont[];
};

const fontCache = new Map<string, Promise<GlyphFont[]>>();
let fontkitModule: Promise<typeof import("fontkit")> | null = null;

function b64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Fonts that draw a family list at a weight and style (from the server: the design's own, Google, or Inter). */
function fontsFor(frame: string | undefined, family: string, weight: number, style: "normal" | "italic"): Promise<GlyphFont[]> {
  const key = `${frame}|${family}|${weight}|${style}`;
  let p = fontCache.get(key);
  if (!p) {
    p = (async () => {
      fontkitModule ??= import("fontkit");
      const fk = await fontkitModule;
      const q = new URLSearchParams({ family, weight: String(weight), style, ...(frame ? { frame } : {}) });
      const { faces } = await api<{ faces: Face[] }>(`/api/text-fonts?${q}`);
      return faces.map((f) => {
        let font = fk.create(b64(f.data)) as FontkitFont;
        if (font.fonts?.length) font = font.fonts[0];
        const wght = font.variationAxes?.wght;
        if (wght && font.getVariation) font = font.getVariation({ wght: Math.max(wght.min, Math.min(wght.max, weight)) });
        return font;
      });
    })().catch((e) => {
      fontCache.delete(key);
      throw e;
    });
    fontCache.set(key, p);
  }
  return p;
}

/** Measure text layers here and draw their glyphs: id → { d, box }. */
export async function computeOutlines(ids: string[]): Promise<Map<string, { d: string; box: string }>> {
  const out = new Map<string, { d: string; box: string }>();
  const measures = new Map<string, TextMeasure>();
  for (const id of ids) {
    const el = elementFor(id);
    const m = el ? measureTextLayer(el) : null;
    if (m) measures.set(id, m);
  }
  for (const [id, m] of measures) {
    const frame = frameOf(doc, id);
    const fonts = new Map<string, GlyphFont[]>();
    for (const run of m.runs) {
      const k = `${run.family}|${run.weight}|${run.style}`;
      if (!fonts.has(k))
        fonts.set(
          k,
          await fontsFor(frame, run.family, run.weight, run.style).catch((e) => {
            console.warn("[design] text outline font:", e);
            return [];
          }),
        );
    }
    const d = textOutline(m, (family, weight, style) => fonts.get(`${family}|${weight}|${style}`) ?? []);
    out.set(id, { d, box: `${Math.round(m.w * 100) / 100} ${Math.round(m.h * 100) / 100}` });
  }
  return out;
}

/** Store outlines on text layers (data-outline), with this origin. */
/** Each text layer's latest outline request: an older one finishing later (a slow font) doesn't overwrite it. */
const requests = new Map<string, number>();

export async function storeOutlines(ids: string[], origin: unknown) {
  const ticket = new Map(ids.map((id) => [id, (requests.get(id) ?? 0) + 1]));
  for (const [id, t] of ticket) requests.set(id, t);
  const outlines = await computeOutlines(ids);
  doc.transact(() => {
    for (const [id, o] of outlines) {
      const n = getNode(doc, id);
      if (!n || requests.get(id) !== ticket.get(id)) continue;
      const a = attrsOf(n)!;
      if (a.get("data-outline") === o.d && a.get("data-outline-box") === o.box) continue;
      setAttributes(doc, id, { "data-outline": o.d, "data-outline-box": o.box }, origin);
    }
  }, origin);
}

/** Families the outline had to draw with a stand-in (Inter), for a note. */
export function systemFamilies(ids: string[]): string[] {
  const out = new Set<string>();
  for (const id of ids) {
    const el = elementFor(id);
    if (!el) continue;
    const first = familyList(getComputedStyle(el).fontFamily)[0];
    if (first && /^(system-ui|-apple-system|blinkmacsystemfont|ui-|sans-serif|serif|monospace|arial|helvetica|segoe ui)/i.test(first))
      out.add(first);
  }
  return [...out];
}

/** Re-measure text that booleans and masks use after it changes here (debounced, after the page updates). */
function watchTextOutlines() {
  const pending = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  doc.on("afterTransaction", (tr) => {
    if (!tr.local || tr.origin === OUTLINES) return;
    const stale = staleTextOutlines(doc, changedLayers(doc, tr));
    if (!stale.length) return;
    for (const id of stale) pending.add(id);
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      // Still text that needs its outline (not flattened or deleted meanwhile).
      const ids = [...pending].filter((id) => getNode(doc, id) && textNeedsOutline(doc, id));
      pending.clear();
      // After the renderer has applied the change (layout is what's measured).
      requestAnimationFrame(() => void storeOutlines(ids, OUTLINES).catch((e) => console.warn("[design] text outline:", e)));
    }, 150);
  });
}
