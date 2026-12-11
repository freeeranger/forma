/**
 * The shared headless Chromium, and single screenshots of a layer (used by
 * capture tests). Agents' pictures and reviews come from view.ts.
 */
import type { Browser } from "playwright";
import type * as Y from "yjs";
import { getNode } from "@design/core";
import { withView } from "./view";

const MAX_SIDE = 2400;
let browserPromise: Promise<Browser> | null = null;

/** The shared headless Chromium (started on first use). */
export async function getBrowser(): Promise<Browser> {
  browserPromise ??= import("playwright").then(({ chromium }) => chromium.launch());
  try {
    return await browserPromise;
  } catch (e) {
    browserPromise = null;
    throw new Error(
      `Couldn't start headless Chromium for rendering. Run "npx playwright install chromium" once, then try again.\n${(e as Error).message.split("\n")[0]}`,
    );
  }
}

export type AssetReader = (name: string) => Promise<Buffer | null>;

/**
 * Screenshot a layer as one image (scaled down when a side would pass 2400px). `assets` serves the
 * design's own images; other URLs load normally, except private addresses when `allowPrivate` is false.
 */
export async function renderLayer(doc: Y.Doc, id: string, scale = 1, assets?: AssetReader, allowPrivate = true) {
  if (!getNode(doc, id)) throw new Error(`Unknown layer id "${id}".`);
  const src = { doc, assets, allowPrivate };
  let shot = await withView(src, [id], { scale }, (v) => v.screenshot(id));
  const longest = Math.max(shot.width, shot.height);
  if (longest > MAX_SIDE) shot = await withView(src, [id], { scale: (scale * MAX_SIDE) / longest }, (v) => v.screenshot(id));
  return shot;
}

export async function closeRenderer() {
  if (browserPromise) await (await browserPromise.catch(() => null))?.close();
  browserPromise = null;
}
