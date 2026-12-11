/**
 * Design tokens: the CSS variables in tokens.css, available in every frame.
 *
 * The file lives in the doc as Y.Text so edits from the variables panel,
 * agents (set_tokens) and disk merge like any other change.
 * Single-variable edits touch only that declaration's text, so the rest of
 * the file (comments, dark-mode blocks, ordering) stays exactly as written.
 */
import type * as Y from "yjs";
import { nodesOf, styleOf } from "./doc";

export const tokensOf = (doc: Y.Doc) => doc.getText("tokens");
export const tokensCss = (doc: Y.Doc) => tokensOf(doc).toString();

export const DEFAULT_TOKENS = `/* Design tokens: CSS variables available in every frame. Edit freely. */
:root {
  --color-bg: #ffffff;
  --color-surface: #f8fafc;
  --color-text: #0f172a;
  --color-muted: #64748b;
  --color-border: #e2e8f0;
  --color-primary: #4f46e5;
  --color-on-primary: #ffffff;
  --space-1: 4px;
  --space-2: 8px;
  --space-3: 12px;
  --space-4: 16px;
  --space-6: 24px;
  --space-8: 32px;
  --radius-sm: 6px;
  --radius-md: 12px;
  --radius-lg: 20px;
  --font-size-sm: 14px;
  --font-size-md: 16px;
  --font-size-lg: 20px;
  --font-size-xl: 28px;
  --font-size-2xl: 40px;
}
`;

/** Replace the whole file, touching only the part that changed. */
export function setTokensCss(doc: Y.Doc, css: string, origin: unknown) {
  const text = tokensOf(doc);
  const prev = text.toString();
  if (prev === css) return;
  let start = 0;
  while (start < prev.length && start < css.length && prev[start] === css[start]) start++;
  let end = 0;
  while (
    end < prev.length - start && end < css.length - start &&
    prev[prev.length - 1 - end] === css[css.length - 1 - end]
  ) end++;
  doc.transact(() => {
    text.delete(start, prev.length - start - end);
    text.insert(start, css.slice(start, css.length - end));
  }, origin);
}

export type TokenKind = "color" | "spacing" | "radius" | "typography" | "shadow" | "other";

export type Token = {
  name: string;
  value: string;
  kind: TokenKind;
  /** Offsets of the value in the file (for in-place edits). */
  valueStart: number;
  valueEnd: number;
  /** Offsets of the whole declaration, including the trailing semicolon and newline. */
  declStart: number;
  declEnd: number;
};

const COLOR_VALUE =
  /^(#[0-9a-f]{3,8}|(rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color|color-mix)\(.*\)|transparent|currentcolor|white|black)$/i;

export function tokenKind(name: string, value: string): TokenKind {
  const n = name.toLowerCase();
  const v = value.trim();
  if (/shadow|elevation/.test(n)) return "shadow";
  if (/radius|rounded|corner/.test(n)) return "radius";
  if (/font|text|leading|line-height|tracking|letter|weight|type/.test(n) && !COLOR_VALUE.test(v)) return "typography";
  if (COLOR_VALUE.test(v) || (/colou?r|bg|fg|surface|border|primary|accent|brand/.test(n) && !/^\d/.test(v))) return "color";
  if (/space|spacing|gap|gutter|pad|margin|inset|size|width|height/.test(n)) return "spacing";
  return "other";
}

/** Strip comments but keep offsets (comments become spaces). */
function blankComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?(\*\/|$)/g, (m) => " ".repeat(m.length));
}

/**
 * Variables declared in top-level `:root { }` blocks, in file order. The
 * first declaration of a name wins (later blocks are usually overrides
 * like dark mode, kept but not listed twice).
 */
export function parseTokens(css: string): Token[] {
  const src = blankComments(css);
  const out: Token[] = [];
  const seen = new Set<string>();
  let depth = 0;
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "{") {
      // Is this a top-level :root block?
      const before = src.slice(0, i);
      const selStart = Math.max(before.lastIndexOf("}"), before.lastIndexOf(";"), before.lastIndexOf("{")) + 1;
      const selector = before.slice(selStart).trim();
      if (depth === 0 && /^:root$/i.test(selector)) {
        const close = matchBrace(src, i);
        for (const t of declarations(src, css, i + 1, close)) {
          if (seen.has(t.name)) continue;
          seen.add(t.name);
          out.push(t);
        }
        i = close + 1;
        continue;
      }
      depth++;
    } else if (ch === "}") depth = Math.max(0, depth - 1);
    i++;
  }
  return out;
}

/** Offset of the "{" of the first :root block that isn't nested in @media etc., or -1. */
function topLevelRoot(src: string): number {
  return topLevelBlock(src, (sel) => /^:root$/i.test(sel));
}

/** Offset of the "{" of the first top-level block whose selector passes `match`, or -1. */
function topLevelBlock(src: string, match: (selector: string) => boolean): number {
  let depth = 0;
  for (let i = 0; i < src.length; i++) {
    if (src[i] === "{") {
      const before = src.slice(0, i);
      const selStart = Math.max(before.lastIndexOf("}"), before.lastIndexOf(";"), before.lastIndexOf("{")) + 1;
      if (depth === 0 && match(before.slice(selStart).trim())) return i;
      depth++;
    } else if (src[i] === "}") depth = Math.max(0, depth - 1);
  }
  return -1;
}

// ---------- modes ----------
// A mode (dark, a brand, high contrast…) is a top-level [data-theme="name"] block overriding some
// variables. Any layer with data-theme="name" (usually a frame) and everything inside it uses them.

const modeOf = (selector: string): string | null => /^\[data-theme=(["']?)([\w-]+)\1\]$/.exec(selector)?.[2] ?? null;
const validMode = (mode: string) => /^[a-zA-Z][\w-]*$/.test(mode);

export type TokenWithModes = { name: string; kind: TokenKind; value: string; modes: Record<string, string> };

/** Every variable with its default value and its value in each mode. */
export function parseTokenModes(css: string): { modes: string[]; tokens: TokenWithModes[] } {
  const src = blankComments(css);
  const byName = new Map<string, TokenWithModes>();
  const modes: string[] = [];
  for (const t of parseTokens(css)) byName.set(t.name, { name: t.name, kind: t.kind, value: t.value, modes: {} });
  let depth = 0;
  for (let i = 0; i < src.length; i++) {
    if (src[i] === "{") {
      const before = src.slice(0, i);
      const selStart = Math.max(before.lastIndexOf("}"), before.lastIndexOf(";"), before.lastIndexOf("{")) + 1;
      const mode = depth === 0 ? modeOf(before.slice(selStart).trim()) : null;
      if (mode) {
        if (!modes.includes(mode)) modes.push(mode);
        const close = matchBrace(src, i);
        for (const t of declarations(src, css, i + 1, close)) {
          const entry = byName.get(t.name) ?? { name: t.name, kind: t.kind, value: "", modes: {} };
          entry.modes[mode] = t.value;
          byName.set(t.name, entry);
        }
        i = close;
        continue;
      }
      depth++;
    } else if (src[i] === "}") depth = Math.max(0, depth - 1);
  }
  return { modes, tokens: [...byName.values()] };
}

/** The declaration of `name` inside a mode's block, with the block's braces. */
function modeDeclaration(css: string, mode: string, name: string) {
  const src = blankComments(css);
  const open = topLevelBlock(src, (sel) => modeOf(sel) === mode);
  if (open < 0) return { open, close: -1, token: undefined };
  const close = matchBrace(src, open);
  return { open, close, token: declarations(src, css, open + 1, close).find((t) => t.name === name) };
}

function matchBrace(src: string, open: number): number {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return i;
  }
  return src.length;
}

function declarations(src: string, css: string, from: number, to: number): Token[] {
  const out: Token[] = [];
  const re = /(--[\w-]+)\s*:/g;
  re.lastIndex = from;
  for (let m = re.exec(src); m && m.index < to; m = re.exec(src)) {
    const valueStartRaw = m.index + m[0].length;
    let end = valueStartRaw;
    let parens = 0;
    let quote = "";
    while (end < to) {
      const c = src[end];
      if (quote) {
        if (c === quote && src[end - 1] !== "\\") quote = "";
        end++;
        continue;
      }
      if (c === '"' || c === "'") quote = c;
      else if (c === "(") parens++;
      else if (c === ")") parens--;
      else if ((c === ";" && parens <= 0) || (c === "}" && parens <= 0)) break;
      end++;
    }
    const raw = css.slice(valueStartRaw, end);
    const lead = raw.length - raw.trimStart().length;
    const value = raw.trim();
    const valueStart = valueStartRaw + lead;
    // Declaration span: from the line start (indent) to after ";" and newline.
    let declStart = m.index;
    while (declStart > from && (src[declStart - 1] === " " || src[declStart - 1] === "\t")) declStart--;
    let declEnd = end < to && src[end] === ";" ? end + 1 : end;
    if (src[declEnd] === "\n") declEnd++;
    out.push({ name: m[1], value, kind: tokenKind(m[1], value), valueStart, valueEnd: valueStart + value.length, declStart, declEnd });
    re.lastIndex = end;
  }
  return out;
}

const validName = (name: string) => /^--[a-zA-Z_][\w-]*$/.test(name);

/**
 * Set one variable's value, adding it to the first :root block when it's new.
 * With `mode`, set its value in that mode's [data-theme] block (created if needed).
 */
export function setToken(doc: Y.Doc, name: string, value: string, origin: unknown, mode?: string) {
  if (!validName(name)) throw new Error(`"${name}" isn't a valid variable name. Use --like-this.`);
  const v = value.trim().replace(/;+$/, "");
  // Braces and semicolons would end the declaration, except inside quoted strings (font names).
  if (!v || /[{};]/.test(v.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, ""))) throw new Error(`"${value}" isn't a valid value.`);
  const text = tokensOf(doc);
  const css = text.toString();
  if (mode && mode !== "default") {
    if (!validMode(mode)) throw new Error(`"${mode}" isn't a valid mode name. Use letters, digits and dashes, e.g. dark.`);
    const { open, close, token } = modeDeclaration(css, mode, name);
    doc.transact(() => {
      if (token) {
        if (token.value === v) return;
        text.delete(token.valueStart, token.valueEnd - token.valueStart);
        text.insert(token.valueStart, v);
      } else if (open < 0) {
        const prefix = css && !css.endsWith("\n") ? "\n" : "";
        text.insert(css.length, `${prefix}\n[data-theme="${mode}"] {\n  ${name}: ${v};\n}\n`);
      } else {
        const src = blankComments(css);
        let at = close;
        while (at > 0 && (src[at - 1] === " " || src[at - 1] === "\t")) at--;
        text.insert(at, `${at > 0 && src[at - 1] !== "\n" ? "\n" : ""}  ${name}: ${v};\n`);
      }
    }, origin);
    return;
  }
  const existing = parseTokens(css).find((t) => t.name === name);
  doc.transact(() => {
    if (existing) {
      if (existing.value === v) return;
      text.delete(existing.valueStart, existing.valueEnd - existing.valueStart);
      text.insert(existing.valueStart, v);
      return;
    }
    const src = blankComments(css);
    const open = topLevelRoot(src);
    if (open < 0) {
      const prefix = css && !css.endsWith("\n") ? "\n" : "";
      text.insert(css.length, `${prefix}:root {\n  ${name}: ${v};\n}\n`);
      return;
    }
    const close = matchBrace(src, open);
    // Insert after the last declaration line, keeping the closing brace on its own line.
    let at = close;
    while (at > 0 && (src[at - 1] === " " || src[at - 1] === "\t")) at--;
    const needsNewline = at > 0 && src[at - 1] !== "\n";
    text.insert(at, `${needsNewline ? "\n" : ""}  ${name}: ${v};\n`);
  }, origin);
}

export function deleteToken(doc: Y.Doc, name: string, origin: unknown, mode?: string) {
  const text = tokensOf(doc);
  if (mode && mode !== "default") {
    const { token } = modeDeclaration(text.toString(), mode, name);
    if (!token) throw new Error(`No ${name} in mode "${mode}".`);
    doc.transact(() => text.delete(token.declStart, token.declEnd - token.declStart), origin);
    return;
  }
  const t = parseTokens(text.toString()).find((x) => x.name === name);
  if (!t) throw new Error(`No variable named ${name}.`);
  doc.transact(() => text.delete(t.declStart, t.declEnd - t.declStart), origin);
}

const varRef = (name: string) => new RegExp(`var\\(\\s*${name.replace(/[-]/g, "\\-")}(?=[\\s,)])`, "g");

/** Rename a variable everywhere: its declarations, other tokens, inline styles and frame CSS. */
export function renameToken(doc: Y.Doc, from: string, to: string, origin: unknown) {
  if (!validName(to)) throw new Error(`"${to}" isn't a valid variable name. Use --like-this.`);
  if (from === to) return;
  const css = tokensCss(doc);
  const tokens = parseTokens(css);
  if (!tokens.some((t) => t.name === from)) throw new Error(`No variable named ${from}.`);
  if (tokens.some((t) => t.name === to)) throw new Error(`${to} already exists.`);
  const decl = new RegExp(`${from.replace(/[-]/g, "\\-")}(?=\\s*:)`, "g");
  doc.transact(() => {
    setTokensCss(doc, css.replace(decl, to).replace(varRef(from), `var(${to}`), origin);
    for (const n of nodesOf(doc).values()) {
      const style = styleOf(n);
      if (style) {
        for (const [p, v] of style.entries()) if (v.includes(from)) style.set(p, v.replace(varRef(from), `var(${to}`));
      }
      const frameCss = n.get("css");
      if (typeof frameCss === "string" && frameCss.includes(from)) n.set("css", frameCss.replace(varRef(from), `var(${to}`));
    }
  }, origin);
}

/** How many layers use a variable (in inline styles). */
export function tokenUsage(doc: Y.Doc): Map<string, number> {
  const counts = new Map<string, number>();
  for (const n of nodesOf(doc).values()) {
    const style = styleOf(n);
    if (!style) continue;
    const seen = new Set<string>();
    for (const v of style.values()) for (const m of v.matchAll(/var\(\s*(--[\w-]+)/g)) seen.add(m[1]);
    for (const name of seen) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
}
