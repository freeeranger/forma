/**
 * Text outlines (core/geometry/text.ts) on the server: the headless page measures where the
 * words are, fontkit draws the glyphs. Font files come from the design's own @font-face rules
 * (assets/fonts or a URL) or Google Fonts by name; anything else (system fonts) falls back to
 * Inter, which is said in the notes.
 *
 * Editors get font files through /api/text-fonts (their page may only talk to this server).
 */
import * as fontkit from "fontkit";
import type * as Y from "yjs";
import {
  attrsOf,
  familyList,
  frameInfo,
  frameOf,
  getNode,
  layerName,
  parseFontFaces,
  pickFaces,
  setAttributes,
  staleTextOutlines,
  textNeedsOutline,
  textOutline,
  tokensCss,
  type CssFontFace,
  type GlyphFont,
  type TextMeasure,
} from "@design/core";
import { googleFonts, importUrl } from "./fonts";
import { fetchPublic } from "./net";
import { withView, type ViewSource } from "./view";

const GENERIC = /^(system-ui|-apple-system|blinkmacsystemfont|ui-[\w-]+|sans-serif|serif|monospace|cursive|fantasy|emoji|math)$/i;
const FALLBACK = "Inter";

// ---------- font files ----------

const googleCss = new Map<string, Promise<CssFontFace[]>>();
/** A Google family's faces (TrueType files: what Google serves to clients it doesn't know). */
function googleFaces(family: string): Promise<CssFontFace[]> {
  const key = family.toLowerCase();
  let p = googleCss.get(key);
  if (!p) {
    p = (async () => {
      const fonts = await googleFonts();
      const f = fonts.find((x) => x.family.toLowerCase() === key);
      if (!f) return [];
      const { data } = await fetchPublic(importUrl(f), { accept: "text/css", maxBytes: 2 * 1024 * 1024 });
      return parseFontFaces(data.toString("utf8"));
    })().catch((e) => {
      googleCss.delete(key);
      throw e;
    });
    googleCss.set(key, p);
  }
  return p;
}

const files = new Map<string, Promise<Buffer>>();
const MAX_FILES = 64;
/** A font file's bytes (cached). Relative URLs are the design's assets. */
export function fontFile(url: string, assets: (name: string) => Promise<Buffer | null>, allowPrivate = false): Promise<Buffer> {
  let p = files.get(url);
  if (!p) {
    p = (async () => {
      const asset = /^(?:\.\.\/)?assets\/(.+)$/.exec(url);
      if (asset) {
        const data = await assets(decodeURIComponent(asset[1]));
        if (!data) throw new Error(`No font file ${url}.`);
        return data;
      }
      return (await fetchPublic(url, { allowPrivate, maxBytes: 20 * 1024 * 1024 })).data;
    })().catch((e) => {
      files.delete(url);
      throw e;
    });
    files.set(url, p);
    if (files.size > MAX_FILES) files.delete(files.keys().next().value!);
  }
  return p;
}

/** The @font-face rules a frame can use: its CSS and the tokens. */
function designFaces(doc: Y.Doc, frame: string | undefined): CssFontFace[] {
  return parseFontFaces(`${frame ? frameInfo(doc, frame).css : ""}\n${tokensCss(doc)}`);
}

export type ResolvedFace = { face: CssFontFace; family: string; fallback: boolean };

/** The faces to draw a family list with (the first family that can be found; else Inter). */
export async function resolveFaces(
  doc: Y.Doc,
  frame: string | undefined,
  familyValue: string,
  weight: number,
  style: "normal" | "italic",
): Promise<ResolvedFace[]> {
  const local = designFaces(doc, frame);
  for (const family of [...familyList(familyValue), FALLBACK]) {
    if (GENERIC.test(family)) continue;
    let faces = pickFaces(local, family, weight, style);
    if (!faces.length) faces = pickFaces(await googleFaces(family).catch(() => []), family, weight, style);
    if (faces.length)
      return faces.map((face) => ({
        face,
        family,
        fallback: family === FALLBACK && !familyList(familyValue).some((f) => f.toLowerCase() === "inter"),
      }));
  }
  return [];
}

type FontkitFont = GlyphFont & {
  variationAxes?: Record<string, { min: number; max: number }>;
  getVariation?: (v: Record<string, number>) => FontkitFont;
  fonts?: FontkitFont[];
};

/** A fontkit font for a face at a weight (a variable font set to it). */
export function openFont(data: Buffer | Uint8Array, weight: number): GlyphFont {
  let f = fontkit.create(data as Buffer) as unknown as FontkitFont;
  if (f.fonts?.length) f = f.fonts[0];
  const wght = f.variationAxes?.wght;
  if (wght && f.getVariation) f = f.getVariation({ wght: Math.max(wght.min, Math.min(wght.max, weight)) });
  return f;
}

// ---------- outlines ----------

export type OutlineResult = { outlines: Map<string, { d: string; box: string }>; notes: string[] };

/** Measure text layers where they render and draw their glyphs. */
export async function outlineTexts(src: ViewSource, ids: string[]): Promise<OutlineResult> {
  const doc = src.doc;
  const live = ids.filter((id) => getNode(doc, id) && frameOf(doc, id));
  const outlines = new Map<string, { d: string; box: string }>();
  const notes: string[] = [];
  if (!live.length) return { outlines, notes };
  const measures = await withView(src, live, { scale: 1 }, (v) => v.measureText(live));
  const fonts = new Map<string, GlyphFont[]>();
  const fellBack = new Set<string>();
  for (const id of live) {
    const m = measures[id];
    if (!m) continue;
    const frame = frameOf(doc, id);
    for (const run of m.runs) {
      const key = `${frame}|${run.family}|${run.weight}|${run.style}`;
      if (fonts.has(key)) continue;
      const faces = await resolveFaces(doc, frame, run.family, run.weight, run.style);
      const list: GlyphFont[] = [];
      for (const { face, fallback } of faces) {
        try {
          list.push(openFont(await fontFile(face.url, (n) => src.assets?.(n) ?? Promise.resolve(null), src.allowPrivate), run.weight));
          if (fallback) fellBack.add(familyList(run.family)[0] ?? run.family);
        } catch {
          // a face that won't load: the others may cover the text
        }
      }
      fonts.set(key, list);
    }
    const d = textOutline(m, (family, weight, style) => fonts.get(`${frame}|${family}|${weight}|${style}`) ?? []);
    outlines.set(id, { d, box: `${Math.round(m.w * 100) / 100} ${Math.round(m.h * 100) / 100}` });
    if (!d) notes.push(`"${layerName(doc, id)}" has no glyphs to outline (empty, or its font couldn't be loaded).`);
  }
  if (fellBack.size) notes.push(`Not web fonts, outlined with Inter instead: ${[...fellBack].join(", ")}.`);
  return { outlines, notes };
}

/** Measure and store outlines on text layers (data-outline), so shapes can use them. */
/** Each text layer's latest outline request: an older one finishing later doesn't overwrite it. */
const requests = new WeakMap<Y.Doc, Map<string, number>>();

export async function storeTextOutlines(src: ViewSource, ids: string[], origin: unknown): Promise<string[]> {
  const mine = requests.get(src.doc) ?? new Map<string, number>();
  requests.set(src.doc, mine);
  const ticket = new Map(ids.map((id) => [id, (mine.get(id) ?? 0) + 1]));
  for (const [id, t] of ticket) mine.set(id, t);
  const { outlines, notes } = await outlineTexts(src, ids);
  src.doc.transact(() => {
    for (const [id, o] of outlines) {
      const n = getNode(src.doc, id);
      if (!n || mine.get(id) !== ticket.get(id)) continue;
      const a = attrsOf(n)!;
      if (a.get("data-outline") === o.d && a.get("data-outline-box") === o.box) continue;
      setAttributes(src.doc, id, { "data-outline": o.d, "data-outline-box": o.box }, origin);
    }
  }, origin);
  return notes;
}

/**
 * Keep text outlines current on the server: after a change made here (an agent, a file edited
 * on disk) to text a boolean or mask uses, measure it again (debounced). Editors do their own.
 */
export function watchTextOutlines(src: ViewSource, origin: unknown, changedLayers: (tr: Y.Transaction) => string[]): () => void {
  const pending = new Set<string>();
  let timer: NodeJS.Timeout | null = null;
  let running = false;
  const flush = async () => {
    timer = null;
    if (running) {
      timer = setTimeout(flush, 200);
      return;
    }
    // Still text that needs its outline (not flattened or deleted meanwhile).
    const ids = [...pending].filter((id) => getNode(src.doc, id) && textNeedsOutline(src.doc, id));
    pending.clear();
    if (!ids.length) return;
    running = true;
    try {
      await storeTextOutlines(src, ids, origin);
    } catch {
      // no browser here (tests, minimal installs): outlines stay as they were
    } finally {
      running = false;
    }
  };
  const onTr = (tr: Y.Transaction) => {
    if (!tr.local || tr.origin === origin) return;
    const stale = staleTextOutlines(src.doc, changedLayers(tr));
    if (!stale.length) return;
    for (const id of stale) pending.add(id);
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, 250);
  };
  src.doc.on("afterTransaction", onTr);
  return () => {
    src.doc.off("afterTransaction", onTr);
    if (timer) clearTimeout(timer);
  };
}

/** For editors: the font files that draw a family list (base64), so they can outline text themselves. */
export async function fontFilesFor(
  doc: Y.Doc,
  frame: string | undefined,
  family: string,
  weight: number,
  style: "normal" | "italic",
  assets: (name: string) => Promise<Buffer | null>,
): Promise<{ family: string; fallback: boolean; ranges: [number, number][] | null; data: string }[]> {
  const faces = await resolveFaces(doc, frame, family, weight, style);
  const out = [];
  for (const { face, family: fam, fallback } of faces) {
    try {
      const data = await fontFile(face.url, assets);
      out.push({ family: fam, fallback, ranges: face.ranges, data: data.toString("base64") });
    } catch {
      // skip faces that won't load
    }
  }
  return out;
}

export type { TextMeasure };
