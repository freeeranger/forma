/**
 * Web fonts for designs: the Google Fonts catalog (searched by name or
 * category, sorted by popularity) and automatic imports, so using a font
 * family in a style is all it takes. Families that are already imported,
 * generic or common system fonts are left alone.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type * as Y from "yjs";
import { addFrameCss, frameInfo, getNode, isFrame, styleOf, childrenOf, tokensCss } from "@design/core";
import { fetchPublic } from "./net";
import { configDir } from "./settings";

export type FontFamily = { family: string; category: string; weights: number[]; italic: boolean; popularity: number };

const META_URL = "https://fonts.google.com/metadata/fonts";
const DAY = 24 * 60 * 60 * 1000;
let catalog: Promise<FontFamily[]> | null = null;

async function loadCatalog(): Promise<FontFamily[]> {
  const cache = join(configDir(), "cache", "google-fonts.json");
  try {
    const saved = JSON.parse(await readFile(cache, "utf8")) as { at: number; fonts: FontFamily[] };
    if (Date.now() - saved.at < 7 * DAY && saved.fonts.length) return saved.fonts;
  } catch {
    // no cache yet
  }
  const { data } = await fetchPublic(META_URL, { allowPrivate: false, accept: "application/json", maxBytes: 20 * 1024 * 1024 });
  const raw = JSON.parse(data.toString("utf8").replace(/^\)\]\}'\s*/, "")) as {
    familyMetadataList: { family: string; category: string; fonts: Record<string, unknown>; popularity: number }[];
  };
  const fonts = raw.familyMetadataList
    .map((f) => {
      const keys = Object.keys(f.fonts);
      return {
        family: f.family,
        category: f.category.toLowerCase().replace(/_/g, "-"),
        weights: [
          ...new Set(
            keys
              .filter((k) => !k.endsWith("i"))
              .map((k) => Number(k))
              .filter(Number.isFinite),
          ),
        ].sort((a, b) => a - b),
        italic: keys.some((k) => k.endsWith("i")),
        popularity: f.popularity,
      };
    })
    .sort((a, b) => a.popularity - b.popularity);
  await mkdir(join(configDir(), "cache"), { recursive: true }).catch(() => {});
  await writeFile(cache, JSON.stringify({ at: Date.now(), fonts })).catch(() => {});
  return fonts;
}

/** The Google Fonts catalog (fetched once, cached for a week). Rejects when offline. */
export function googleFonts(): Promise<FontFamily[]> {
  catalog ??= loadCatalog().catch((e) => {
    catalog = null;
    throw e;
  });
  return catalog;
}

export async function findFonts(q: { query?: string; category?: string; limit?: number }): Promise<FontFamily[]> {
  const words = (q.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const cat = q.category?.toLowerCase().replace(/[\s_]+/g, "-");
  return (await googleFonts())
    .filter((f) => (!cat || f.category === cat) && words.every((w) => f.family.toLowerCase().includes(w)))
    .slice(0, q.limit ?? 30);
}

/** The stylesheet URL for a family, with every upright weight it has (and italics when it has them). */
export function importUrl(f: FontFamily): string {
  const name = f.family.replace(/ /g, "+");
  const w = f.weights.length ? f.weights : [400];
  const spec = f.italic ? `ital,wght@${[...w.map((x) => `0,${x}`), ...w.map((x) => `1,${x}`)].join(";")}` : `wght@${w.join(";")}`;
  return `https://fonts.googleapis.com/css2?family=${name}:${spec}&display=swap`;
}

const GENERIC =
  /^(system-ui|-apple-system|blinkmacsystemfont|ui-[\w-]+|sans-serif|serif|monospace|cursive|fantasy|emoji|math|inherit|initial|unset|arial|helvetica|helvetica neue|georgia|times|times new roman|courier|courier new|verdana|tahoma|trebuchet ms|segoe ui|menlo|monaco|consolas|sf pro.*|sf mono)$/i;
const familiesIn = (value: string) =>
  value
    .split(",")
    .map((s) => s.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);

/**
 * Import the Google fonts that these frames use (in styles, their CSS or the
 * tokens) but don't load yet. Returns notes for the agent: what was imported,
 * and families that aren't Google fonts (they'll fall back).
 */
export async function importUsedFonts(doc: Y.Doc, frameIds: string[], origin: unknown): Promise<string[]> {
  const notes: string[] = [];
  let fonts: FontFamily[];
  try {
    fonts = await googleFonts();
  } catch {
    return notes; // offline: the inspector will point out fonts that don't load
  }
  const byName = new Map(fonts.map((f) => [f.family.toLowerCase(), f]));
  const tokens = tokensCss(doc);
  for (const frame of frameIds) {
    if (!isFrame(getNode(doc, frame))) continue;
    const css = frameInfo(doc, frame).css;
    const used = new Set<string>();
    const walk = (id: string) => {
      const n = getNode(doc, id);
      if (n?.get("type") !== "element") return;
      const ff = styleOf(n)?.get("font-family");
      if (ff)
        familiesIn(ff).forEach((f) => {
          used.add(f);
        });
      for (const c of childrenOf(n)?.toArray() ?? []) walk(c);
    };
    walk(frame);
    for (const m of `${css}\n${tokens}`.matchAll(/font-family\s*:\s*([^;}]+)/g))
      familiesIn(m[1]).forEach((f) => {
        used.add(f);
      });
    // var(--font-x) values: the families declared in tokens are covered by scanning the tokens above.
    for (const family of used) {
      if (/^var\(/.test(family) || GENERIC.test(family)) continue;
      const esc = family.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const already = new RegExp(`family=${esc.replace(/ /g, "\\+")}[:&'"]|font-family:\\s*["']?${esc}["']?\\s*;[^}]*src:`, "i");
      if (already.test(css) || already.test(tokens)) continue;
      const f = byName.get(family.toLowerCase());
      if (!f) {
        notes.push(`"${family}" isn't a Google font or a common system font, so it shows in a fallback font (find_fonts lists real ones).`);
        continue;
      }
      addFrameCss(doc, frame, `@import url('${importUrl(f)}');`, origin);
      notes.push(`Imported the font "${f.family}" (${f.weights.join(", ")}).`);
    }
  }
  return [...new Set(notes)];
}
