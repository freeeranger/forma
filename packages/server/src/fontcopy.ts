/**
 * Copies the web fonts a captured page uses into the design's assets. Font
 * loads need CORS, and many sites only serve their fonts to themselves, so a
 * capture that links the site's files loses its type in the editor and in
 * agents' renders. Each @font-face gets the local copy as its first source and
 * keeps the original ones after it, so a font that couldn't be copied still
 * loads wherever the site allows it.
 *
 * Fonts are copied only into the person's own design, to show that design the
 * way the captured page looked; they aren't published or shared beyond it.
 * Downloads go through fetchPublic, so hosted servers never reach private addresses.
 */
import { fetchPublic } from "./net";

export type FontExt = ".woff2" | ".woff" | ".ttf" | ".otf";
/** Stores a font file and returns the URL CSS should use for it. */
export type SaveFont = (data: Buffer, ext: FontExt) => Promise<string>;

const MAX_FONT_FILE = 5 * 1024 * 1024;
const MAX_TOTAL = 20 * 1024 * 1024;
const MAX_FILES = 40;
const PARALLEL = 4;

/** The font format, from the file's first bytes (null when it isn't a font we keep). */
export function fontExt(data: Buffer): FontExt | null {
  const tag = data.subarray(0, 4).toString("latin1");
  if (tag === "wOF2") return ".woff2";
  if (tag === "wOFF") return ".woff";
  if (tag === "OTTO") return ".otf";
  if (tag === "\0\x01\0\0" || tag === "true") return ".ttf";
  return null;
}

/** Servers label fonts loosely (octet-stream is common); a declared non-font type means it's something else. */
const FONT_TYPE = /^(font\/|application\/(x-)?font|application\/vnd\.ms-opentype|application\/octet-stream|binary\/octet-stream|$)/i;
const URL_RE = /url\(\s*(['"]?)([^'")]+)\1\s*\)/g;

/**
 * Rewrite @font-face rules to load local copies. Only files the page actually
 * requested (`loaded`) are copied: the others are subsets or formats it didn't
 * need, and stay linked. `cache` maps source URLs to saved copies, so a file
 * is fetched once even when several rules (or captures) share it.
 */
export async function copyFonts(
  faces: string[],
  opts: {
    loaded: Set<string>;
    save: SaveFont;
    allowPrivate: boolean;
    referer?: string;
    cache?: Map<string, string>;
  },
): Promise<{ faces: string[]; copied: number; failed: number }> {
  const wanted = new Map<string, string>(); // rule → the source URL to copy
  for (const rule of faces) {
    const src = /\bsrc\s*:\s*([^;}]+)/i.exec(rule)?.[1] ?? "";
    const url = [...src.matchAll(URL_RE)].map((m) => m[2]).find((u) => opts.loaded.has(u) && /^https?:/i.test(u));
    if (url) wanted.set(rule, url);
  }
  const cache = opts.cache ?? new Map<string, string>();
  const all = [...new Set(wanted.values())];
  const urls = all.slice(0, MAX_FILES);
  const local = new Map<string, string>();
  let total = 0;
  let failed = 0;
  const one = async (url: string) => {
    const known = cache.get(url);
    if (known) return void local.set(url, known);
    try {
      const { data, contentType } = await fetchPublic(url, {
        allowPrivate: opts.allowPrivate,
        maxBytes: MAX_FONT_FILE,
        timeoutMs: 15_000,
        referer: opts.referer,
        accept: "font/woff2,font/woff,font/ttf,font/otf,*/*;q=0.1",
      });
      const ext = fontExt(data);
      if (!ext || !FONT_TYPE.test(contentType.split(";")[0].trim())) throw new Error("not a font");
      if (total + data.length > MAX_TOTAL) throw new Error("over the total size cap");
      total += data.length;
      const saved = await opts.save(data, ext);
      cache.set(url, saved);
      local.set(url, saved);
    } catch {
      failed++;
    }
  };
  for (let i = 0; i < urls.length; i += PARALLEL) await Promise.all(urls.slice(i, i + PARALLEL).map(one));
  failed += all.length - urls.length;

  const out = faces.map((rule) => {
    const saved = local.get(wanted.get(rule) ?? "");
    if (!saved) return rule;
    const format = { ".woff2": "woff2", ".woff": "woff", ".ttf": "truetype", ".otf": "opentype" }[
      saved.slice(saved.lastIndexOf(".")) as FontExt
    ];
    return rule.replace(/\bsrc\s*:\s*/i, (m) => `${m}url("${saved}")${format ? ` format("${format}")` : ""}, `);
  });
  return { faces: out, copied: local.size, failed };
}
