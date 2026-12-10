/**
 * HTML ⇄ layer tree.
 *
 * Parsing doubles as sanitizing: we only keep what we can represent, so
 * scripts, event handlers and other active content never reach the canvas.
 */
import { parseDocument } from "htmlparser2";
import type { ChildNode, Element } from "domhandler";
import { parseStyle, serializeStyle, type StyleEntry } from "./styles";

export type ParsedElement = {
  type: "element";
  id?: string;
  tag: string;
  attrs: [string, string][];
  style: StyleEntry[];
  children: ParsedNode[];
  frame?: boolean;
};
export type ParsedText = { type: "text"; text: string };
export type ParsedNode = ParsedElement | ParsedText;

export type ParseResult = {
  nodes: ParsedNode[];
  /** CSS pulled out of <style> blocks and stylesheet <link>s. */
  css: string;
  warnings: string[];
};

const BLOCKED = new Set([
  "script", "iframe", "object", "embed", "meta", "base", "noscript",
  "template", "frame", "frameset", "applet", "portal",
]);
const UNWRAP = new Set(["html", "head", "body"]);
const URL_ATTRS = new Set(["href", "src", "xlink:href", "action", "formaction", "poster", "srcset"]);
export const VOID_TAGS = new Set([
  "area", "br", "col", "hr", "img", "input", "source", "track", "wbr",
]);

export function parseHTML(html: string): ParseResult {
  const dom = parseDocument(html, {
    lowerCaseTags: false,
    lowerCaseAttributeNames: false,
    recognizeSelfClosing: true,
  });
  const warnings = new Set<string>();
  let css = "";

  const textOf = (el: Element): string =>
    el.children.map((c) => (c.type === "text" ? c.data : "")).join("");

  const convertChildren = (children: ChildNode[], inSvg: boolean, inPre: boolean): ParsedNode[] => {
    const out = children.flatMap((c) => convert(c, inSvg, inPre));
    if (!inPre) {
      // Trim whitespace at the edges of mixed content.
      const first = out[0];
      if (first?.type === "text") first.text = first.text.trimStart();
      const last = out[out.length - 1];
      if (last?.type === "text") last.text = last.text.trimEnd();
    }
    return out.filter((n) => n.type !== "text" || n.text !== "");
  };

  const convert = (node: ChildNode, inSvg: boolean, inPre: boolean): ParsedNode[] => {
    if (node.type === "text") {
      let text = node.data;
      if (!inPre) {
        if (/^\s*$/.test(text)) return [];
        text = text.replace(/\s+/g, " ");
      }
      return [{ type: "text", text }];
    }
    if (node.type !== "tag" && node.type !== "script" && node.type !== "style") return [];

    const el = node as Element;
    const lower = el.name.toLowerCase();
    const svg = inSvg || lower === "svg";
    const tag = svg ? el.name : lower;

    if (lower === "style" && !inSvg) {
      css += textOf(el).trim() + "\n";
      return [];
    }
    if (lower === "link") {
      const rel = (el.attribs.rel ?? "").toLowerCase();
      const href = el.attribs.href ?? "";
      if (rel.includes("stylesheet") && /^https:\/\//i.test(href)) {
        css = `@import url("${href}");\n` + css;
      } else if (rel !== "preconnect") {
        warnings.add("Removed <link> (only https stylesheets are kept, as @import)");
      }
      return [];
    }
    if (BLOCKED.has(lower)) {
      warnings.add(`Removed <${lower}>: not allowed in designs`);
      return [];
    }
    if (UNWRAP.has(lower)) return convertChildren(el.children, inSvg, inPre);
    if (lower === "title" && !inSvg) return [];

    const out: ParsedElement = { type: "element", tag, attrs: [], style: [], children: [] };
    for (const [name, value] of Object.entries(el.attribs)) {
      const lname = name.toLowerCase();
      if (lname.startsWith("on")) {
        warnings.add("Removed on* event handlers: designs are static (no JavaScript)");
      } else if (lname === "style") {
        out.style = parseStyle(value);
      } else if (lname === "data-id") {
        out.id = value;
      } else if (lname === "data-frame") {
        out.frame = true;
      } else if (lname === "srcdoc") {
        // never
      } else if (URL_ATTRS.has(lname) && /^\s*(javascript|vbscript|data:text\/html)/i.test(value)) {
        warnings.add(`Removed unsafe ${lname}`);
      } else {
        out.attrs.push([svg ? name : lname, value]);
      }
    }
    out.children = convertChildren(el.children, svg, inPre || lower === "pre" || lower === "textarea");
    return [out];
  };

  const nodes = convertChildren(dom.children, false, false);
  return { nodes, css: css.trim(), warnings: [...warnings] };
}

/** A read-only view of one stored node, independent of how it's stored. */
export interface NodeView {
  type: "element" | "text";
  tag: string;
  attrs: [string, string][];
  style: StyleEntry[];
  children: string[];
  text: string;
  frame: boolean;
}
export type Reader = (id: string) => NodeView | undefined;

const escText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

export type SerializeOptions = {
  /** Emit data-id attributes (default true). */
  ids?: boolean;
  /** Indent nested block structure (default true). */
  pretty?: boolean;
};

export function serialize(read: Reader, id: string, opts: SerializeOptions = {}): string {
  const ids = opts.ids !== false;
  const pretty = opts.pretty !== false;

  const ser = (nid: string, depth: number, inSvg: boolean, inline: boolean): string => {
    const n = read(nid);
    if (!n) return "";
    if (n.type === "text") return escText(n.text);

    const svg = inSvg || n.tag === "svg";
    let open = `<${n.tag}`;
    if (ids) open += ` data-id="${escAttr(nid)}"`;
    if (n.frame) open += " data-frame";
    for (const [k, v] of n.attrs) open += v === "" ? ` ${k}` : ` ${k}="${escAttr(v)}"`;
    const style = serializeStyle(n.style);
    if (style) open += ` style="${escAttr(style)}"`;

    if (!svg && VOID_TAGS.has(n.tag)) return open + ">";
    if (n.children.length === 0) return svg ? open + " />" : `${open}></${n.tag}>`;

    const kids = n.children.map((c) => read(c));
    const blockOnly = kids.every((k) => k?.type === "element");
    const childInline = inline || !pretty || !blockOnly || n.tag === "pre" || n.tag === "textarea";
    if (childInline) {
      return `${open}>${n.children.map((c) => ser(c, depth + 1, svg, true)).join("")}</${n.tag}>`;
    }
    const ind = "  ".repeat(depth + 1);
    const body = n.children.map((c) => ind + ser(c, depth + 1, svg, false)).join("\n");
    return `${open}>\n${body}\n${"  ".repeat(depth)}</${n.tag}>`;
  };

  return ser(id, 0, false, false);
}
