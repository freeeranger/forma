/**
 * What a frame looks like when rendered. The editor and the screenshot
 * renderer both use these, so the AI sees exactly what the human sees.
 *
 * Each frame renders inside its own shadow root: frame CSS can't leak out
 * and editor CSS can't leak in. Design tokens (CSS variables) live in the
 * page and inherit into every frame.
 *
 * On the canvas many frames share one browser window, so media queries
 * would all see the editor's width. A frame with a fixed width is therefore
 * a CSS container, and its width-only @media rules run as @container rules:
 * a 390px frame gets its mobile styles. Exports keep the original @media.
 */
import type * as Y from "yjs";
import { frameInfo, getNode, isFree, reader } from "./doc";
import { tokensCss } from "./tokens";
import { safeCssText, serialize } from "./html";
import { canvasOverrideCss } from "./overrides";
import { extractAtRules, rewriteMedia } from "./css";

/** Defaults shared by the canvas, the renderer and exported pages. */
export const RESET_CSS = `
*, *::before, *::after { box-sizing: border-box; }
h1, h2, h3, h4, h5, h6, p, figure, blockquote, dl, dd, pre { margin: 0; }
h1, h2, h3, h4, h5, h6 { font-size: inherit; font-weight: inherit; }
img, svg, video, canvas { display: block; max-width: 100%; }
button, input, select, textarea { font: inherit; color: inherit; }
button { background: none; border: 0; padding: 0; cursor: pointer; }
a { color: inherit; text-decoration: inherit; }
[hidden] { display: none !important; }
[data-p] { display: block; }
[data-p] + [data-p] { margin-top: var(--paragraph-spacing, 0px); }
[data-shape="boolean"] > :not([data-result]) { visibility: hidden !important; }
[data-mask] > :first-child { visibility: hidden !important; }
`;

/** The paragraph rules in RESET_CSS, for exported code that uses paragraphs. */
export const PARAGRAPH_CSS = `[data-p] { display: block; }\n[data-p] + [data-p] { margin-top: var(--paragraph-spacing, 0px); }`;

const TEXT_DEFAULTS = `font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  font-size: 16px; line-height: 1.5; color: #0f172a;
  -webkit-font-smoothing: antialiased;`;

export const FRAME_BASE_CSS = `
:host { all: initial; display: block; }
[data-frame] {
  ${TEXT_DEFAULTS}
}
${RESET_CSS}`;

/** Base CSS for a standalone HTML page made from a frame. */
export const PAGE_BASE_CSS = `
html, body { margin: 0; }
body {
  ${TEXT_DEFAULTS}
}
${RESET_CSS}`;

export const FRAME_CONTAINER = "design-frame";

/** Hosts whose stylesheets only declare web fonts: safe to load at page level. */
const FONT_HOSTS =
  /^https:\/\/(fonts\.googleapis\.com|fonts\.bunny\.net|use\.typekit\.net|fonts\.cdnfonts\.com|api\.fontshare\.com|rsms\.me)\//i;

/**
 * Split frame CSS into rules that must live at page level (web fonts don't
 * load from inside shadow roots) and the rest, which stays scoped. Only
 * @font-face rules and font-host stylesheets go to the page: anything else
 * there could style the editor itself.
 */
export function splitFrameCss(css: string): { global: string; scoped: string } {
  const { picked, rest } = extractAtRules(css, (name, prelude) => {
    if (name === "font-face") return true;
    if (name !== "import") return false;
    const href = /^url\(\s*["']?([^"')\s]+)|^["']([^"']+)/.exec(prelude);
    return FONT_HOSTS.test(href?.[1] ?? href?.[2] ?? "");
  });
  return { global: picked.join("\n"), scoped: rest.trim() };
}

/**
 * tokens.css for use inside a frame's shadow root: `:root` becomes `:host`,
 * so variables (and anything else in the file) apply to the frame only.
 */
export function scopedTokens(tokens: string): string {
  return splitFrameCss(tokens).scoped.replace(/:root\b/g, ":host");
}

const WIDTH_FEATURE = /^\(\s*(min-width|max-width|width)\s*:[^()]*\)$|^\(\s*[^()]*\bwidth\b\s*[<>=]{1,2}[^()]*\)$/i;

/**
 * `@media (max-width: 600px) {` → `@container design-frame (max-width: 600px) {`
 * for media queries that only test the viewport width. Others are left alone.
 */
export function mediaToContainer(css: string, name = FRAME_CONTAINER): string {
  return rewriteMedia(css, (query) => {
    const alternatives = query.split(",").map((q) =>
      q
        .trim()
        .replace(/^(only\s+)?(screen|all)\s+and\s+/i, "")
        .trim(),
    );
    const converted: string[] = [];
    for (const alt of alternatives) {
      const parts = alt.split(/\s+and\s+/i).map((p) => p.trim());
      if (!parts.length || !parts.every((p) => WIDTH_FEATURE.test(p))) return null;
      converted.push(parts.join(" and "));
    }
    const cond = converted.length === 1 ? converted[0] : converted.map((c) => (c.includes(" and ") ? `(${c})` : c)).join(" or ");
    return `@container ${name} ${cond}`;
  });
}

export type FrameViewOptions = {
  /**
   * Draw the frame at another width (a breakpoint preview): the frame and its container take
   * this width, and the height grows with the content from the frame's own height.
   */
  width?: number;
};

/** Text of the <style> element inside a frame's shadow root (base CSS, tokens, frame CSS, layer overrides). */
export function frameStyleText(doc: Y.Doc, frameId: string, opts: FrameViewOptions = {}): string {
  const info = frameInfo(doc, frameId);
  const scoped = splitFrameCss(info.css).scoped;
  const tokens = scopedTokens(tokensCss(doc));
  const overrides = canvasOverrideCss(reader(doc), frameId);
  // A free layer is no breakpoint container (it's a text or a shape, not a screen), and it's as wide as it
  // is: nothing around it to fill or wrap in.
  if (isFree(getNode(doc, frameId))) return `${FRAME_BASE_CSS}\n:host { width: max-content; }\n${tokens}\n${scoped}\n${overrides}`;
  const width = opts.width ?? info.width;
  if (width === undefined) return `${FRAME_BASE_CSS}\n${tokens}\n${scoped}\n${overrides}`;
  // The host is the frame's container, so it needs the frame's width (containment ignores content size).
  const host = `\n:host { container: ${FRAME_CONTAINER} / inline-size; width: ${width}px; }\n`;
  const resized =
    opts.width === undefined
      ? ""
      : `\n[data-frame] { width: ${width}px !important; ${info.height ? `height: auto !important; min-height: ${info.height}px;` : ""} }\n`;
  return `${FRAME_BASE_CSS}${host}\n${mediaToContainer(tokens)}\n${mediaToContainer(scoped)}\n${mediaToContainer(overrides)}${resized}`;
}

/** HTML to put inside a frame's shadow root. */
export function frameShadowHTML(doc: Y.Doc, frameId: string, opts: FrameViewOptions = {}): string {
  return `<style>${safeCssText(frameStyleText(doc, frameId, opts))}</style>${serialize(reader(doc), frameId, { pretty: false })}`;
}

/** Page-level CSS needed by a set of frames and the tokens (web fonts only). */
export function globalFrameCss(doc: Y.Doc, frameIds: string[]): string {
  const seen = new Set<string>();
  for (const css of [tokensCss(doc), ...frameIds.map((id) => frameInfo(doc, id).css)]) {
    const { global } = splitFrameCss(css);
    for (const rule of global.split("\n")) if (rule.trim()) seen.add(rule.trim());
  }
  // @import must come first in a stylesheet.
  return [...seen].sort((a, b) => Number(b.startsWith("@import")) - Number(a.startsWith("@import"))).join("\n");
}
