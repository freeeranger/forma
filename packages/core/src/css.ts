/**
 * Reading CSS with a real parser (css-tree) instead of regular expressions: declarations,
 * top-level lists in a value, functions and their arguments, and @media rules. Results keep the
 * author's own text (sliced from the source by position), so nothing is reformatted.
 *
 * Only css-tree's parser and walker are loaded (the editor bundles this; the full package also
 * carries its syntax data).
 */
/// <reference path="./css-tree.d.ts" />
import type { CssNode, List } from "css-tree";
import parse from "css-tree/parser";
import walk from "css-tree/walker";

const sliceOf = (src: string, n: CssNode) => (n.loc ? src.slice(n.loc.start.offset, n.loc.end.offset) : "");

function parseValue(value: string): (CssNode & { children: List<CssNode> }) | null {
  try {
    const ast = parse(value, { context: "value", positions: true, onParseError: () => {} });
    return ast.type === "Value" ? (ast as CssNode & { children: List<CssNode> }) : null;
  } catch {
    return null;
  }
}

/**
 * Split a value at top-level commas, or at top-level whitespace (between components), keeping
 * each part's original text: `a, rgb(0 0 0 / .5), url("x,y")` → three parts.
 */
export function splitTop(value: string, sep: "," | " "): string[] {
  const ast = parseValue(value);
  if (!ast) return value.trim() ? [value.trim()] : [];
  const out: string[] = [];
  const nodes = ast.children.toArray();
  if (sep === ",") {
    let start: number | null = null;
    let end = 0;
    const flush = () => {
      if (start !== null) out.push(value.slice(start, end).trim());
      start = null;
    };
    for (const n of nodes) {
      if (n.type === "Operator" && (n as { value: string }).value === ",") {
        flush();
        continue;
      }
      if (!n.loc) continue;
      if (start === null) start = n.loc.start.offset;
      end = n.loc.end.offset;
    }
    flush();
  } else {
    for (const n of nodes) {
      const text = sliceOf(value, n).trim();
      if (text) out.push(text);
    }
  }
  return out.filter(Boolean);
}

/** A value that is one function call: its name (lower case) and top-level arguments as written. */
export function parseFunction(value: string): { name: string; args: string[] } | null {
  const ast = parseValue(value.trim());
  const nodes = ast?.children.toArray() ?? [];
  if (nodes.length !== 1) return null;
  const fn = nodes[0];
  if (fn.type === "Url") return { name: "url", args: [(fn as { value: string }).value] };
  if (fn.type !== "Function" || !fn.loc) return null;
  const text = sliceOf(value.trim(), fn);
  const inner = text.slice(text.indexOf("(") + 1, text.lastIndexOf(")"));
  return { name: (fn as { name: string }).name.toLowerCase(), args: splitTop(inner, ",") };
}

/** The leading url(…) of a value (its address, unquoted) and what follows it. */
export function leadingUrl(value: string): { url: string; rest: string } | null {
  const v = value.trim();
  const ast = parseValue(v);
  const first = ast?.children.first;
  if (first?.type !== "Url" || !first.loc) return null;
  return { url: (first as { value: string }).value, rest: v.slice(first.loc.end.offset).trim() };
}

/** `style=""` text → [property, value] pairs in order (later ones win), values as written. */
export function parseDeclarations(text: string): [string, string][] {
  let ast: CssNode;
  try {
    ast = parse(text, { context: "declarationList", positions: true, parseValue: false, onParseError: () => {} });
  } catch {
    return [];
  }
  const out = new Map<string, string>();
  walk(ast, {
    visit: "Declaration",
    enter(node) {
      const d = node as CssNode & { property: string; value: CssNode; important: boolean | string };
      const raw = d.value?.type === "Raw" ? (d.value as { value: string }).value : sliceOf(text, d.value);
      const value = raw.trim() + (d.important ? " !important" : "");
      if (!d.property || !value) return;
      const prop = d.property.startsWith("--") ? d.property : d.property.toLowerCase();
      out.delete(prop); // later declarations win, and keep their place
      out.set(prop, value);
    },
  });
  return [...out];
}

/**
 * Rewrite the condition of every @media rule in a stylesheet (`fn` returns the new rule head, or
 * null to leave it). The rest of the text is kept exactly as written.
 */
export function rewriteMedia(css: string, fn: (query: string) => string | null): string {
  let ast: CssNode;
  try {
    ast = parse(css, { positions: true, parseRulePrelude: false, parseValue: false, onParseError: () => {} });
  } catch {
    return css;
  }
  const edits: { start: number; end: number; text: string }[] = [];
  walk(ast, {
    visit: "Atrule",
    enter(node) {
      const a = node as CssNode & { name: string; prelude: CssNode | null };
      if (a.name.toLowerCase() !== "media" || !a.prelude?.loc || !node.loc) return;
      const raw = sliceOf(css, a.prelude);
      const head = fn(raw.trim());
      if (head === null) return;
      // Replace "@media <query>" up to the block (the prelude's trailing space stays).
      edits.push({ start: node.loc.start.offset, end: a.prelude.loc.end.offset, text: head + (/\s*$/.exec(raw)?.[0] ?? "") });
    },
  });
  let out = css;
  for (const e of edits.sort((x, y) => y.start - x.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}

/**
 * Take top-level at-rules out of a stylesheet: those `pick` says yes to (by name, lower case, and
 * their prelude as written) come back whole in `picked`; `rest` is the stylesheet without them.
 */
export function extractAtRules(css: string, pick: (name: string, prelude: string) => boolean): { picked: string[]; rest: string } {
  let ast: CssNode;
  try {
    ast = parse(css, { positions: true, parseRulePrelude: false, parseValue: false, parseAtrulePrelude: false, onParseError: () => {} });
  } catch {
    return { picked: [], rest: css };
  }
  const picked: { start: number; end: number }[] = [];
  const top = (ast as CssNode & { children?: List<CssNode> }).children?.toArray() ?? [];
  for (const node of top) {
    if (node.type !== "Atrule" || !node.loc) continue;
    const a = node as CssNode & { name: string; prelude: CssNode | null };
    if (pick(a.name.toLowerCase(), a.prelude ? sliceOf(css, a.prelude).trim() : ""))
      picked.push({ start: node.loc.start.offset, end: node.loc.end.offset });
  }
  let rest = css;
  for (const p of [...picked].sort((x, y) => y.start - x.start)) rest = rest.slice(0, p.start) + rest.slice(p.end);
  return { picked: picked.map((p) => css.slice(p.start, p.end)), rest };
}
