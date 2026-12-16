/**
 * Seeing the design as it renders: one headless page holds the frames an
 * agent is working on (each in its own shadow root, exactly like the editor),
 * and from it come pictures, every layer's laid-out box, and the design
 * review in inspector.ts. One page load serves all three, so a change can
 * answer with a picture and its problems quickly.
 */
import type { BrowserContext, Page } from "playwright";
import type * as Y from "yjs";
import {
  frameInfo,
  frameOf,
  frameShadowHTML,
  getNode,
  globalFrameCss,
  isFrame,
  isFree,
  measureTextLayer,
  safeCssText,
  type Box,
  type TextMeasure,
} from "@design/core";
import { INSPECT_SOURCE } from "./inspector";
import { isPublicHost } from "./net";
import { getBrowser } from "./render";

export type Problem = { id: string; name: string; kind: string; severity: "error" | "warning"; message: string };
export type Inspection = { boxes: Map<string, Box>; problems: Problem[]; fonts: { family: string; loaded: boolean }[] };
export type Picture = { png: Buffer; width: number; height: number };
/** `width`: draw the frames at this width (a breakpoint preview, with its data-style-tablet/phone styles). */
export type ViewOptions = { pictureWidth?: number; scale?: number; width?: number };
export type ViewSource = { doc: Y.Doc; assets?: (name: string) => Promise<Buffer | null>; allowPrivate: boolean };

/** Frames reference images as ../assets/<file>; the page resolves them against this made-up origin. */
const ASSET_ORIGIN = "https://design.invalid";
const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  svg: "image/svg+xml",
  woff2: "font/woff2",
  woff: "font/woff",
  ttf: "font/ttf",
  otf: "font/otf",
};
const jsonForScript = (s: string) => JSON.stringify(s).replace(/</g, "\\u003c");
/** Height of one picture chunk in image pixels: models read tall images better in pieces. */
const CHUNK = 1500;

function pageHTML(doc: Y.Doc, frames: string[], width?: number): string {
  // A frame with a width is a size container: its host needs that width (max-content would be 0 under containment).
  const hosts = frames
    .map((id) => {
      const w = width ?? frameInfo(doc, id).width;
      return `<div class="host" data-host="${id}"${w === undefined ? "" : ` style="width: ${w}px"`}></div>`;
    })
    .join("");
  const fill = frames
    .map(
      (id) =>
        `document.querySelector('[data-host="${id}"]').attachShadow({ mode: "open" }).innerHTML = ${jsonForScript(frameShadowHTML(doc, id, { width }))};`,
    )
    .join("\n");
  return `<!doctype html><html><head><meta charset="utf-8"><base href="${ASSET_ORIGIN}/frames/">
<style>${safeCssText(globalFrameCss(doc, frames))}
html, body { margin: 0; background: transparent; }
.host { display: block; width: max-content; min-width: 1px; margin: 0 0 160px; }</style></head>
<body>${hosts}<script>${fill}</script></body></html>`;
}

async function newContext(src: ViewSource, width: number, scale: number): Promise<BrowserContext> {
  const ctx = await (await getBrowser()).newContext({ deviceScaleFactor: scale, viewport: { width, height: 1000 } });
  if (!src.allowPrivate) {
    const checked = new Map<string, Promise<boolean>>();
    await ctx.route(
      (url) => !url.href.startsWith(ASSET_ORIGIN),
      async (route) => {
        const url = new URL(route.request().url());
        if (/^(data|blob|about):$/.test(url.protocol)) return route.continue();
        if (!/^https?:$/.test(url.protocol)) return route.abort("blockedbyclient");
        let ok = checked.get(url.hostname);
        if (!ok) {
          ok = isPublicHost(url.hostname);
          checked.set(url.hostname, ok);
        }
        return (await ok) ? route.continue() : route.abort("blockedbyclient");
      },
    );
  }
  await ctx.route(`${ASSET_ORIGIN}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    const name = decodeURIComponent(path.replace(/^\/assets\//, ""));
    const data = path.startsWith("/assets/") && src.assets ? await src.assets(name) : null;
    if (!data) return route.fulfill({ status: 404 });
    await route.fulfill({ status: 200, body: data, contentType: MIME[name.split(".").pop()!.toLowerCase()] ?? "application/octet-stream" });
  });
  return ctx;
}

export class View {
  private constructor(
    private ctx: BrowserContext,
    private page: Page,
    readonly scale: number,
    private doc: Y.Doc,
  ) {}

  /**
   * Render these frames (or the frames holding these layers). `pictureWidth`
   * sets the device scale so the widest frame comes out about that many pixels wide.
   */
  static async open(src: ViewSource, ids: string[], opts: ViewOptions = {}): Promise<View> {
    const frames = [
      ...new Set(ids.map((id) => (isFrame(getNode(src.doc, id)) ? id : frameOf(src.doc, id))).filter((f): f is string => !!f)),
    ];
    if (!frames.length) throw new Error("Nothing to render: no such frame or layer.");
    // A free layer (a text or shape on the canvas itself) is as wide as it is: no 1440px screen around it.
    const widest = opts.width ?? Math.max(...frames.map((f) => frameInfo(src.doc, f).width ?? (isFree(getNode(src.doc, f)) ? 320 : 1440)));
    const scale = opts.scale ?? (opts.pictureWidth ? Math.min(1, opts.pictureWidth / widest) : 1);
    const ctx = await newContext(src, Math.max(widest, 320), scale);
    try {
      const page = await ctx.newPage();
      await page.setContent(pageHTML(src.doc, frames, opts.width), { waitUntil: "load", timeout: 25_000 });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      return new View(ctx, page, scale, src.doc);
    } catch (e) {
      await ctx.close();
      throw e;
    }
  }

  /** Picture of a layer or frame, split into readable chunks when it's very tall. */
  async picture(id: string, maxChunks = 3): Promise<{ chunks: Picture[]; cut: boolean }> {
    const loc = this.page.locator(`[data-id="${id}"]`).first();
    const box = await loc.boundingBox();
    if (!box || box.width < 1 || box.height < 1) throw new Error(`#${id} isn't visible (hidden, or it has no size).`);
    const chunkCss = CHUNK / this.scale;
    const chunks: Picture[] = [];
    for (let top = 0; top < box.height && chunks.length < maxChunks; top += chunkCss) {
      const height = Math.min(chunkCss, box.height - top);
      const png = await this.page.screenshot({
        clip: { x: box.x, y: box.y + top, width: box.width, height },
        fullPage: true,
        animations: "disabled",
        timeout: 15_000,
      });
      chunks.push({ png, width: png.readUInt32BE(16), height: png.readUInt32BE(20) });
    }
    return { chunks, cut: chunks.length * chunkCss < box.height - 1 };
  }

  /** One picture of a whole layer, however tall. */
  async screenshot(id: string): Promise<Picture> {
    const png = await this.page.locator(`[data-id="${id}"]`).first().screenshot({ animations: "disabled", timeout: 15_000 });
    return { png, width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
  }

  /** A layer's laid-out box in CSS pixels (null when it isn't rendered). */
  box(id: string) {
    return this.page.locator(`[data-id="${id}"]`).first().boundingBox();
  }

  /**
   * A layer alone as a file, for export: everything around it (its parents' backgrounds, siblings)
   * is hidden but keeps its layout, so the layer renders exactly where and how it does on the canvas.
   * PNG keeps transparency; PDF keeps text and shapes as vectors (one page the layer's size).
   */
  async exportFile(id: string, format: "png" | "jpg" | "pdf"): Promise<Buffer> {
    const loc = this.page.locator(`[data-id="${id}"]`).first();
    const sel = isFrame(getNode(this.doc, id)) ? null : `[data-id="${id}"]`;
    await this.page.evaluate((sel) => {
      document.querySelectorAll(".host").forEach((h) => {
        h.shadowRoot?.querySelectorAll("style[data-export]").forEach((s) => {
          s.remove();
        });
      });
      document.body.removeAttribute("style");
      const el = sel ? [...document.querySelectorAll(".host")].map((h) => h.shadowRoot?.querySelector(sel)).find(Boolean) : null;
      if (!el) return;
      const style = document.createElement("style");
      style.setAttribute("data-export", "");
      // Visibility is inherited: the layer must say "visible" itself, its content then follows it.
      style.textContent = `*:not(${sel}, ${sel} *) { visibility: hidden !important; } ${sel} { visibility: visible !important; }`;
      (el.getRootNode() as ShadowRoot).appendChild(style);
    }, sel);
    const box = await loc.boundingBox();
    if (!box || box.width < 1 || box.height < 1) throw new Error(`"${id}" isn't visible (hidden, or it has no size).`);
    if (format !== "pdf") {
      return loc.screenshot({
        animations: "disabled",
        timeout: 30_000,
        ...(format === "jpg" ? { type: "jpeg", quality: 92 } : { omitBackground: true }),
      });
    }
    // Print on one page the layer's size, the page shifted so the layer sits at its origin. Fixed, so
    // printing doesn't split the page into page-sized pieces first (a shifted layer would land on a later page).
    await this.page.emulateMedia({ media: "screen" });
    await this.page.evaluate(
      ({ x, y }) => {
        Object.assign(document.body.style, { position: "fixed", left: `${-(x + scrollX)}px`, top: `${-(y + scrollY)}px` });
      },
      { x: box.x, y: box.y },
    );
    return this.page.pdf({
      width: `${Math.ceil(box.width)}px`,
      height: `${Math.ceil(box.height)}px`,
      printBackground: true,
      pageRanges: "1",
      margin: { top: "0", right: "0", bottom: "0", left: "0" },
    });
  }

  async inspect(frameId: string): Promise<Inspection> {
    const r = (await this.page.evaluate(`(${INSPECT_SOURCE})(${JSON.stringify({ frameId })})`)) as {
      boxes: Record<string, Box>;
      problems: Problem[];
      fonts: { family: string; loaded: boolean }[];
    };
    return { boxes: new Map(Object.entries(r.boxes)), problems: r.problems, fonts: r.fonts };
  }

  /**
   * Draw vector structure over a layer for a close look: every path's outline, the shapes inside
   * boolean groups (dashed), and numbered points ("subpath:point", what data-radii uses).
   */
  async annotate(id: string, vectors: { id: string; vw: number; vh: number; points: { x: number; y: number; label: string }[] }[]) {
    await this.page.evaluate(
      ({ id, vectors }) => {
        const find = (sel: string) => {
          for (const h of document.querySelectorAll(".host")) {
            const el = h.shadowRoot?.querySelector(sel);
            if (el) return el as HTMLElement;
          }
          return null;
        };
        const root = find(`[data-id="${id}"]`);
        if (!root) return;
        const style = document.createElement("style");
        const sel = `[data-id="${id}"]`;
        style.textContent = `${sel} [data-shape="boolean"] > :not([data-result]), ${sel}[data-shape="boolean"] > :not([data-result]) { visibility: visible !important; opacity: 0.45; outline: 1px dashed #e11d48; outline-offset: 0; }
${sel} svg path, ${sel} svg line, ${sel} svg polyline { outline: none; stroke: #e11d48 !important; stroke-width: 1px !important; vector-effect: non-scaling-stroke; }`;
        (root.getRootNode() as ShadowRoot).appendChild(style);
        const NS = "http://www.w3.org/2000/svg";
        for (const v of vectors) {
          const el = find(`[data-id="${v.id}"]`);
          if (!el) continue;
          const svg = document.createElementNS(NS, "svg");
          svg.setAttribute(
            "style",
            "position: absolute; left: 0; top: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; visibility: visible",
          );
          for (const p of v.points) {
            const c = document.createElementNS(NS, "circle");
            c.setAttribute("cx", `${(p.x / v.vw) * 100}%`);
            c.setAttribute("cy", `${(p.y / v.vh) * 100}%`);
            c.setAttribute("r", "3");
            c.setAttribute("style", "fill: #fff; stroke: #e11d48; stroke-width: 1.5px");
            svg.appendChild(c);
            const t = document.createElementNS(NS, "text");
            t.setAttribute("x", `${(p.x / v.vw) * 100}%`);
            t.setAttribute("y", `${(p.y / v.vh) * 100}%`);
            t.setAttribute("dx", "5");
            t.setAttribute("dy", "-5");
            t.setAttribute(
              "style",
              "font: 600 10px system-ui, sans-serif; fill: #e11d48; paint-order: stroke; stroke: #fff; stroke-width: 3px",
            );
            t.textContent = p.label;
            svg.appendChild(t);
          }
          if (getComputedStyle(el).position === "static") el.style.position = "relative";
          el.appendChild(svg);
        }
      },
      { id, vectors },
    );
  }

  /** Where the words of these text layers are (for their glyph outlines). */
  async measureText(ids: string[]): Promise<Record<string, TextMeasure | null>> {
    // The function goes to the page as source; bundlers may wrap named functions in __name().
    const script = `(() => {
      window.__name = window.__name || ((f) => f);
      const measure = (${measureTextLayer.toString()});
      const ids = ${JSON.stringify(ids)};
      const out = {};
      for (const id of ids) {
        let el = null;
        for (const h of document.querySelectorAll(".host")) el = el || (h.shadowRoot && h.shadowRoot.querySelector('[data-id="' + id + '"]'));
        out[id] = el ? measure(el) : null;
      }
      return out;
    })()`;
    return (await this.page.evaluate(script)) as Record<string, TextMeasure | null>;
  }

  async close() {
    await this.ctx.close();
  }
}

/** Open a view, use it, close it. */
export async function withView<T>(src: ViewSource, ids: string[], opts: ViewOptions, fn: (v: View) => Promise<T>): Promise<T> {
  const view = await View.open(src, ids, opts);
  try {
    return await fn(view);
  } finally {
    await view.close();
  }
}
