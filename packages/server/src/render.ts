/**
 * Screenshots for the `render` tool, so agents can see what they made.
 * Uses headless Chromium with the exact same shadow-DOM setup as the editor.
 */
import type { Browser } from "playwright";
import * as Y from "yjs";
import { isPublicHost } from "./net";
import { frameInfo, frameOf, frameShadowHTML, getNode, globalFrameCss, safeCssText } from "@design/core";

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

const jsonForScript = (s: string) => JSON.stringify(s).replace(/</g, "\\u003c");

export function renderPageHTML(doc: Y.Doc, frameId: string, baseUrl?: string): string {
  return `<!doctype html><html><head><meta charset="utf-8">${baseUrl ? `<base href="${baseUrl}">` : ""}
<style>${safeCssText(globalFrameCss(doc, [frameId]))}
html, body { margin: 0; background: transparent; }</style></head>
<body><div id="host"></div>
<script>document.getElementById("host").attachShadow({ mode: "open" }).innerHTML = ${jsonForScript(frameShadowHTML(doc, frameId))};</script>
</body></html>`;
}

function pngSize(png: Buffer) {
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

/** Frames reference images as ../assets/<file>; renders resolve them against this made-up origin. */
const ASSET_ORIGIN = "https://design.invalid";
export type AssetReader = (name: string) => Promise<Buffer | null>;

const MIME: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", svg: "image/svg+xml",
};

/**
 * Screenshot a layer. `assets` serves the design's own images. Other URLs
 * (images, fonts) load normally, except private addresses when
 * `allowPrivate` is false (hosted servers).
 */
export async function renderLayer(doc: Y.Doc, id: string, scale = 1, assets?: AssetReader, allowPrivate = true) {
  if (!getNode(doc, id)) throw new Error(`Unknown layer id "${id}".`);
  const frameId = frameOf(doc, id);
  if (!frameId) throw new Error(`"${id}" is not inside a frame.`);
  const html = renderPageHTML(doc, frameId, `${ASSET_ORIGIN}/frames/`);
  const viewportWidth = frameInfo(doc, frameId).width ?? 1440;

  const shoot = async (dpr: number) => {
    const ctx = await (await getBrowser()).newContext({ deviceScaleFactor: dpr, viewport: { width: viewportWidth, height: 900 } });
    try {
      if (!allowPrivate) {
        const checked = new Map<string, Promise<boolean>>();
        await ctx.route((url) => !url.href.startsWith(ASSET_ORIGIN), async (route) => {
          const url = new URL(route.request().url());
          if (/^(data|blob|about):$/.test(url.protocol)) return route.continue();
          if (!/^https?:$/.test(url.protocol)) return route.abort("blockedbyclient");
          let ok = checked.get(url.hostname);
          if (!ok) checked.set(url.hostname, (ok = isPublicHost(url.hostname)));
          return (await ok) ? route.continue() : route.abort("blockedbyclient");
        });
      }
      await ctx.route(`${ASSET_ORIGIN}/**`, async (route) => {
        const path = new URL(route.request().url()).pathname;
        const name = decodeURIComponent(path.replace(/^\/assets\//, ""));
        const data = path.startsWith("/assets/") && assets ? await assets(name) : null;
        if (!data) return route.fulfill({ status: 404 });
        await route.fulfill({ status: 200, body: data, contentType: MIME[name.split(".").pop()!.toLowerCase()] ?? "application/octet-stream" });
      });
      const page = await ctx.newPage();
      await page.setContent(html, { waitUntil: "load", timeout: 20_000 });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      return await page.locator(`[data-id="${id}"]`).first().screenshot({ animations: "disabled", timeout: 15_000 });
    } finally {
      await ctx.close();
    }
  };

  let png = await shoot(scale);
  let size = pngSize(png);
  const longest = Math.max(size.width, size.height);
  if (longest > MAX_SIDE) {
    png = await shoot((scale * MAX_SIDE) / longest);
    size = pngSize(png);
  }
  return { png, ...size };
}

export async function closeRenderer() {
  if (browserPromise) await (await browserPromise.catch(() => null))?.close();
}
