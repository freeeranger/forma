/**
 * File thumbnails (the hosted dashboard, the desktop start window): the first frame of the first page
 * as a standalone, script-free HTML page scaled to the card's size. A wide card can ask for the frames
 * after it too, as many as fit (`several`), and a small tile for one that fills it (`fill`).
 *
 * Open files render from their live doc. Closed files are read straight from
 * disk into a throwaway doc (never through a Workspace), so a dashboard full
 * of thumbnails doesn't open, watch or write any design.
 */
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isInside } from "./paths";
import * as Y from "yjs";
import {
  exportFramePage,
  frameInfo,
  framesOnPage,
  getNode,
  isFree,
  loadFrame,
  mediaToContainer,
  FRAME_CONTAINER,
  pagesOf,
  setTokensCss,
  tokensCss,
} from "@forma/core";

const READ = "thumbnail";
/** Frames that hug their content have no width; lay them out at a common desktop width. */
const FALLBACK_WIDTH = 1280;
/** Taller than this (height / width) is a long page: fit its width and show the top, instead of shrinking it whole. */
const LONG_PAGE = 2.5;
/** Canvas around frames that are shown whole, in card pixels (unless the caller asks for more). */
const INSET = 10;

/**
 * Scripts can't run (no script-src, and a CSP sandbox even when opened
 * directly). allow-same-origin keeps cookies on /d/<id>/assets/* requests.
 */
export const THUMBNAIL_CSP = [
  "sandbox allow-same-origin",
  "default-src 'none'",
  "img-src 'self' data: https:",
  "media-src 'self' https:",
  "style-src 'unsafe-inline' https:",
  "font-src 'self' https: data:",
  "base-uri 'self'",
  "form-action 'none'",
  "frame-ancestors 'self'",
].join("; ");

/** A frame, and the doc it's in. */
export type Shown = { doc: Y.Doc; frameId: string };
/** How a thumbnail shows a design. */
export type Fit = "one" | "several" | "fill";
/** No card is so wide that it needs more. */
const MOST = 4;
export const fitOf = (v: unknown): Fit => (v === "several" || v === "fill" ? v : "one");

/** The first frames on the first page (a free layer only when there's no frame). */
export function firstFrames(doc: Y.Doc, fit: Fit = "one"): Shown[] {
  const page = pagesOf(doc).get(0)?.get("id");
  const roots = page ? framesOnPage(doc, page) : [];
  const frames = roots.filter((id) => !isFree(getNode(doc, id)));
  return (frames.length ? frames : roots.slice(0, 1)).slice(0, fit === "several" ? MOST : 1).map((frameId) => ({ doc, frameId }));
}

type FrameEntry = { file?: unknown; page?: unknown };

/**
 * The first frames of a closed design, each in a doc of its own (with the design's tokens).
 * None when it has no frames yet. Throws if the folder is gone.
 */
export async function readFirstFrames(dir: string, fit: Fit = "one"): Promise<Shown[]> {
  let meta: { pages?: { id?: unknown }[]; frames?: FrameEntry[] };
  try {
    meta = JSON.parse(await readFile(join(dir, "forma.json"), "utf8"));
  } catch (e) {
    // A file nobody has opened yet has no folder: that's an empty file, not an error.
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  const pages = Array.isArray(meta.pages) ? meta.pages.map((p) => p?.id).filter((id): id is string => typeof id === "string") : [];
  const frames = Array.isArray(meta.frames) ? meta.frames : [];
  // Frames without a known page belong to the first page (as in core's pageOf).
  const framesDir = resolve(dir, "frames");
  const files = frames
    .filter((f) => !pages.length || f.page === pages[0] || !pages.includes(String(f.page)))
    .map((f) => (typeof f.file === "string" ? resolve(dir, f.file) : ""))
    .filter((path) => path && isInside(framesDir, path));
  if (!files.length) return [];
  const tokens = await readFile(join(dir, "tokens.css"), "utf8").catch(() => "");
  // Frames proper: free layers (a lone text or shape on the canvas) only when there's nothing else.
  const found: Shown[] = [];
  let fallback: Shown | null = null;
  for (const path of files) {
    const doc = new Y.Doc();
    setTokensCss(doc, tokens, READ);
    // loadFrame parses (and so sanitizes) the file like any other load.
    const {
      ids: [frameId],
    } = loadFrame(doc, await readFile(path, "utf8"), { x: 0, y: 0 }, READ);
    if (isFree(getNode(doc, frameId))) fallback ??= { doc, frameId };
    else if (found.push({ doc, frameId }) === (fit === "several" ? MOST : 1)) break;
  }
  return found.length || !fallback ? found : [fallback];
}

/** A page with nothing to show; the dashboard draws its own placeholder for it. */
export const EMPTY_THUMBNAIL = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="forma-thumbnail" content="empty"><title>Empty</title></head><body></body></html>
`;

/**
 * The frame as a page `width` × `height` CSS px. Frames are laid out at their
 * own width (so their responsive rules see that width, via container queries)
 * and scaled down with a transform, on a bit of canvas. Short frames are shown
 * whole; long pages (and frames that hug their content) fill the width and
 * show their top.
 */
export function thumbnailPage(shown: Shown[], opts: { width: number; height: number; base: string; inset?: number; fit?: Fit }): string {
  const row = opts.fit === "several" ? rowOf(shown, opts) : [];
  return row.length > 1 ? rowPage(row, opts) : framePage(shown[0], opts);
}

type Box = Shown & { width: number };
/** Between frames in a row, and around the row, in card pixels. */
const GAP = 12;
const AROUND = 16;
/** A phone's screen: no wider than this, and this much taller than it's wide. */
const PHONE = 480;
const TALLEST = 2.17;

/** The first frames that fit the card side by side, each as tall as it (a longer one shows its top). */
function rowOf(shown: Shown[], card: { width: number; height: number }): Box[] {
  const row: Box[] = [];
  let left = card.width - 2 * AROUND;
  for (const it of shown) {
    const { width: w, height: h } = frameInfo(it.doc, it.frameId);
    // As tall as what's in it: on a phone's width that's a screen, or more than one.
    const tall = h ?? (w && w <= PHONE ? w * TALLEST : 0);
    if (!w || !tall) break;
    const width = Math.round(((card.height - 2 * AROUND) * w) / Math.min(tall, w * TALLEST));
    if (width > left) break;
    row.push({ ...it, width });
    left -= width + GAP;
  }
  return row;
}

/** Each frame is a page of its own in here: their styles can't meet. (`srcdoc`: the policy of this page is theirs too.) */
function rowPage(row: Box[], opts: { height: number; base: string }): string {
  const height = opts.height - 2 * AROUND;
  const frames = row.map(({ width, ...it }) => {
    const page = framePage(it, { width, height, base: opts.base, fit: "fill" });
    return `<iframe srcdoc="${attr(page)}" width="${width}" height="${height}" tabindex="-1" title=""></iframe>`;
  });
  return `<!doctype html>
<html lang="en"><head><base href="${attr(opts.base)}"><meta charset="utf-8"><meta name="forma-thumbnail" content="frame"><title>Frames</title>
<style>
html, body { height: 100%; margin: 0; overflow: hidden; background: transparent; }
body { display: flex; align-items: center; justify-content: center; gap: ${GAP}px; }
iframe { flex: none; border: 0; border-radius: 8px; box-shadow: 0 0 0 1px rgb(128 128 128 / 0.28); }
</style></head><body>
${frames.join("\n")}
</body></html>
`;
}

function framePage({ doc, frameId }: Shown, opts: { width: number; height: number; base: string; inset?: number; fit?: Fit }): string {
  const fill = opts.fit === "fill";
  const inset = fill ? 0 : (opts.inset ?? INSET);
  const info = frameInfo(doc, frameId);
  const w = info.width ?? FALLBACK_WIDTH;
  const h = info.height;
  const room = { w: opts.width - 2 * inset, h: opts.height - 2 * inset };
  const whole = h !== undefined && h / w <= LONG_PAGE;
  const scale = Number(
    (fill ? Math.max(room.w / w, h ? room.h / h : 0) : whole ? Math.min(room.w / w, room.h / h) : room.w / w).toFixed(5),
  );
  // Centered, or from the top when taller than the card. Percentages are of the unscaled body (the frame),
  // so this also works for frames whose height is only known after layout.
  const half = `${round(scale * 50)}%`;
  const head = `<meta name="forma-thumbnail" content="frame">
<style>
html { overflow: hidden; background: transparent; }
body {
  width: ${w}px; container: ${FRAME_CONTAINER} / inline-size; transform-origin: 0 0;
  transform: translate(calc(50vw - ${half}), max(${inset}px, calc(50vh - ${half}))) scale(${scale});
}
${fill ? "" : `[data-frame] { box-shadow: 0 0 0 ${round(1 / scale)}px rgb(0 0 0 / 0.08), 0 ${round(2 / scale)}px ${round(8 / scale)}px rgb(0 0 0 / 0.08); }`}
</style>`;
  // <base> goes first so relative URLs in the design's CSS (../assets/…) resolve against it too.
  const page = exportFramePage(doc, frameId, { tokens: tokensCss(doc), title: info.name, head }).replace(
    "<head>\n",
    `<head>\n<base href="${attr(opts.base)}">\n`,
  );
  // Width media queries would test the thumbnail's tiny viewport; make them test the frame's width instead.
  // Only the first <style> (the design's CSS) is rewritten: safeCssText guarantees it holds no "</style".
  const end = page.indexOf("</style>");
  return mediaToContainer(page.slice(0, end)) + page.slice(end);
}

const round = (n: number) => Math.round(n * 100) / 100;
const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
