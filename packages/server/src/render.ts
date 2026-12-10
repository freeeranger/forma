/**
 * Screenshots for the `render` tool, so agents can see what they made.
 * Uses headless Chromium with the exact same shadow-DOM setup as the editor.
 */
import type { Browser } from "playwright";
import * as Y from "yjs";
import { frameInfo, frameOf, frameShadowHTML, getNode, globalFrameCss } from "@design/core";

const MAX_SIDE = 2400;
let browserPromise: Promise<Browser> | null = null;

async function browser(): Promise<Browser> {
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

export function renderPageHTML(doc: Y.Doc, frameId: string, tokens: string, baseUrl?: string): string {
  return `<!doctype html><html><head><meta charset="utf-8">${baseUrl ? `<base href="${baseUrl}">` : ""}
<style>${globalFrameCss(doc, [frameId])}
${tokens}
html, body { margin: 0; background: transparent; }</style></head>
<body><div id="host"></div>
<script>document.getElementById("host").attachShadow({ mode: "open" }).innerHTML = ${jsonForScript(frameShadowHTML(doc, frameId))};</script>
</body></html>`;
}

function pngSize(png: Buffer) {
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

/** `baseUrl` is where relative asset URLs resolve (the server's /frames/ path). */
export async function renderLayer(doc: Y.Doc, id: string, tokens: string, scale = 1, baseUrl?: string) {
  if (!getNode(doc, id)) throw new Error(`Unknown layer id "${id}".`);
  const frameId = frameOf(doc, id);
  if (!frameId) throw new Error(`"${id}" is not inside a frame.`);
  const html = renderPageHTML(doc, frameId, tokens, baseUrl);
  const viewportWidth = frameInfo(doc, frameId).width ?? 1440;

  const shoot = async (dpr: number) => {
    const ctx = await (await browser()).newContext({ deviceScaleFactor: dpr, viewport: { width: viewportWidth, height: 900 } });
    try {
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
