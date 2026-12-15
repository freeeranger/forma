/**
 * Capture a live web page as editable layers.
 *
 * The URL loads in headless Chromium (JavaScript on, so SPAs render), then a
 * walk over the rendered DOM writes static HTML where every element carries
 * inline styles copied from its computed style. Only values that differ from
 * what the same tag would get inside a frame are written, so the output stays
 * small and editable: author-set sizes keep their units (50%, auto margins,
 * repeat(3, 1fr)) and inherited text styles appear only where they change.
 * Fixed elements become absolute (relative to the frame), sticky ones
 * relative; scripts, hidden content, classes and ids are dropped; the web
 * fonts the page uses come along as @font-face rules in a leading <style>
 * (with local copies of the files when `saveFont` is given: see fontcopy.ts).
 *
 * Responsive and interactive styles come along as overrides (core/overrides.ts):
 * the page is also laid out at the tablet and phone preview widths, and what
 * changes there becomes data-style-tablet / data-style-phone; elements that
 * :hover, :active or :focus rules apply to are put in that state through the
 * DevTools protocol, and what changes becomes data-style-hover/active/focus.
 *
 * This also runs on hosted servers, so the URL and every request the page
 * makes are refused when they resolve to a private or local address, unless
 * `allowPrivate` is set.
 */
import type { BrowserContext, Page, Response } from "playwright";
import { BREAKPOINTS, FRAME_BASE_CSS, STATES } from "@design/core";
import { getBrowser } from "./render";
import { copyFonts, type SaveFont } from "./fontcopy";
import { assertPublicUrl, isPublicHost } from "./net";

export type Capture = {
  title: string;
  url: string;
  html: string;
  width: number;
  height: number;
  background: string;
  warnings: string[];
};

export type CaptureOptions = {
  /** Viewport width (default 1440). */
  width?: number;
  /** Stop descending after this many elements (default 4000). */
  maxNodes?: number;
  /** Overall budget for loading the page (default 30s). */
  timeoutMs?: number;
  /** Allow private, loopback and link-local addresses (local use only). */
  allowPrivate?: boolean;
  /** Copy the font files the page uses into the design (see fontcopy.ts); otherwise they stay linked. */
  saveFont?: SaveFont;
  /** Font source URL → saved copy, shared between captures into the same design. */
  fontCache?: Map<string, string>;
  /** Also lay the page out at tablet and phone width, as breakpoint overrides (default true). */
  responsive?: boolean;
  /** Also capture hover, pressed and focus looks, as state overrides (default true). */
  states?: boolean;
};

const VIEWPORT_HEIGHT = 900;
const MAX_HEIGHT = 20_000;
const FONT_HOSTS = /(^|\.)(fonts\.googleapis\.com|fonts\.bunny\.net|use\.typekit\.net|fonts\.cdnfonts\.com|api\.fontshare\.com|rsms\.me)$/i;

export async function captureUrl(url: string, opts: CaptureOptions = {}): Promise<Capture> {
  const width = opts.width ?? 1440;
  const maxNodes = opts.maxNodes ?? 4000;
  const allowPrivate = opts.allowPrivate ?? false;
  const deadline = Date.now() + (opts.timeoutMs ?? 30_000);
  const left = (cap: number) => Math.max(1, Math.min(cap, deadline - Date.now()));
  const target = await checkUrl(url, allowPrivate);

  const ctx = await (await getBrowser()).newContext({
    viewport: { width, height: VIEWPORT_HEIGHT },
    deviceScaleFactor: 1,
    javaScriptEnabled: true,
    serviceWorkers: "block",
    acceptDownloads: false,
  });
  const warnings: string[] = [];
  try {
    if (!allowPrivate) await guardRequests(ctx, warnings);
    // Keep WebGL frames readable so canvases can be captured as images.
    await ctx.addInitScript(`{
      const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, attrs) {
        return get.call(this, type, /webgl/.test(type) ? { ...attrs, preserveDrawingBuffer: true } : attrs);
      };
    }`);
    const page = await ctx.newPage();
    page.on("dialog", (d) => void d.dismiss().catch(() => {}));
    const sheets = new Map<string, Response>();
    page.on("response", (r) => {
      if (r.request().resourceType() === "stylesheet") sheets.set(r.url(), r);
    });
    // The font files the page asked for: the ones worth copying (other subsets and formats weren't needed).
    const fontRequests = new Set<string>();
    page.on("request", (r) => {
      if (r.resourceType() === "font") fontRequests.add(r.url());
    });

    const res = await page.goto(target.href, { waitUntil: "domcontentloaded", timeout: left(Infinity) });
    if (res && res.status() >= 400) warnings.push(`The page answered HTTP ${res.status()}`);
    await page
      .waitForLoadState("load", { timeout: left(15_000) })
      .catch(() => warnings.push("The page didn't finish loading in time; captured what was there"));
    await page.waitForLoadState("networkidle", { timeout: left(2_500) }).catch(() => {});
    await settle(page, left(6_000));

    const args: SnapArgs = { baseCss: FRAME_BASE_CSS, width, maxNodes, maxHeight: MAX_HEIGHT, mode: "final" };
    // Responsive and state passes, while there's time: they record styles per element for the final walk.
    const narrower = opts.responsive === false ? [] : BREAKPOINTS.filter((b) => width > b.max);
    const extraFamilies: string[] = [];
    if (opts.states !== false || narrower.length) await inPage(page, stillTransitions, true);
    if (opts.states !== false && deadline - Date.now() > 6_000) {
      await captureStates(page, ctx, args).catch(() => warnings.push("Couldn't capture hover, pressed and focus looks"));
    }
    let resized = false;
    for (const bp of narrower) {
      if (deadline - Date.now() < 5_000) break;
      await resize(page, bp.preview);
      resized = true;
      const probe = await inPage(page, snapshot, { ...args, width: bp.preview, mode: "probe", key: bp.key });
      extraFamilies.push(...probe.families);
    }
    if (resized) await resize(page, width);

    const snap = await inPage(page, snapshot, { ...args, seedFamilies: extraFamilies });
    warnings.push(...snap.warnings);

    const used = new Set(snap.families);
    const imports: string[] = [];
    const faces = new Set(snap.faces);
    for (const href of snap.sheets) {
      if (FONT_HOSTS.test(new URL(href).hostname)) {
        imports.push(`@import url("${href}");`);
        continue;
      }
      const text = await sheets
        .get(href)
        ?.text()
        .catch(() => "");
      for (const [rule] of (text ?? "").matchAll(/@font-face\s*\{[^}]*\}/g)) {
        const family = /font-family\s*:\s*([^;}]+)/i.exec(rule)?.[1];
        if (family && used.has(unquote(family))) faces.add(absoluteUrls(rule, href));
      }
    }
    let html = snap.html;
    for (const [i, box] of snap.shots.entries()) {
      const data = await screenshotOf(page, i, box).catch(() => {
        warnings.push("Couldn't capture some canvases or video frames");
        return "";
      });
      html = html.replaceAll(`"capture-shot:${i}"`, `"${data}"`);
    }
    let fontFaces = [...faces];
    if (opts.saveFont && fontFaces.length) {
      const copy = await copyFonts(fontFaces, {
        loaded: fontRequests,
        save: opts.saveFont,
        allowPrivate,
        referer: page.url(),
        cache: opts.fontCache,
      });
      fontFaces = copy.faces;
      if (copy.failed)
        warnings.push(
          `Couldn't copy ${copy.failed} font file${copy.failed === 1 ? "" : "s"} into the design: linked to the site instead, which may not serve fonts to other sites`,
        );
    }
    const css = [...new Set(imports), ...fontFaces].join("\n");
    return {
      title: snap.title,
      url: page.url(),
      html: (css ? `<style>\n${css}\n</style>\n` : "") + html,
      width,
      height: snap.height,
      background: snap.background,
      warnings: [...new Set(warnings)],
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// SSRF guard

const checkUrl = (raw: string, allowPrivate: boolean) => assertPublicUrl(raw, allowPrivate);

/**
 * Every request from the page goes through Node so each redirect hop can be
 * checked too (Chromium follows redirects without asking the route handler).
 */
async function guardRequests(ctx: BrowserContext, warnings: string[]) {
  const hosts = new Map<string, Promise<boolean>>();
  const allowed = (raw: string) => {
    const { protocol, hostname } = new URL(raw);
    if (!/^(https?|wss?):$/.test(protocol)) return Promise.resolve(false);
    let ok = hosts.get(hostname);
    if (!ok) {
      ok = isPublicHost(hostname);
      hosts.set(hostname, ok);
    }
    return ok;
  };
  const refuse = (what: string) => {
    warnings.push(`Blocked requests to private or local addresses (${what})`);
  };

  await ctx.route("**/*", async (route) => {
    const req = route.request();
    const url = req.url();
    try {
      if (/^(data|blob|about):/i.test(url)) return await route.continue();
      if (req.resourceType() === "media") return await route.abort("blockedbyclient");
      if (!(await allowed(url))) {
        refuse(new URL(url).host || url.slice(0, 40));
        return await route.abort("blockedbyclient");
      }
      let res = await route.fetch({ maxRedirects: 0, timeout: 20_000 });
      let next = url;
      for (let hops = 0; res.status() >= 300 && res.status() < 400 && res.headers().location; hops++) {
        next = new URL(res.headers().location, next).href;
        if (hops >= 10 || !(await allowed(next))) {
          refuse(new URL(next).host);
          return await route.abort("blockedbyclient");
        }
        res = await ctx.request.fetch(next, { method: "GET", maxRedirects: 0, timeout: 20_000 });
      }
      // The browser re-requests the checked final URL itself, so relative URLs resolve against it.
      if (next !== url) return await route.fulfill({ status: 302, headers: { location: next } });
      await route.fulfill({ response: res });
    } catch {
      await route.abort().catch(() => {});
    }
  });
  await ctx.routeWebSocket(/.*/, async (ws) => {
    if (await allowed(ws.url()).catch(() => false)) ws.connectToServer();
    else ws.close();
  });
}

// ---------------------------------------------------------------------------
// Page helpers

/** page.evaluate with a typed function, tolerant of esbuild's __name helper (tsx keepNames). */
function inPage<A, R>(page: Page, fn: (arg: A) => R, arg: A): Promise<Awaited<R>> {
  return page.evaluate(`(() => { const __name = (f) => f; return (${fn.toString()})(${JSON.stringify(arg)}); })()`) as Promise<Awaited<R>>;
}

/** Scroll through the page to trigger lazy content, then wait for images, fonts and animations. */
async function settle(page: Page, budget: number) {
  await inPage(
    page,
    async (budget: number) => {
      const start = performance.now();
      const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const within = (p: Promise<unknown>, ms: number) => Promise.race([p, sleep(ms)]);
      const root = document.scrollingElement ?? document.documentElement;
      for (let i = 0, y = 0; i < 40 && performance.now() - start < budget * 0.5; i++) {
        y += innerHeight * 0.8;
        scrollTo({ top: y, behavior: "instant" });
        await sleep(100);
        if (y >= root.scrollHeight - innerHeight) break;
      }
      scrollTo({ top: 0, behavior: "instant" });
      const pending = Array.from(document.images)
        .filter((img) => !img.complete)
        .map((img) => img.decode().catch(() => {}));
      await within(Promise.all(pending), Math.max(0, budget * 0.8 - (performance.now() - start)));
      await within(document.fonts.ready, Math.max(0, budget - (performance.now() - start)));
      for (const a of document.getAnimations()) {
        try {
          if (a.timeline instanceof DocumentTimeline && a.effect?.getComputedTiming().endTime !== Infinity) a.finish();
        } catch {
          // infinite or detached animations stay where they are
        }
      }
      (document.activeElement as HTMLElement | null)?.blur?.();
      await sleep(50);
    },
    budget,
  );
}

/** Transitions off (or back on), so a resize or a forced state shows its end look at once. */
function stillTransitions(on: boolean) {
  const w = window as unknown as { __captureStill?: CSSStyleSheet };
  w.__captureStill ??= new CSSStyleSheet();
  w.__captureStill.replaceSync(on ? "*, *::before, *::after { transition: none !important; }" : "");
  if (!document.adoptedStyleSheets.includes(w.__captureStill))
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, w.__captureStill];
}

/** A new viewport width, and a moment for layout and resize handlers. */
async function resize(page: Page, width: number) {
  await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
  await inPage(page, () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 120)))), null);
}

/**
 * Hover, pressed and focus looks: elements that a :hover, :active or :focus rule targets
 * (in its last compound, so the element itself changes) are marked, then forced into each
 * state through the DevTools protocol while the page records their styles (snapshot's
 * "state" mode). The final walk turns the differences into data-style-hover/active/focus.
 */
async function captureStates(page: Page, ctx: BrowserContext, args: SnapArgs) {
  const marked = await inPage(page, markStates, 300);
  if (!marked) return;
  const cdp = await ctx.newCDPSession(page);
  try {
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
    await inPage(page, snapshot, { ...args, mode: "state", key: "rest" });
    for (const { key } of STATES) {
      const { nodeIds } = await cdp.send("DOM.querySelectorAll", { nodeId: root.nodeId, selector: `[data-capture-state~="${key}"]` });
      if (!nodeIds.length) continue;
      const force = (on: boolean) =>
        Promise.all(
          nodeIds.map((nodeId) =>
            cdp.send("CSS.forcePseudoState", {
              nodeId,
              forcedPseudoClasses: on ? (key === "focus" ? ["focus", "focus-visible"] : [key]) : [],
            }),
          ),
        );
      await force(true);
      try {
        await inPage(page, snapshot, { ...args, mode: "state", key });
      } finally {
        await force(false);
      }
    }
  } finally {
    await cdp.detach().catch(() => {});
  }
}

/**
 * Marks the elements that readable stylesheets give a :hover, :active or :focus(-visible)
 * look of their own (`data-capture-state="hover focus"`), up to `limit`. Rules for every
 * element (`:focus-visible { outline }`) are left out: that's the browser's look, not the design's.
 */
function markStates(limit: number): number {
  const STATE = /:(hover|active|focus-visible|focus)(?![\w-])/g;
  const found = new Map<Element, Set<string>>();
  // Top-level parts of a selector list, and the last compound selector of one.
  const split = (s: string, at: (ch: string) => boolean) => {
    const out: string[] = [];
    let depth = 0;
    let cur = "";
    for (const ch of s) {
      if (ch === "(" || ch === "[") depth++;
      else if (ch === ")" || ch === "]") depth--;
      if (depth === 0 && at(ch)) {
        out.push(cur);
        cur = "";
      } else cur += ch;
    }
    out.push(cur);
    return out;
  };
  const visit = (rules: CSSRuleList) => {
    for (const r of Array.from(rules)) {
      if (found.size >= limit) return;
      if (r instanceof CSSStyleRule) {
        for (const sel of split(r.selectorText, (ch) => ch === ",")) {
          if (sel.includes("&")) continue;
          const last = split(sel.trim(), (ch) => /[\s>+~]/.test(ch)).pop() ?? "";
          const states = [...last.matchAll(STATE)].map((m) => (m[1].startsWith("focus") ? "focus" : m[1]));
          if (!states.length) continue;
          const bare = (s: string) => s.replace(/:(hover|active|focus-visible|focus|focus-within)(?![\w-])/g, "").trim();
          if (!bare(last) || bare(last) === "*") continue;
          let els: Element[] = [];
          try {
            els = Array.from(document.querySelectorAll(bare(sel)));
          } catch {
            continue;
          }
          for (const el of els) {
            if (el instanceof SVGElement) continue;
            if (found.size >= limit && !found.has(el)) break;
            const set = found.get(el) ?? new Set<string>();
            for (const st of states) set.add(st);
            found.set(el, set);
          }
        }
      }
      if ("cssRules" in r) visit((r as CSSGroupingRule).cssRules);
    }
  };
  for (const sheet of [...Array.from(document.styleSheets), ...document.adoptedStyleSheets]) {
    try {
      visit(sheet.cssRules);
    } catch {
      // cross-origin sheet: its states aren't captured
    }
  }
  for (const [el, set] of found) el.setAttribute("data-capture-state", [...set].join(" "));
  return found.size;
}

/** One canvas or video as a WebP data URL: everything else hidden, transparent background. */
async function screenshotOf(page: Page, i: number, clip: { x: number; y: number; width: number; height: number }) {
  const css = `* { visibility: hidden !important; transition: none !important; } [data-capture-shot="${i}"] { visibility: visible !important; }`;
  const toggle = (on: boolean) =>
    inPage(
      page,
      ({ css, on }: { css: string; on: boolean }) => {
        const w = window as unknown as { __captureSheet?: CSSStyleSheet };
        w.__captureSheet ??= new CSSStyleSheet();
        w.__captureSheet.replaceSync(on ? css : "");
        if (!document.adoptedStyleSheets.includes(w.__captureSheet))
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, w.__captureSheet];
      },
      { css, on },
    );
  await toggle(true);
  try {
    const png = await page.screenshot({ clip, fullPage: true, omitBackground: true, timeout: 10_000 });
    return await inPage(
      page,
      async (b64: string) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
        const blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.9 });
        return await new Promise<string>((done) => {
          const reader = new FileReader();
          reader.onload = () => done(String(reader.result));
          reader.readAsDataURL(blob);
        });
      },
      png.toString("base64"),
    );
  } finally {
    await toggle(false);
  }
}

const unquote = (s: string) =>
  s
    .trim()
    .replace(/^["']|["']$/g, "")
    .toLowerCase();

function absoluteUrls(css: string, base: string): string {
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, _q, u: string) => {
    try {
      return `url("${new URL(u, base).href}")`;
    } catch {
      return m;
    }
  });
}

// ---------------------------------------------------------------------------
// The DOM walk. Runs inside the page: everything it needs is defined inside.

type SnapArgs = {
  baseCss: string;
  width: number;
  maxNodes: number;
  maxHeight: number;
  /**
   * final: the HTML, with overrides from the passes before. probe: record each element's
   * styles at this width (`key`: tablet, phone). state: record the styles of the elements
   * marked for a state (`key`: rest, hover, active, focus).
   */
  mode: "final" | "probe" | "state";
  key?: string;
  /** Fonts used only at other widths. */
  seedFamilies?: string[];
};
type Shot = { x: number; y: number; width: number; height: number };
type Snap = {
  html: string;
  title: string;
  height: number;
  background: string;
  faces: string[];
  families: string[];
  sheets: string[];
  shots: Shot[];
  warnings: string[];
};

function snapshot({ baseCss, width, maxNodes, maxHeight, mode, key, seedFamilies }: SnapArgs): Snap {
  type Vals = Record<string, string>;
  type Entry = [string, string];
  type Full = Map<string, string>;
  /** What the passes recorded: per width and per state, each element's styles (or "none": hidden there). */
  const holder = window as unknown as {
    __capture?: { widths: Record<string, Map<Element, Full | "none">>; states: Record<string, Map<Element, Full>> };
  };
  holder.__capture ??= { widths: {}, states: {} };
  const store = holder.__capture;
  if (mode === "probe") store.widths[key!] = new Map();
  if (mode === "state") store.states[key!] = new Map();
  type Defaults = { map: Vals; cs: Vals; inh: Set<string> };

  const SIDES = ["top", "right", "bottom", "left"];
  const CORNERS = ["top-left", "top-right", "bottom-right", "bottom-left"];
  const PROPS = [
    "display",
    "position",
    ...SIDES,
    "z-index",
    "float",
    "clear",
    "box-sizing",
    "width",
    "height",
    "min-width",
    "min-height",
    "max-width",
    "max-height",
    ...SIDES.map((s) => `margin-${s}`),
    ...SIDES.map((s) => `padding-${s}`),
    "flex-direction",
    "flex-wrap",
    "flex-grow",
    "flex-shrink",
    "flex-basis",
    "order",
    "align-items",
    "align-self",
    "align-content",
    "justify-content",
    "justify-items",
    "justify-self",
    "grid-template-columns",
    "grid-template-rows",
    "grid-template-areas",
    "grid-auto-flow",
    "grid-auto-columns",
    "grid-auto-rows",
    "grid-column-start",
    "grid-column-end",
    "grid-row-start",
    "grid-row-end",
    "row-gap",
    "column-gap",
    "overflow-x",
    "overflow-y",
    "background-color",
    "background-image",
    "background-size",
    "background-position",
    "background-repeat",
    "background-clip",
    "background-origin",
    "background-attachment",
    ...SIDES.flatMap((s) => [`border-${s}-width`, `border-${s}-style`, `border-${s}-color`]),
    ...CORNERS.map((c) => `border-${c}-radius`),
    "box-shadow",
    "opacity",
    "outline-style",
    "outline-width",
    "outline-color",
    "outline-offset",
    "text-decoration-line",
    "text-decoration-style",
    "text-decoration-color",
    "text-decoration-thickness",
    "text-underline-offset",
    "text-overflow",
    "vertical-align",
    "object-fit",
    "object-position",
    "aspect-ratio",
    "transform",
    "translate",
    "rotate",
    "scale",
    "transform-origin",
    "filter",
    "backdrop-filter",
    "mix-blend-mode",
    "isolation",
    "clip-path",
    "-webkit-mask-image",
    "-webkit-mask-size",
    "-webkit-mask-repeat",
    "-webkit-mask-position",
    "-webkit-line-clamp",
    "-webkit-box-orient",
    "table-layout",
    "appearance",
  ];
  const INHERITED = [
    "color",
    "font-family",
    "font-size",
    "font-weight",
    "font-style",
    "font-stretch",
    "font-variant-caps",
    "font-variant-numeric",
    "font-feature-settings",
    "line-height",
    "letter-spacing",
    "word-spacing",
    "text-align",
    "text-transform",
    "text-indent",
    "text-shadow",
    "white-space",
    "text-wrap-style",
    "word-break",
    "overflow-wrap",
    "hyphens",
    "visibility",
    "cursor",
    "list-style-type",
    "list-style-position",
    "list-style-image",
    "border-collapse",
    "border-spacing",
    "-webkit-text-fill-color",
    "-webkit-text-stroke-width",
    "-webkit-text-stroke-color",
  ];
  const ALL = [...PROPS, ...INHERITED];
  const INHERITED_SET = new Set(INHERITED);
  /** What a property that one width or state has and another doesn't goes back to. */
  const RESET: Record<string, string> = {
    width: "auto",
    height: "auto",
    "min-width": "auto",
    "min-height": "auto",
    "max-width": "none",
    "max-height": "none",
    top: "auto",
    right: "auto",
    bottom: "auto",
    left: "auto",
    outline: "none",
    "aspect-ratio": "auto",
  };
  /** Unusual values for every inherited property: a child that shows them inherits. */
  const ODD = `color: rgb(1, 2, 3); font-family: zzodd; font-size: 37px; font-weight: 300; font-style: italic;
    font-stretch: 75%; font-variant-caps: small-caps; font-variant-numeric: tabular-nums; font-feature-settings: "zero";
    line-height: 41px; letter-spacing: 3px; word-spacing: 5px; text-align: right; text-transform: uppercase;
    text-indent: 7px; text-shadow: rgb(1, 1, 1) 1px 1px 1px; white-space: pre-wrap; text-wrap-style: balance;
    word-break: break-all; overflow-wrap: anywhere; hyphens: none; visibility: hidden; cursor: crosshair;
    list-style: square inside; border-collapse: collapse; border-spacing: 9px; -webkit-text-fill-color: rgb(4, 5, 6);
    -webkit-text-stroke: 1px rgb(7, 8, 9);`;
  const SKIP = new Set([
    "script",
    "style",
    "noscript",
    "template",
    "link",
    "meta",
    "head",
    "title",
    "base",
    "source",
    "track",
    "wbr",
    "datalist",
    "param",
    "capture-sandbox",
    "capture-probe",
  ]);
  const KNOWN = new Set(
    (
      "a abbr address article aside b bdi bdo blockquote br button caption cite code col colgroup dd del details dfn div " +
      "dl dt em fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr i img input ins kbd label legend " +
      "li main mark menu nav ol output p picture pre progress meter q s samp section select small span strong sub summary " +
      "sup table tbody td textarea tfoot th thead time tr u ul var video svg"
    ).split(" "),
  );
  const PLACEHOLDER = new Set(["iframe", "frame", "object", "embed"]);
  const REPLACED = new Set(["img", "svg", "video", "canvas", "input", "select", "textarea", "progress", "meter"]);
  const UTILITY =
    /^(-?[mp][trblxyse]?-|(min-|max-)?[wh]-|text-|font-|bg-|border|rounded|shadow|flex|grid|gap|space-|items-|justify-|content-|self-|place-|leading-|tracking-|z-|inset|top-|left-|right-|bottom-|opacity|transition|duration|ease|delay|animate|transform|translate|scale|rotate|cursor|select-|pointer|whitespace|truncate|overflow|object-|aspect-|col-|row-|order-|fill-|stroke-|from-|via-|to-|backdrop|blur|ring|outline|divide|sr-only|hidden$|block$|inline|relative$|absolute$|fixed$|sticky$|static$|container$|mx-auto|group|peer|uppercase|lowercase|capitalize|italic|underline|antialiased|shrink|grow|basis|list-|align-|float|clear|table|visible|invisible|isolate|break-|line-clamp|decoration|drop-shadow|sc-|js-|is-|has-)/;

  const warnings = new Set<string>();
  const docEl = document.documentElement;
  const body = document.body ?? docEl;
  const fullHeight = Math.max(docEl.scrollHeight, body.scrollHeight);
  if (fullHeight > maxHeight) warnings.add(`The page is ${fullHeight}px tall; the frame height was capped at ${maxHeight}px`);

  // A sandbox that matches a frame: same base CSS, no author styles. Default
  // styles per tag are measured here.
  const host = document.createElement("capture-sandbox");
  host.setAttribute(
    "style",
    `all: initial !important; display: block !important; position: absolute !important; left: -100000px !important; top: 0 !important; width: ${width}px !important; height: 0 !important; overflow: hidden !important;`,
  );
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `<style>${baseCss}</style><div data-frame style="position: relative; overflow: hidden; width: ${width}px"><div></div><div style="${ODD}"></div></div>`;
  docEl.appendChild(host);
  const frameEl = shadow.querySelector("[data-frame]") as HTMLElement;
  const [plain, odd] = Array.from(frameEl.children) as HTMLElement[];

  const readMap = (el: Element): Vals => {
    const map = el.computedStyleMap();
    const cs = getComputedStyle(el);
    const v: Vals = {};
    for (const p of ALL) {
      let s = "";
      try {
        s = map.get(p)?.toString() ?? "";
      } catch {
        // not in the typed OM: fall back below
      }
      // The typed OM writes big numbers in exponent form (z-index: 2.14748e+09).
      v[p] = s && !/\de[+-]?\d/i.test(s) ? s : cs.getPropertyValue(p);
    }
    return v;
  };
  const readCs = (el: Element, pseudo?: string): Vals => {
    const cs = getComputedStyle(el, pseudo);
    const v: Vals = {};
    for (const p of ALL) v[p] = cs.getPropertyValue(p);
    return v;
  };

  const defaults = new Map<string, Defaults>();
  /** `depth` = enclosing lists, for the UA's nested-list rules (ul ul { list-style: circle }). */
  const defaultsFor = (tag: string, type = "", depth = 0): Defaults => {
    const key = `${tag}:${type}:${depth}`;
    let d = defaults.get(key);
    if (!d) {
      const make = (parent: Element) => {
        for (let i = 0; i < depth; i++) parent = parent.appendChild(document.createElement("ul"));
        const e = parent.appendChild(
          tag === "svg" ? document.createElementNS("http://www.w3.org/2000/svg", "svg") : document.createElement(tag),
        );
        if (type) e.setAttribute("type", type);
        if (tag === "a") e.setAttribute("href", "#");
        return e;
      };
      const a = make(plain);
      const b = make(odd);
      const [plainVals, oddVals, inPlain, inOdd] = [a.parentElement!, b.parentElement!, a, b].map(readMap);
      const inherits = (p: string) => inPlain[p] === plainVals[p] && inOdd[p] === oddVals[p];
      d = { map: inPlain, cs: readCs(a), inh: new Set(INHERITED.filter(inherits)) };
      plain.replaceChildren();
      odd.replaceChildren();
      defaults.set(key, d);
    }
    return d;
  };
  const frameMap = readMap(frameEl);

  const transparent = (c: string) => c === "transparent" || /^rgba\(.*,\s*0\)$/.test(c);
  const htmlBg = getComputedStyle(docEl).backgroundColor;
  const bodyBg = getComputedStyle(body).backgroundColor;
  const background = !transparent(htmlBg) ? htmlBg : !transparent(bodyBg) ? bodyBg : "#ffffff";

  const escText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const escAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const px = (n: number) => `${Math.round(n * 100) / 100}px`;
  const num = (s: string) => parseFloat(s) || 0;
  const short = (v: string[]) =>
    v[0] === v[1] && v[1] === v[2] && v[2] === v[3]
      ? v[0]
      : v[0] === v[2] && v[1] === v[3]
        ? `${v[0]} ${v[1]}`
        : v[1] === v[3]
          ? `${v[0]} ${v[1]} ${v[2]}`
          : v.join(" ");
  const absUrl = (u: string) => {
    try {
      return new URL(u, document.baseURI).href;
    } catch {
      return "";
    }
  };
  const safeUrl = (u: string) => (/^\s*(javascript|vbscript|data:text\/html)/i.test(u) ? "" : u);

  const parentOf = (el: Element): Element | null => {
    const p = el.parentElement;
    if (p) return p;
    const root = el.getRootNode();
    return root instanceof ShadowRoot ? root.host : null;
  };
  const childNodes = (el: Element | ShadowRoot): Node[] => {
    const list = el instanceof Element && el.shadowRoot ? el.shadowRoot.childNodes : el.childNodes;
    return Array.from(list).flatMap((n) => {
      if (!(n instanceof HTMLSlotElement)) return [n];
      const assigned = n.assignedNodes({ flatten: true });
      return assigned.length ? assigned : childNodes(n);
    });
  };
  const makesCB = (el: Element, positioned: boolean) => {
    const c = getComputedStyle(el);
    return (
      (positioned && c.position !== "static") ||
      c.transform !== "none" ||
      c.filter !== "none" ||
      c.perspective !== "none" ||
      c.backdropFilter !== "none" ||
      /paint|layout|strict|content/.test(c.contain) ||
      /transform|filter|perspective/.test(c.willChange) ||
      c.translate !== "none" ||
      c.rotate !== "none" ||
      c.scale !== "none"
    );
  };
  const containingBlock = (el: Element, positioned: boolean): Element | null => {
    for (let p = parentOf(el); p && p !== docEl; p = parentOf(p)) if (makesCB(p, positioned)) return p;
    return null;
  };
  /** Border box without the element's own transforms, in page coordinates. */
  const untransformedRect = (el: Element) => {
    const st = (el as HTMLElement).style;
    if (!st) return el.getBoundingClientRect();
    const saved = el.getAttribute("style");
    for (const p of ["transform", "translate", "rotate", "scale"]) st.setProperty(p, "none", "important");
    const r = el.getBoundingClientRect();
    if (saved === null) el.removeAttribute("style");
    else el.setAttribute("style", saved);
    return r;
  };

  const nameOf = (el: Element): string => {
    const tag = el.localName;
    const id = /^[a-zA-Z][\w-]{1,40}$/.test(el.id) && !/\d{3}|[a-z][A-Z]/.test(el.id) ? el.id : "";
    const cls = Array.from(el.classList).find((c) => /^[a-zA-Z][a-zA-Z_-]{2,40}$/.test(c) && !UTILITY.test(c) && !/[a-z][A-Z]/.test(c));
    const base = KNOWN.has(tag) ? tag : tag.includes("-") ? tag : "";
    if (id) return `${base || tag}#${id}`;
    if (cls) return `${base || tag}.${cls}`;
    return KNOWN.has(tag) ? "" : base;
  };

  let count = 0;
  let svgCount = 0;
  /** Inside an output <pre>/<textarea>, where parsing keeps whitespace as is. */
  let inPre = 0;
  const families = new Set<string>(seedFamilies ?? []);
  const addFamilies = (list: string) =>
    list.split(",").forEach((f) => {
      families.add(
        f
          .trim()
          .replace(/^["']|["']$/g, "")
          .toLowerCase(),
      );
    });

  type StyleCtx = {
    v: Vals;
    pv: Vals;
    dv: Vals;
    inh: Set<string>;
    replaced?: boolean;
    root?: boolean;
    /** Widths of spaces next to the element that parsing would drop (see emit). */
    space?: number;
    lead?: number;
    pseudo?: boolean;
    el?: Element;
    /** Every layout and paint property, not only those that differ (text styles still only where they change): for comparing widths and states. */
    all?: boolean;
  };

  /** Inline style entries for one element (or pseudo-element). */
  const styleOf = ({ v, pv, dv, inh, replaced, root, pseudo, el, space = 0, lead = 0, all = false }: StyleCtx): Entry[] => {
    const out: Entry[] = [];
    const put = (p: string, val: string) => out.push([p, val]);
    const exp = (p: string) => (inh.has(p) ? pv[p] : dv[p]);
    const differs = (p: string) => (all && !INHERITED_SET.has(p)) || v[p] !== exp(p);
    const putIf = (...ps: string[]) =>
      ps.forEach((p) => {
        differs(p) && put(p, v[p]);
      });

    // Flex and grid items are blockified; that's implied by the parent.
    const blockified = /flex|grid/.test(pv.display) && v.display === dv.display.replace(/^inline-?/, "").replace(/^$/, "block");
    if (all || (differs("display") && !blockified)) put("display", v.display);

    // Position. Fixed → absolute against the frame; sticky → relative without offsets.
    const srcPos = v.position;
    const pos = srcPos === "fixed" ? "absolute" : srcPos === "sticky" ? "relative" : srcPos;
    if (all || pos !== dv.position) put("position", pos);
    const abs = pos === "absolute";
    if (abs && el && !pseudo && (srcPos === "fixed" || !containingBlock(el, true))) {
      const cb = containingBlock(el, true);
      const r = untransformedRect(el);
      const cbr = cb ? untransformedRect(cb) : null;
      const cs = getComputedStyle(el);
      // Auto margins don't center once the box is pinned by top/left only.
      for (const s of SIDES) if (v[`margin-${s}`] === "auto") v = { ...v, [`margin-${s}`]: cs.getPropertyValue(`margin-${s}`) };
      const ox = cbr && cb ? cbr.left + cb.clientLeft : -scrollX;
      const oy = cbr && cb ? cbr.top + cb.clientTop : -scrollY;
      put("top", px(r.top - oy - num(cs.marginTop)));
      put("left", px(r.left - ox - num(cs.marginLeft)));
    } else if (abs && pseudo) {
      if (v.top !== "auto") put("top", v.top);
      if (v.left !== "auto") put("left", v.left);
    } else if (pos !== "static" && srcPos !== "sticky") {
      for (const s of SIDES) if (v[s] !== "auto") put(s, v[s]);
    }
    putIf("z-index", "float", "clear", "box-sizing");

    // Sizes: author values (percentages, auto) where they exist, measured px where layout needs them.
    if (replaced || (v.display !== "inline" && v.display !== "contents")) {
      const cs = el && !pseudo ? getComputedStyle(el) : null;
      if ((replaced || abs) && cs) {
        put("width", px(num(cs.width)));
        put("height", px(num(cs.height)));
      } else {
        for (const p of ["width", "height"]) {
          if (v[p] === "auto" || !differs(p)) continue;
          put(p, root && cs && v[p].includes("%") ? px(num(cs[p as "width" | "height"])) : v[p]);
        }
      }
      putIf("min-width", "min-height", "max-width", "max-height");
    }

    let spaced = false;
    for (const [side, w] of [
      ["right", space],
      ["left", lead],
    ] as const) {
      if (w > 0 && v[`margin-${side}`].endsWith("px")) {
        v = { ...v, [`margin-${side}`]: px(num(v[`margin-${side}`]) + w) };
        spaced = true;
      }
    }
    for (const box of ["margin", "padding"]) {
      const ps = SIDES.map((s) => `${box}-${s}`);
      if (ps.some(differs) || (box === "margin" && spaced)) put(box, short(ps.map((p) => v[p])));
    }

    if (["flex-grow", "flex-shrink", "flex-basis"].some(differs)) put("flex", `${v["flex-grow"]} ${v["flex-shrink"]} ${v["flex-basis"]}`);
    putIf(
      "flex-direction",
      "flex-wrap",
      "order",
      "align-items",
      "align-self",
      "align-content",
      "justify-content",
      "justify-items",
      "justify-self",
    );
    putIf("grid-template-columns", "grid-template-rows", "grid-template-areas", "grid-auto-flow", "grid-auto-columns", "grid-auto-rows");
    for (const g of ["grid-column", "grid-row"]) {
      if (differs(`${g}-start`) || differs(`${g}-end`)) put(g, `${v[`${g}-start`]} / ${v[`${g}-end`]}`);
    }
    if (differs("row-gap") || differs("column-gap"))
      put("gap", v["row-gap"] === v["column-gap"] ? v["row-gap"] : `${v["row-gap"]} ${v["column-gap"]}`);
    if (differs("overflow-x") || differs("overflow-y"))
      put("overflow", v["overflow-x"] === v["overflow-y"] ? v["overflow-x"] : `${v["overflow-x"]} ${v["overflow-y"]}`);

    // Background
    const bgLonghands = [
      "background-image",
      "background-size",
      "background-position",
      "background-repeat",
      "background-clip",
      "background-origin",
      "background-attachment",
    ];
    const bgColor = differs("background-color") && !(root && v["background-color"] === background);
    if (bgLonghands.some(differs)) {
      if (bgColor) put("background-color", v["background-color"]);
      putIf(...bgLonghands);
    } else if (bgColor) put("background", v["background-color"]);

    // Border
    const side = (vals: Vals, s: string) => {
      const style = vals[`border-${s}-style`];
      const w = vals[`border-${s}-width`];
      if (style === "none" || style === "hidden" || num(w) === 0) return "none";
      const c = vals[`border-${s}-color`];
      return `${w} ${style}${c === v.color || c === "currentcolor" ? "" : ` ${c}`}`;
    };
    const sides = SIDES.map((s) => side(v, s));
    const defSides = SIDES.map((s) => side(dv, s));
    if (all)
      SIDES.forEach((s, i) => {
        put(`border-${s}`, sides[i]);
      });
    else if (sides.some((b, i) => b !== defSides[i])) {
      if (sides.every((b) => b === sides[0])) put("border", sides[0]);
      else
        SIDES.forEach((s, i) => {
          sides[i] !== defSides[i] && put(`border-${s}`, sides[i]);
        });
    }
    const corners = CORNERS.map((c) => `border-${c}-radius`);
    if (corners.some(differs)) {
      const vals = corners.map((p) => v[p]);
      if (vals.some((x) => x.includes(" "))) putIf(...corners);
      else put("border-radius", short(vals));
    }

    putIf("box-shadow", "opacity");
    if (v["outline-style"] !== "none" && ["outline-style", "outline-width", "outline-color"].some(differs)) {
      put("outline", `${v["outline-width"]} ${v["outline-style"]} ${v["outline-color"]}`);
    }
    if (v["outline-style"] !== "none") putIf("outline-offset");
    const deco = v["text-decoration-line"];
    if (
      all ||
      deco !== exp("text-decoration-line") ||
      (deco !== "none" && ["text-decoration-style", "text-decoration-color"].some(differs))
    ) {
      const c = v["text-decoration-color"];
      put(
        "text-decoration",
        [
          deco,
          deco !== "none" && v["text-decoration-style"] !== "solid" ? v["text-decoration-style"] : "",
          deco !== "none" && c !== v.color && c !== "currentcolor" ? c : "",
        ]
          .filter(Boolean)
          .join(" "),
      );
    }
    if (deco !== "none") putIf("text-decoration-thickness", "text-underline-offset");
    putIf("text-overflow", "vertical-align", "object-fit", "object-position", "transform", "translate", "rotate", "scale");
    if (!(replaced && v["aspect-ratio"].startsWith("auto"))) putIf("aspect-ratio");
    if (["transform", "translate", "rotate", "scale"].some((p) => v[p] !== "none")) putIf("transform-origin");
    putIf("filter", "backdrop-filter", "mix-blend-mode", "isolation", "clip-path", "-webkit-mask-image");
    if (v["-webkit-mask-image"] !== "none") putIf("-webkit-mask-size", "-webkit-mask-repeat", "-webkit-mask-position");
    putIf("-webkit-line-clamp", "-webkit-box-orient", "table-layout", "appearance");

    // Text, only where it differs from what would be inherited.
    for (const p of INHERITED) {
      if (!differs(p)) continue;
      if (p === "-webkit-text-fill-color" && v[p] === v.color) continue;
      if (p === "cursor" && /^(auto|default)$/.test(v[p])) continue;
      if (p === "-webkit-text-stroke-color" && (num(v["-webkit-text-stroke-width"]) === 0 || v[p] === v.color)) continue;
      put(p, v[p]);
    }
    return out;
  };

  const styleAttr = (entries: Entry[]) =>
    entries.length ? ` style="${escAttr(entries.map(([p, val]) => `${p}: ${val}`).join("; "))}"` : "";
  const attrsOut = (attrs: Entry[]) => attrs.map(([k, val]) => (val === "" ? ` ${k}` : ` ${k}="${escAttr(val)}"`)).join("");

  const textOut = (s: string, ws: string) => {
    if (/^(pre|pre-wrap|break-spaces)$/.test(ws)) {
      if (inPre) return escText(s);
      return escText(s)
        .replace(/ {2,}/g, (m) => ` ${"\u00a0".repeat(m.length - 1)}`)
        .replace(/\r?\n/g, "<br>");
    }
    if (ws === "pre-line") return escText(s.replace(/[ \t\f\r]+/g, " ")).replace(/ ?\n ?/g, "<br>");
    return escText(s.replace(/[ \t\n\r\f]+/g, " "));
  };

  const pseudoOut = (el: Element, which: "::before" | "::after", elCs: () => Vals): string => {
    const ps = getComputedStyle(el, which);
    const content = ps.content;
    if (!content || content === "none" || content === "normal" || ps.display === "none") return "";
    const strings = content.match(/"(?:[^"\\]|\\.)*"/g) ?? [];
    const text = strings.map((s) => s.slice(1, -1).replace(/\\(.)/g, "$1")).join("");
    if (/^\s+$/.test(text) && ps.display === "inline") return ""; // see pseudoSpace
    if (!text) {
      if (/\b(counters?|attr)\(/.test(content)) return "";
      // Empty block pseudos matter for layout (clearfix), the rest only when they paint.
      const layout = ps.display !== "inline" && (ps.clear !== "none" || /table/.test(ps.display));
      const visible =
        layout ||
        !transparent(ps.backgroundColor) ||
        ps.backgroundImage !== "none" ||
        ps.boxShadow !== "none" ||
        SIDES.some((s) => num(ps.getPropertyValue(`border-${s}-width`)) > 0 && ps.getPropertyValue(`border-${s}-style`) !== "none");
      if (!visible || (!layout && (num(ps.width) === 0 || num(ps.height) === 0))) return "";
    }
    const v = readCs(el, which);
    const d = defaultsFor("span");
    const entries = styleOf({ v, pv: elCs(), dv: d.cs, inh: d.inh, pseudo: true, el });
    if (v.display !== "inline" && !entries.some(([p]) => p === "width")) {
      if (v.width !== "auto") entries.push(["width", v.width]);
      if (v.height !== "auto") entries.push(["height", v.height]);
    }
    addFamilies(v["font-family"]);
    count++;
    return `<span data-name="${which}"${styleAttr(entries)}>${escText(text)}</span>`;
  };

  const svgOut = (el: SVGSVGElement, attrs: Entry[], entries: Entry[]): string => {
    const clone = el.cloneNode(true) as SVGSVGElement;
    const all = (root: Element) => [root, ...Array.from(root.querySelectorAll("*"))];
    // Bake CSS-applied paint into attributes, and drop what's hidden or active.
    const PAINT: Record<string, string> = {
      fill: "rgb(0, 0, 0)",
      stroke: "none",
      "stroke-width": "1px",
      "stroke-linecap": "butt",
      "stroke-linejoin": "miter",
      "stroke-dasharray": "none",
      "fill-opacity": "1",
      "stroke-opacity": "1",
      "fill-rule": "nonzero",
    };
    const src = all(el);
    const dst = all(clone);
    const remove: Element[] = [];
    src.forEach((s, i) => {
      const c = dst[i];
      for (const a of Array.from(c.attributes)) if (/^on/i.test(a.name)) c.removeAttribute(a.name);
      if (/^(script|foreignObject)$/i.test(s.localName)) {
        remove.push(c);
        return;
      }
      const cs = getComputedStyle(s);
      if (i > 0 && cs.display === "none" && !s.closest("defs, symbol, clipPath, mask, pattern, linearGradient, radialGradient")) {
        remove.push(c);
        return;
      }
      const parent = i === 0 ? null : getComputedStyle(s.parentElement as Element);
      for (const [p, initial] of Object.entries(PAINT)) {
        if (s.hasAttribute(p)) continue;
        const val = cs.getPropertyValue(p);
        if (val && val !== (parent ? parent.getPropertyValue(p) : initial)) c.setAttribute(p, val);
      }
    });
    remove.forEach((r) => {
      r.remove();
    });
    // Pull in <use> targets that live elsewhere in the page (icon sprites).
    const missing = new Set<string>();
    for (const use of Array.from(clone.querySelectorAll("use"))) {
      const ref = (use.getAttribute("href") ?? use.getAttribute("xlink:href") ?? "").trim();
      if (ref.startsWith("#") && !clone.querySelector(`[id="${CSS.escape(ref.slice(1))}"]`)) missing.add(ref.slice(1));
    }
    if (missing.size) {
      const defs = clone.insertBefore(document.createElementNS("http://www.w3.org/2000/svg", "defs"), clone.firstChild);
      const scope = el.getRootNode() as Document | ShadowRoot;
      for (const id of missing) {
        const target = scope.getElementById?.(id) ?? document.getElementById(id);
        if (target) defs.appendChild(target.cloneNode(true));
      }
    }
    // Ids are scoped per page in the source but share one frame here.
    const ids = new Set(Array.from(clone.querySelectorAll("[id]")).map((n) => n.id));
    if (ids.size) {
      const prefix = `c${++svgCount}-`;
      for (const n of all(clone)) {
        for (const a of Array.from(n.attributes)) {
          let val = a.value;
          if (a.name === "id" && ids.has(val)) val = prefix + val;
          else if (/^(xlink:)?href$/.test(a.name) && val.startsWith("#") && ids.has(val.slice(1))) val = `#${prefix}${val.slice(1)}`;
          else val = val.replace(/url\(\s*['"]?#([^'")]+)['"]?\s*\)/g, (m, id: string) => (ids.has(id) ? `url(#${prefix}${id})` : m));
          if (val !== a.value) n.setAttribute(a.name, val);
        }
        if (n.localName === "style" && n.textContent) {
          n.textContent = n.textContent.replace(/#([\w-]+)/g, (m, id: string) => (ids.has(id) ? `#${prefix}${id}` : m));
        }
      }
    }
    const keepClasses = !!clone.querySelector("style");
    for (const n of all(clone)) if (!keepClasses || n === clone) n.removeAttribute("class");
    for (const n of all(clone)) n.removeAttribute("data-capture-state");
    for (const a of ["style", "id", "data-name"]) clone.removeAttribute(a);
    for (const [k, val] of attrs) clone.setAttribute(k, val);
    if (entries.length) clone.setAttribute("style", entries.map(([p, val]) => `${p}: ${val}`).join("; "));
    count += clone.querySelectorAll("*").length;
    return clone.outerHTML;
  };

  /** Rendered width of the whitespace-only text between kids[i] and the next element, if that's all there is. */
  const spaceAfter = (kids: Node[], i: number) => {
    let width = 0;
    let text = "";
    for (let j = i + 1; j < kids.length; j++) {
      const n = kids[j];
      if (n instanceof Element) return /^[ \t\n\r\f]+$/.test(text) ? width : 0;
      if (n.nodeType !== Node.TEXT_NODE) continue;
      text += n.nodeValue ?? "";
      const range = document.createRange();
      range.selectNodeContents(n);
      width += range.getBoundingClientRect().width;
    }
    return 0;
  };

  // Canvases and video frames are screenshotted from Node (works for WebGL,
  // offscreen and tainted canvases) unless something would be applied twice:
  // a transform that changes their size, or opacity/filters above them.
  const shots: Shot[] = [];
  const shot = (el: HTMLCanvasElement | HTMLVideoElement, rect: DOMRect): string => {
    if (mode !== "final") return "capture-shot:probe";
    const el2 = el as HTMLElement;
    let ok =
      el.getRootNode() === document &&
      shots.length < 12 &&
      rect.width >= 4 &&
      rect.height >= 4 &&
      Math.abs(rect.width - el2.offsetWidth) < 1 &&
      Math.abs(rect.height - el2.offsetHeight) < 1;
    for (let e: Element | null = el; ok && e && e !== docEl; e = parentOf(e)) {
      const c = getComputedStyle(e);
      ok = num(c.opacity) >= 1 && c.filter === "none" && c.mixBlendMode === "normal";
    }
    if (!ok) return "";
    el.setAttribute("data-capture-shot", String(shots.length));
    shots.push({ x: rect.left + scrollX, y: rect.top + scrollY, width: rect.width, height: rect.height });
    return `capture-shot:${shots.length - 1}`;
  };
  const pixels = (canvas: HTMLCanvasElement) => {
    if (mode !== "final") return "";
    try {
      const data = canvas.toDataURL("image/webp", 0.9);
      return data.length < 2_000_000 ? data : "";
    } catch {
      return "";
    }
  };

  /** Width of a pseudo-element that is just a space (content: " "), measured in the element's font. */
  const pseudoSpace = (el: Element, which: "::before" | "::after") => {
    const ps = getComputedStyle(el, which);
    if (ps.display !== "inline" || !/^"\s+"$/.test(ps.content)) return 0;
    const probe = document.createElement("capture-probe");
    probe.style.whiteSpace = "pre";
    probe.textContent = ps.content.slice(1, -1);
    el.appendChild(probe);
    const width = probe.getBoundingClientRect().width;
    probe.remove();
    return width;
  };

  /** Rendered width of whitespace at the start or end of an inline element's content. */
  const edgeSpace = (kids: Node[], end: boolean) => {
    let width = 0;
    for (const n of end ? [...kids].reverse() : kids) {
      if (n.nodeType !== Node.TEXT_NODE) return width;
      const text = n.nodeValue ?? "";
      const ws = (end ? /[ \t\n\r\f]*$/ : /^[ \t\n\r\f]*/).exec(text)![0].length;
      const range = document.createRange();
      range.setStart(n, end ? text.length - ws : 0);
      range.setEnd(n, end ? text.length : ws);
      if (ws) width += range.getBoundingClientRect().width;
      if (ws < text.length) return width;
    }
    return width;
  };

  /** The tag an element is written as, and the defaults it's compared with. */
  const tagOf = (el: Element, v: Vals, root: boolean, canvasImg: string) => {
    const local = el.localName;
    const placeholder = PLACEHOLDER.has(local);
    const tag =
      root || placeholder || (local === "canvas" && !canvasImg)
        ? "div"
        : local === "canvas"
          ? "img"
          : KNOWN.has(local)
            ? local
            : /^inline\b/.test(v.display) || v.display === "inline"
              ? "span"
              : "div";
    const type = tag === "input" || tag === "button" ? (el.getAttribute("type") ?? "").toLowerCase() : "";
    let depth = 0;
    if (/^(ul|ol|menu)$/.test(tag))
      for (let p = parentOf(el); p && depth < 2; p = parentOf(p)) if (/^(ul|ol|menu|dir)$/.test(p.localName)) depth++;
    return { tag, type, d: defaultsFor(tag, type, depth) };
  };

  /** Overrides from the earlier passes: what differs at each width and in each state. */
  const overridesOf = (el: Element, full: () => Full, d: Defaults): Entry[] => {
    const reset = (p: string) => (INHERITED_SET.has(p) ? (d.inh.has(p) ? "inherit" : d.map[p]) : RESET[p]);
    const diff = (from: Full, to: Full, keep: string[] = []) => {
      const out: Entry[] = [];
      for (const [p, val] of to) if (from.get(p) !== val || keep.includes(p)) out.push([p, val]);
      for (const [p, val] of from) {
        const r = to.has(p) ? undefined : reset(p);
        if (r !== undefined && r !== val) out.push([p, r]);
      }
      return out;
    };
    const attr = (k: string, e: Entry[]): Entry[] =>
      e.length ? [[`data-style-${k}`, e.map(([p, val]) => `${p}: ${val}`).join("; ")]] : [];
    const out: Entry[] = [];
    const tablet = store.widths.tablet?.get(el);
    const phone = store.widths.phone?.get(el);
    if (tablet === "none") out.push(...attr("tablet", [["display", "none"]]));
    else if (tablet) out.push(...attr("tablet", diff(full(), tablet)));
    if (phone === "none") {
      if (tablet !== "none") out.push(...attr("phone", [["display", "none"]]));
    } else if (phone) out.push(...attr("phone", tablet === "none" ? diff(full(), phone, ["display"]) : diff(tablet ?? full(), phone)));
    const rest = store.states.rest?.get(el);
    if (rest)
      for (const k of ["hover", "active", "focus"]) {
        const look = store.states[k]?.get(el);
        if (look) out.push(...attr(k, diff(rest, look)));
      }
    return out;
  };

  /** An element's styles for comparing (state pass): as the walk would see them. */
  const fullOf = (el: Element): Full | null => {
    const parent = parentOf(el);
    if (!parent || el === body || el instanceof SVGElement || getComputedStyle(el).display === "none") return null;
    const v = readMap(el);
    const { d } = tagOf(el, v, false, el.localName === "canvas" ? "x" : "");
    const replaced = REPLACED.has(el.localName) || PLACEHOLDER.has(el.localName);
    return new Map(styleOf({ v, pv: readMap(parent), dv: d.map, inh: d.inh, el, replaced, all: true }));
  };

  const emit = (el: Element, pv: Vals, root = false, space = 0): string => {
    const local = el.localName;
    if (SKIP.has(local) || el === host) return "";
    if (el instanceof SVGElement && local !== "svg") return "";
    if (count >= maxNodes) {
      warnings.add(`Stopped after ${maxNodes} elements; the rest of the page was left out`);
      return "";
    }
    const cs = getComputedStyle(el);
    if (cs.display === "none") {
      if (mode === "probe") store.widths[key!].set(el, "none");
      return "";
    }
    const rect = el.getBoundingClientRect();
    const clips = cs.overflow !== "visible" || cs.clip.startsWith("rect");
    if (cs.display !== "contents" && clips && (rect.width < 2 || rect.height < 2)) return "";

    const v = readMap(el);
    const placeholder = PLACEHOLDER.has(local);
    const canvasImg = local === "canvas" ? shot(el as HTMLCanvasElement, rect) || pixels(el as HTMLCanvasElement) : "";
    const { tag, type, d } = tagOf(el, v, root, canvasImg);
    count++;

    let elCs: Vals | null = null;
    const myCs = () => (elCs ??= readCs(el));
    const before = pseudoOut(el, "::before", myCs);
    const after = pseudoOut(el, "::after", myCs);
    // Parsing trims whitespace at the edges of an element's text; for inline
    // elements that space is visible, so it becomes margin too.
    const kids = childNodes(el);
    const inline = v.display === "inline" && !inPre;
    const trail = inline && !after ? edgeSpace(kids, true) + pseudoSpace(el, "::after") : 0;
    const lead = inline && !before ? edgeSpace(kids, false) + pseudoSpace(el, "::before") : 0;
    const ctx: StyleCtx = {
      v,
      pv,
      dv: d.map,
      inh: d.inh,
      root,
      el,
      space: space + trail,
      lead,
      replaced: REPLACED.has(local) || placeholder,
    };
    const entries = styleOf(ctx);
    let full: Full | null = null;
    const fullNow = () => (full ??= new Map(styleOf({ ...ctx, all: true })));
    if (mode === "probe") store.widths[key!].set(el, fullNow());
    if (placeholder || (local === "canvas" && !canvasImg)) {
      entries.push(["background", "#e2e8f0"]);
      warnings.add(`Replaced <${local}> with a gray placeholder (embedded content can't be captured)`);
    }
    addFamilies(v["font-family"]);

    const attrs: Entry[] = [];
    const name = root ? "body" : nameOf(el) || (placeholder ? local : "");
    if (name) attrs.push(["data-name", name]);
    const get = (a: string) => el.getAttribute(a);
    if (tag === "a" && get("href") !== null) {
      const href = safeUrl((el as HTMLAnchorElement).href);
      if (href) attrs.push(["href", href]);
    }
    if (tag === "img") {
      const img = el as HTMLImageElement;
      let src = canvasImg || img.currentSrc || img.src;
      const lazy = get("data-src") ?? get("data-lazy-src") ?? get("data-original");
      if ((!src || (/^data:image\/gif/.test(src) && !img.naturalWidth)) && lazy) src = absUrl(lazy);
      if (src) attrs.push(["src", src]);
      if (get("alt") !== null) attrs.push(["alt", get("alt") ?? ""]);
    }
    if (tag === "video") {
      const video = el as HTMLVideoElement;
      const poster = video.poster || (video.readyState >= 2 ? shot(video, rect) : "");
      if (poster) attrs.push(["poster", poster]);
      if (video.currentSrc || video.src) attrs.push(["src", video.currentSrc || video.src]);
    }
    for (const a of ["title", "aria-label", "role", "colspan", "rowspan", "start", "reversed", "open"]) {
      const val = get(a);
      if (val !== null) attrs.push([a, val]);
    }
    if (type) attrs.push(["type", type]);
    if (mode === "final" && !root) attrs.push(...overridesOf(el, fullNow, d));
    if (tag === "input" || tag === "textarea") {
      const input = el as HTMLInputElement;
      const ph = getComputedStyle(el, "::placeholder");
      if (input.placeholder && !transparent(ph.color) && ph.opacity !== "0") attrs.push(["placeholder", input.placeholder]);
      if (tag === "input" && /^(checkbox|radio)$/.test(type)) {
        if (input.checked) attrs.push(["checked", ""]);
      } else if (tag === "input" && input.value && !/^(password|file|hidden)$/.test(type)) {
        attrs.push(["value", input.value]);
      }
    }

    if (tag === "svg") return svgOut(el as SVGSVGElement, attrs, entries);
    const open = `<${tag}${attrsOut(attrs)}${styleAttr(entries)}>`;
    if (tag === "img" || tag === "input" || tag === "hr" || tag === "br" || placeholder || (tag === "div" && local === "canvas")) {
      return tag === "div" ? `${open}</div>` : open;
    }
    if (tag === "textarea") return `${open}${escText((el as HTMLTextAreaElement).value)}</textarea>`;
    if (tag === "select") {
      const sel = el as HTMLSelectElement;
      return `${open}<option>${escText(sel.selectedOptions[0]?.text ?? "")}</option></select>`;
    }

    let inner = "";
    const ws = v["white-space"];
    if (tag === "pre") inPre++;
    let spaced = false;
    kids.forEach((child, i) => {
      if (child.nodeType === Node.TEXT_NODE) {
        if (v.visibility === "visible" && !spaced) inner += textOut(child.nodeValue ?? "", ws);
      } else if (child instanceof Element) {
        // Spaces between inline elements don't survive parsing (whitespace-only
        // text is dropped), so a rendered one becomes margin on the element before it.
        const gap = inPre ? 0 : spaceAfter(kids, i);
        spaced = gap > 0;
        inner += emit(child, v, false, gap);
      }
    });
    if (lead) inner = inner.replace(/^ +/, "");
    if (trail) inner = inner.replace(/ +$/, "");
    inner = before + inner + after;
    if (tag === "pre") inPre--;

    // Invisible with nothing visible inside: keep the space it takes, drop the rest.
    if (v.visibility !== "visible" && !inner.includes("<")) {
      if (cs.position === "absolute" || cs.position === "fixed" || rect.width === 0 || rect.height === 0) {
        count--;
        return "";
      }
      const spacer: Entry[] = entries.filter(([p]) => /^(display|margin|flex|align-self|grid-(column|row)|box-sizing)$/.test(p));
      spacer.push(["width", px(rect.width)], ["height", px(rect.height)]);
      return `<div data-name="${escAttr(name || local)} (hidden)"${styleAttr(spacer)}></div>`;
    }
    return `${open}${inner}</${tag}>`;
  };

  // Web fonts from readable stylesheets; unreadable (cross-origin) ones are resolved in Node.
  const faces: { family: string; css: string }[] = [];
  const blocked: string[] = [];
  const absoluteUrls = (css: string, base: string) =>
    css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, _q, u: string) => {
      try {
        return `url("${new URL(u, base).href}")`;
      } catch {
        return m;
      }
    });
  const visitRules = (rules: CSSRuleList, base: string) => {
    for (const r of Array.from(rules)) {
      if (r instanceof CSSImportRule) {
        if (r.styleSheet) visitSheet(r.styleSheet);
      } else if (r instanceof CSSFontFaceRule) {
        faces.push({
          family: r.style
            .getPropertyValue("font-family")
            .trim()
            .replace(/^["']|["']$/g, "")
            .toLowerCase(),
          css: absoluteUrls(r.cssText, base),
        });
      } else if ("cssRules" in r) {
        visitRules((r as CSSGroupingRule).cssRules, base);
      }
    }
  };
  const visitSheet = (sheet: CSSStyleSheet) => {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      if (sheet.href) blocked.push(sheet.href);
      return;
    }
    visitRules(rules, sheet.href ?? document.baseURI);
  };

  let html = "";
  try {
    if (mode === "state") {
      const sel = key === "rest" ? "[data-capture-state]" : `[data-capture-state~="${key}"]`;
      for (const el of Array.from(document.querySelectorAll(sel))) {
        const f = fullOf(el);
        if (f) store.states[key!].set(el, f);
      }
    } else {
      html = emit(body, frameMap, true);
      if (mode === "final") for (const sheet of [...Array.from(document.styleSheets), ...document.adoptedStyleSheets]) visitSheet(sheet);
    }
  } finally {
    host.remove();
    if (mode === "final") delete (window as unknown as { __capture?: unknown }).__capture;
  }

  return {
    html,
    title: document.title,
    height: Math.min(fullHeight, maxHeight),
    background,
    faces: [...new Set(faces.filter((f) => families.has(f.family)).map((f) => f.css))],
    families: [...families],
    sheets: [...new Set(blocked)],
    shots,
    warnings: [...warnings],
  };
}
