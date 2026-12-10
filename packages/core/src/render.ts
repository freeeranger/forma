/**
 * What a frame looks like when rendered. The editor and the screenshot
 * renderer both use these, so the AI sees exactly what the human sees.
 *
 * Each frame renders inside its own shadow root: frame CSS can't leak out
 * and editor CSS can't leak in. Design tokens (CSS variables) live in the
 * page and inherit into every frame.
 */
import type * as Y from "yjs";
import { frameInfo, reader } from "./doc";
import { serialize } from "./html";

export const FRAME_BASE_CSS = `
:host { all: initial; display: block; }
*, *::before, *::after { box-sizing: border-box; }
[data-frame] {
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  font-size: 16px; line-height: 1.5; color: #0f172a;
  -webkit-font-smoothing: antialiased;
}
h1, h2, h3, h4, h5, h6, p, figure, blockquote, dl, dd, pre { margin: 0; }
h1, h2, h3, h4, h5, h6 { font-size: inherit; font-weight: inherit; }
img, svg, video, canvas { display: block; max-width: 100%; }
button, input, select, textarea { font: inherit; color: inherit; }
button { background: none; border: 0; padding: 0; cursor: pointer; }
a { color: inherit; text-decoration: inherit; }
[hidden] { display: none !important; }
`;

/**
 * Split frame CSS into rules that must live at page level (web fonts don't
 * load from inside shadow roots) and the rest, which stays scoped.
 */
export function splitFrameCss(css: string): { global: string; scoped: string } {
  const global: string[] = [];
  const scoped = css
    .replace(/@import\s+(?:url\([^)]*\)|"[^"]*"|'[^']*')[^;]*;/g, (m) => (global.push(m), ""))
    .replace(/@font-face\s*\{[^}]*\}/g, (m) => (global.push(m), ""));
  return { global: global.join("\n"), scoped: scoped.trim() };
}

/** Text of the <style> element inside a frame's shadow root. */
export function frameStyleText(doc: Y.Doc, frameId: string): string {
  return FRAME_BASE_CSS + splitFrameCss(frameInfo(doc, frameId).css).scoped;
}

/** HTML to put inside a frame's shadow root. */
export function frameShadowHTML(doc: Y.Doc, frameId: string): string {
  return `<style>${frameStyleText(doc, frameId)}</style>${serialize(reader(doc), frameId, { pretty: false })}`;
}

/** Page-level CSS needed by a set of frames (font imports etc.). */
export function globalFrameCss(doc: Y.Doc, frameIds: string[]): string {
  const seen = new Set<string>();
  for (const id of frameIds) {
    const { global } = splitFrameCss(frameInfo(doc, id).css);
    for (const rule of global.split("\n")) if (rule.trim()) seen.add(rule.trim());
  }
  // @import must come first in a stylesheet.
  return [...seen].sort((a, b) => Number(b.startsWith("@import")) - Number(a.startsWith("@import"))).join("\n");
}
