/**
 * Text as outlines: the glyphs a text layer shows, as one path in its box. Where each word sits
 * comes from the rendered page (the browser laid it out: wrapping, alignment, spacing); the
 * glyph shapes come from the font file (fontkit), shaped like the browser shapes them.
 *
 * Kept on the layer as data-outline (path in px of its box) with data-outline-box ("w h": the
 * box it was measured in), so booleans and masks can use text anywhere, and "outline text"
 * can turn it into a vector.
 */

/** A word (or a run without spaces) as rendered, in the layer's box px (before its transform). */
export type TextRun = {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Computed font-family list, weight, style and size. */
  family: string;
  weight: number;
  style: "normal" | "italic";
  size: number;
  letterSpacing: number;
};

export type TextMeasure = { w: number; h: number; runs: TextRun[] };

/**
 * Measure a rendered text layer (runs in the browser: the editor calls it directly, the server
 * in its headless page). Self-contained on purpose: it's sent to the page as source.
 */
export function measureTextLayer(el: HTMLElement): TextMeasure | null {
  const win = el.ownerDocument.defaultView;
  if (!win) return null;
  // Measure untransformed: its own rotate/scale would turn the rectangles.
  const saved = [el.style.rotate, el.style.scale, el.style.translate, el.style.transform];
  // Shapes inside boolean and mask groups are hidden (their group draws them): measure them shown.
  const savedVis = [el.style.getPropertyValue("visibility"), el.style.getPropertyPriority("visibility")] as const;
  el.style.rotate = "none";
  el.style.scale = "none";
  el.style.translate = "none";
  el.style.transform = "none";
  el.style.setProperty("visibility", "visible", "important");
  try {
    const box = el.getBoundingClientRect();
    const k = el.offsetWidth ? box.width / el.offsetWidth : 1;
    if (!k || !Number.isFinite(k)) return null;
    const runs: TextRun[] = [];
    const walker = el.ownerDocument.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */);
    const range = el.ownerDocument.createRange();
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      const parent = node.parentElement;
      if (!parent) continue;
      const cs = win.getComputedStyle(parent);
      if (cs.visibility === "hidden" || cs.display === "none") continue;
      const data = node.data;
      const transform = cs.textTransform;
      const size = parseFloat(cs.fontSize) || 16;
      const letterSpacing = cs.letterSpacing === "normal" ? 0 : parseFloat(cs.letterSpacing) || 0;
      const style: "normal" | "italic" = /italic|oblique/.test(cs.fontStyle) ? "italic" : "normal";
      const weight = parseInt(cs.fontWeight, 10) || 400;
      // Characters with where they are; a run breaks at spaces, line wraps and font changes.
      let cur: TextRun | null = null;
      let prevSpace = true;
      let i = 0;
      for (const ch of data) {
        const at = i;
        i += ch.length;
        if (/\s/.test(ch)) {
          cur = null;
          prevSpace = true;
          continue;
        }
        range.setStart(node, at);
        range.setEnd(node, at + ch.length);
        const rects = range.getClientRects();
        let r: DOMRect | null = null;
        for (let j = 0; j < rects.length; j++) if (rects[j].width > 0 || rects[j].height > 0) r = rects[j];
        if (!r) continue;
        let shown = ch;
        if (transform === "uppercase") shown = ch.toUpperCase();
        else if (transform === "lowercase") shown = ch.toLowerCase();
        else if (transform === "capitalize" && prevSpace) shown = ch.toUpperCase();
        prevSpace = false;
        const x = (r.left - box.left) / k,
          y = (r.top - box.top) / k,
          w = r.width / k,
          h = r.height / k;
        if (cur && Math.abs(cur.y - y) < h * 0.5 && x >= cur.x + cur.w - 0.5 && x - (cur.x + cur.w) < size * 0.5) {
          cur.text += shown;
          cur.w = x + w - cur.x;
          cur.h = Math.max(cur.h, h);
        } else {
          cur = { text: shown, x, y, w, h, family: cs.fontFamily, weight, style, size, letterSpacing };
          runs.push(cur);
        }
      }
    }
    return { w: el.offsetWidth, h: el.offsetHeight, runs };
  } finally {
    [el.style.rotate, el.style.scale, el.style.translate, el.style.transform] = saved;
    if (savedVis[0]) el.style.setProperty("visibility", savedVis[0], savedVis[1]);
    else el.style.removeProperty("visibility");
  }
}

/** The parts of a fontkit font this uses. */
export type GlyphFont = {
  unitsPerEm: number;
  ascent: number;
  descent: number;
  layout(text: string): {
    glyphs: { path: { commands: { command: string; args: number[] }[] } }[];
    positions: { xAdvance: number; xOffset: number; yOffset: number }[];
  };
  hasGlyphForCodePoint(cp: number): boolean;
};

/** Fonts for a family list, weight and style: each covers some characters. */
export type FontFor = (family: string, weight: number, style: "normal" | "italic") => GlyphFont[];

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The outline of measured text, as path data in its box. Characters no font has are skipped. */
export function textOutline(m: TextMeasure, fontFor: FontFor): string {
  const out: string[] = [];
  for (const run of m.runs) {
    const fonts = fontFor(run.family, run.weight, run.style);
    if (!fonts.length) continue;
    // Split the run where the covering font changes (e.g. a Latin and a Cyrillic subset).
    const parts: { text: string; font: GlyphFont }[] = [];
    for (const ch of run.text) {
      const cp = ch.codePointAt(0)!;
      const font = fonts.find((f) => f.hasGlyphForCodePoint(cp)) ?? fonts[0];
      const last = parts[parts.length - 1];
      if (last && last.font === font) last.text += ch;
      else parts.push({ text: ch, font });
    }
    let x = run.x;
    for (const part of parts) {
      const f = part.font;
      const s = run.size / f.unitsPerEm;
      // The run's box is the font's content area: ascent above the baseline, descent below.
      const span = f.ascent - f.descent || f.unitsPerEm;
      const baseline = run.y + (run.h * f.ascent) / span;
      const { glyphs, positions } = f.layout(part.text);
      glyphs.forEach((g, gi) => {
        const pos = positions[gi];
        const ox = x + pos.xOffset * s,
          oy = baseline - pos.yOffset * s;
        const P = (gx: number, gy: number) => `${r2(ox + gx * s)} ${r2(oy - gy * s)}`;
        for (const c of g.path.commands) {
          const a = c.args;
          if (c.command === "moveTo") out.push(`M${P(a[0], a[1])}`);
          else if (c.command === "lineTo") out.push(`L${P(a[0], a[1])}`);
          else if (c.command === "quadraticCurveTo") out.push(`Q${P(a[0], a[1])} ${P(a[2], a[3])}`);
          else if (c.command === "bezierCurveTo") out.push(`C${P(a[0], a[1])} ${P(a[2], a[3])} ${P(a[4], a[5])}`);
          else if (c.command === "closePath") out.push("Z");
        }
        x += pos.xAdvance * s + run.letterSpacing;
      });
    }
  }
  return out.join("");
}

/** A face in a stylesheet: family, weight range, style, the characters it covers, where its file is. */
export type CssFontFace = {
  family: string;
  weights: [number, number];
  style: "normal" | "italic";
  ranges: [number, number][] | null;
  url: string;
};

/** @font-face rules in CSS text (a Google Fonts stylesheet, a frame's CSS, the tokens). */
export function parseFontFaces(css: string): CssFontFace[] {
  const out: CssFontFace[] = [];
  for (const m of css.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const body = m[1];
    const get = (k: string) => new RegExp(`(?:^|;|\\s)${k}\\s*:\\s*([^;]+)`, "i").exec(body)?.[1].trim();
    const family = get("font-family")?.replace(/^["']|["']$/g, "");
    const src = get("src");
    if (!family || !src) continue;
    // Prefer woff2, then woff/ttf/otf (fontkit reads them all).
    const urls = [...src.matchAll(/url\(\s*(["']?)([^"')]+)\1\s*\)\s*(?:format\(\s*["']?([\w-]+)["']?\s*\))?/g)].map((u) => ({
      url: u[2],
      format: u[3] ?? "",
    }));
    const url = (urls.find((u) => /woff2/.test(u.format) || /\.woff2(\?|$)/.test(u.url)) ?? urls[0])?.url;
    if (!url) continue;
    const w = (get("font-weight") ?? "400").split(/\s+/).map((x) => (x === "bold" ? 700 : x === "normal" ? 400 : parseInt(x, 10) || 400));
    const style = /italic|oblique/.test(get("font-style") ?? "") ? "italic" : "normal";
    const rangeText = get("unicode-range");
    const ranges = rangeText
      ? rangeText.split(",").flatMap((r): [number, number][] => {
          const t = r.trim().replace(/^U\+/i, "");
          if (t.includes("?")) return [[parseInt(t.replace(/\?/g, "0"), 16), parseInt(t.replace(/\?/g, "F"), 16)]];
          const [a, b] = t.split("-");
          const lo = parseInt(a, 16);
          return Number.isFinite(lo) ? [[lo, b ? parseInt(b, 16) : lo]] : [];
        })
      : null;
    out.push({ family, weights: [w[0], w[1] ?? w[0]], style, ranges, url });
  }
  return out;
}

/** The faces for a weight and style (the closest weight, as CSS matches them). */
export function pickFaces(faces: CssFontFace[], family: string, weight: number, style: "normal" | "italic"): CssFontFace[] {
  const fam = faces.filter((f) => f.family.toLowerCase() === family.toLowerCase());
  if (!fam.length) return [];
  const styled = fam.some((f) => f.style === style) ? fam.filter((f) => f.style === style) : fam;
  const dist = (f: CssFontFace) => (weight < f.weights[0] ? f.weights[0] - weight : weight > f.weights[1] ? weight - f.weights[1] : 0);
  const best = Math.min(...styled.map(dist));
  return styled.filter((f) => dist(f) === best);
}

/** Families in a font-family value, in order, without quotes. */
export const familyList = (value: string) =>
  value
    .split(",")
    .map((s) => s.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);
