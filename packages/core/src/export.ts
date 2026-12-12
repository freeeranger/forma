/**
 * Clean code out of a design: for developer handoff ("copy as HTML/CSS"),
 * for coding agents (export_code over MCP), and for standalone pages
 * (responsive preview, prototype player, "download HTML").
 */
import type * as Y from "yjs";
import { frameInfo, getNode, isFrame, reader, type FrameInfo } from "./doc";
import { safeCssText, serialize, type Reader } from "./html";
import { PAGE_BASE_CSS, splitFrameCss } from "./render";
import { serializeStyle } from "./styles";
import { parseTokens } from "./tokens";

/** Attributes that only mean something to the editor. */
export const EDITOR_ATTRS = new Set([
  "data-name", "data-locked", "data-component", "data-instance", "data-ref", "data-link", "data-link-transition",
  "data-component-set", "data-variant", "data-prop-visible", "data-prop-text",
]);

/** A reader that drops editor-only attributes (except `keep`). */
export function cleanReader(doc: Y.Doc, keep: Set<string> = new Set()): Reader {
  const read = reader(doc);
  return (id) => {
    const n = read(id);
    if (!n || n.type === "text") return n;
    return { ...n, attrs: n.attrs.filter(([k]) => keep.has(k) || !EDITOR_ATTRS.has(k)) };
  };
}

/** Declarations from tokens.css for the variables some CSS uses (and the ones those use). */
export function usedTokensCss(tokensCss: string, ...sources: string[]): string {
  const tokens = parseTokens(tokensCss);
  const byName = new Map(tokens.map((t) => [t.name, t]));
  const used = new Set<string>();
  const visit = (css: string) => {
    for (const m of css.matchAll(/var\(\s*(--[\w-]+)/g)) {
      if (used.has(m[1]) || !byName.has(m[1])) continue;
      used.add(m[1]);
      visit(byName.get(m[1])!.value);
    }
  };
  sources.forEach(visit);
  if (!used.size) return "";
  return `:root {\n${tokens.filter((t) => used.has(t.name)).map((t) => `  ${t.name}: ${t.value};`).join("\n")}\n}`;
}

export type PageOptions = {
  tokens: string;
  title?: string;
  /** Let the frame fill the window width instead of its design width (responsive preview). */
  fluid?: boolean;
  /** Keep data-link attributes (prototype player) and data-id (to map clicks back). */
  prototype?: boolean;
  /** Extra CSS/JS for the page (the player adds its navigation script). */
  head?: string;
};

/** A complete HTML document showing one frame, with its @media rules intact. */
export function exportFramePage(doc: Y.Doc, frameId: string, opts: PageOptions): string {
  const info = frameInfo(doc, frameId);
  const { global, scoped } = splitFrameCss(info.css);
  const keep = new Set(opts.prototype ? ["data-link", "data-link-transition"] : []);
  const body = serialize(cleanReader(doc, keep), frameId, { ids: !!opts.prototype });
  const fluid = opts.fluid
    ? `[data-frame] { width: 100% !important; min-height: ${info.height ? "100vh" : "0"}; ${info.height ? "height: auto !important;" : ""} }`
    : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(opts.title ?? info.name)}</title>
<style>
${safeCssText([global, opts.tokens, PAGE_BASE_CSS, scoped, fluid].join("\n"))}
</style>
${opts.head ?? ""}
</head>
<body>
${body}
</body>
</html>
`;
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export type CodeMode = "inline" | "classes";
export type ExportedCode = { html: string; css: string };

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32);

/**
 * Code for one layer (or frame).
 * - inline: HTML with inline styles, exactly as designed; css holds tokens and frame CSS.
 * - classes: styles move into class rules named after layers; identical styles share a class.
 */
export function exportCode(doc: Y.Doc, id: string, mode: CodeMode, tokensCss: string): ExportedCode {
  const n = getNode(doc, id);
  if (!n || n.get("type") !== "element") throw new Error(`Unknown layer id "${id}".`);
  const frame: FrameInfo | null = isFrame(n) ? frameInfo(doc, id) : null;
  const frameCss = frame ? frame.css.trim() : "";
  const base = cleanReader(doc);

  if (mode === "inline") {
    const html = serialize(base, id, { ids: false });
    const css = [usedTokensCss(tokensCss, html, frameCss), frameCss].filter(Boolean).join("\n\n");
    return { html, css };
  }

  const raw = reader(doc);
  const classFor = new Map<string, string>(); // style text → class
  const used = new Set<string>();
  const rules: string[] = [];
  const read: Reader = (nid) => {
    const v = base(nid);
    if (!v || v.type === "text" || !v.style.length) return v;
    const style = serializeStyle(v.style);
    let cls = classFor.get(style);
    if (!cls) {
      const name = raw(nid)?.attrs.find(([k]) => k === "data-name")?.[1];
      const stem = slug(name ?? "") || v.tag;
      cls = stem;
      for (let i = 2; used.has(cls); i++) cls = `${stem}-${i}`;
      used.add(cls);
      classFor.set(style, cls);
      rules.push(`.${cls} {\n${style.split("; ").map((d) => `  ${d};`).join("\n")}\n}`);
    }
    const existing = v.attrs.find(([k]) => k === "class")?.[1];
    const attrs = v.attrs.filter(([k]) => k !== "class");
    attrs.unshift(["class", existing ? `${cls} ${existing}` : cls]);
    return { ...v, attrs, style: [] };
  };
  const html = serialize(read, id, { ids: false });
  const css = [usedTokensCss(tokensCss, rules.join("\n"), frameCss), rules.join("\n\n"), frameCss].filter(Boolean).join("\n\n");
  return { html, css };
}
