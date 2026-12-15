/**
 * Clean code out of a design: for developer handoff ("copy as HTML/CSS"),
 * for coding agents (export_code over MCP), and for standalone pages
 * (responsive preview, prototype player, "download HTML").
 */
import type * as Y from "yjs";
import { frameInfo, getNode, isFrame, reader, type FrameInfo } from "./doc";
import { safeCssText, serialize, type Reader } from "./html";
import { PAGE_BASE_CSS, PARAGRAPH_CSS, splitFrameCss } from "./render";
import { serializeStyle } from "./styles";
import { exportOverrides } from "./overrides";
import { parseTokenModes, parseTokens, type Token } from "./tokens";

/** Attributes that only mean something to the editor. */
export const EDITOR_ATTRS = new Set([
  "data-name",
  "data-locked",
  "data-component",
  "data-instance",
  "data-ref",
  "data-link",
  "data-link-transition",
  "data-component-set",
  "data-variant",
  "data-prop-visible",
  "data-prop-text",
  "data-shape",
  "data-heads",
  "data-sides",
  "data-points",
  "data-ratio",
  "data-guides",
  // Shape tools (geometry/generated.ts): live booleans, modifiers, masks, text outlines.
  "data-op",
  "data-result",
  "data-source",
  "data-radius",
  "data-radii",
  "data-offset",
  "data-offset-join",
  "data-simplify",
  "data-mask",
  "data-outline",
  "data-outline-box",
]);

/** A reader that drops editor-only attributes (except `keep`). */
export function cleanReader(doc: Y.Doc, keep: Set<string> = new Set()): Reader {
  const read = reader(doc);
  const attr = (n: { attrs: [string, string][] }, k: string) => n.attrs.find(([a]) => a === k)?.[1];
  return (id) => {
    const n = read(id);
    if (!n || n.type === "text") return n;
    let children = n.children;
    // A boolean group exports as its result; the shapes it's made of are the editor's.
    if (attr(n, "data-shape") === "boolean")
      children = children.filter((c) => {
        const k = read(c);
        return !!k && k.type === "element" && attr(k, "data-result") !== undefined;
      });
    // A mask group's mask is in its clip-path (and mask-image) already.
    else if (attr(n, "data-mask") !== undefined) {
      const mask = children.find((c) => read(c)?.type === "element");
      children = children.filter((c) => c !== mask);
    }
    return { ...n, children, attrs: n.attrs.filter(([k]) => keep.has(k) || !EDITOR_ATTRS.has(k)) };
  };
}

/** Layer names (data-name), which clean readers drop, for naming classes. */
const nameReader = (doc: Y.Doc) => {
  const raw = reader(doc);
  return (id: string) => raw(id)?.attrs.find(([k]) => k === "data-name")?.[1];
};

/** The tokens some CSS uses (and the ones those use, in any mode), in tokens.css order. */
export function usedTokens(tokensCss: string, ...sources: string[]): Token[] {
  const tokens = parseTokens(tokensCss);
  const byName = new Map(tokens.map((t) => [t.name, t]));
  const modes = new Map(parseTokenModes(tokensCss).tokens.map((t) => [t.name, Object.values(t.modes)]));
  const used = new Set<string>();
  const visit = (css: string) => {
    for (const m of css.matchAll(/var\(\s*(--[\w-]+)/g)) {
      if (used.has(m[1]) || !byName.has(m[1])) continue;
      used.add(m[1]);
      visit(byName.get(m[1])!.value);
      for (const v of modes.get(m[1]) ?? []) visit(v);
    }
  };
  sources.forEach(visit);
  return tokens.filter((t) => used.has(t.name));
}

/**
 * What tokens.css adds around the variables, for exported code: the web fonts it imports, and
 * the `[data-theme="…"]` values of `names` for the modes the exported HTML uses.
 */
export function tokenExtras(tokensCss: string, names: Set<string>, html: string): { fonts: string; modes: string } {
  const fonts = splitFrameCss(tokensCss).global;
  const used = new Set([...html.matchAll(/data-theme="([\w-]+)"/g)].map((m) => m[1]));
  const { tokens } = parseTokenModes(tokensCss);
  const modes = [...used]
    .map((mode) => {
      const decls = tokens.filter((t) => names.has(t.name) && t.modes[mode] !== undefined).map((t) => `  ${t.name}: ${t.modes[mode]};`);
      return decls.length ? `[data-theme="${mode}"] {\n${decls.join("\n")}\n}` : "";
    })
    .filter(Boolean)
    .join("\n\n");
  return { fonts, modes };
}

/** Declarations from tokens.css for the variables some CSS uses (and the ones those use). */
export function usedTokensCss(tokensCss: string, ...sources: string[]): string {
  const used = usedTokens(tokensCss, ...sources);
  if (!used.length) return "";
  return `:root {\n${used.map((t) => `  ${t.name}: ${t.value};`).join("\n")}\n}`;
}

/** usedTokensCss with the web fonts tokens.css imports and the modes `html` uses. */
function tokensFor(tokensCss: string, html: string, ...sources: string[]): { fonts: string; vars: string } {
  const used = usedTokens(tokensCss, html, ...sources);
  const extras = tokenExtras(tokensCss, new Set(used.map((t) => t.name)), html);
  const root = used.length ? `:root {\n${used.map((t) => `  ${t.name}: ${t.value};`).join("\n")}\n}` : "";
  return { fonts: extras.fonts, vars: [root, extras.modes].filter(Boolean).join("\n\n") };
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
  // Breakpoints and states become a class per layer with real @media and :hover rules.
  const overrides = exportOverrides(cleanReader(doc, keep), frameId, { nameOf: nameReader(doc) });
  const body = serialize(overrides.read, frameId, { ids: !!opts.prototype });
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
${safeCssText([global, opts.tokens, PAGE_BASE_CSS, scoped, overrides.css, fluid].join("\n"))}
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

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32);

/**
 * Code for one layer (or frame).
 * - inline: HTML with inline styles, exactly as designed; css holds tokens and frame CSS.
 * - classes: styles move into class rules named after layers; identical styles share a class.
 */
export function exportCode(doc: Y.Doc, id: string, mode: CodeMode, tokensCss: string): ExportedCode {
  const n = getNode(doc, id);
  if (n?.get("type") !== "element") throw new Error(`Unknown layer id "${id}".`);
  const frame: FrameInfo | null = isFrame(n) ? frameInfo(doc, id) : null;
  const frameCss = frame ? frame.css.trim() : "";
  if (mode === "inline") {
    // Inline styles stay as designed; breakpoints and states need a class and !important to beat them.
    const o = exportOverrides(cleanReader(doc), id, { keepInline: true, nameOf: nameReader(doc) });
    const html = serialize(o.read, id, { ids: false });
    const { global, scoped } = splitFrameCss(frameCss);
    const tokens = tokensFor(tokensCss, html, frameCss, o.css);
    const css = [tokens.fonts, global, tokens.vars, scoped, o.css, html.includes("data-p") ? PARAGRAPH_CSS : ""]
      .filter(Boolean)
      .join("\n\n");
    return { html, css };
  }

  const used = new Set<string>();
  // Layers with breakpoints or states get their own class (with their base styles in it).
  const o = exportOverrides(cleanReader(doc), id, { used, nameOf: nameReader(doc) });
  const base = o.read;

  const raw = reader(doc);
  const classFor = new Map<string, string>(); // style text → class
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
      rules.push(
        `.${cls} {\n${style
          .split("; ")
          .map((d) => `  ${d};`)
          .join("\n")}\n}`,
      );
    }
    const existing = v.attrs.find(([k]) => k === "class")?.[1];
    const attrs = v.attrs.filter(([k]) => k !== "class");
    attrs.unshift(["class", existing ? `${cls} ${existing}` : cls]);
    return { ...v, attrs, style: [] };
  };
  const html = serialize(read, id, { ids: false });
  const { global, scoped } = splitFrameCss(frameCss);
  const tokens = tokensFor(tokensCss, html, rules.join("\n"), frameCss, o.css);
  const css = [tokens.fonts, global, tokens.vars, rules.join("\n\n"), scoped, o.css, html.includes("data-p") ? PARAGRAPH_CSS : ""]
    .filter(Boolean)
    .join("\n\n");
  return { html, css };
}
