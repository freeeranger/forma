import type * as Y from "yjs";
import { attrsOf, childrenOf, frameInfo, framesOf, getNode, isFrame, layerName, styleOf, textContent } from "./doc";
import { framesOnPage, listPages } from "./pages";
import { setOfMain } from "./components";
import { componentSummary } from "./variants";

/** A layer's laid-out box, relative to its frame (from rendering). */
export type Box = { x: number; y: number; w: number; h: number };

export type OutlineOptions = {
  /** Laid-out sizes (from a render), shown next to each layer. */
  boxes?: Map<string, Box>;
  /** Only these pages (default: all). */
  pages?: string[];
  /** Stop after this many lines and say how many were left out. */
  maxLines?: number;
};

/**
 * A compact, token-cheap outline of layers for AI agents: tag, name, id,
 * layout hints, size (when known) and short text, indented by nesting.
 */
export function outline(doc: Y.Doc, rootId?: string, maxDepth = 6, opts: OutlineOptions = {}): string {
  const lines: string[] = [];
  let omitted = 0;
  const max = opts.maxLines ?? Infinity;
  const push = (line: string) => {
    if (lines.length < max) lines.push(line);
    else omitted++;
  };
  const size = (id: string) => {
    const b = opts.boxes?.get(id);
    return b ? `${b.w}×${b.h}` : "";
  };

  const describe = (id: string): string => {
    const n = getNode(doc, id)!;
    const tag = String(n.get("tag"));
    const name = attrsOf(n)?.get("data-name");
    const style = styleOf(n);
    const bits: string[] = [];
    const display = style?.get("display");
    if (display === "flex" || display === "inline-flex") {
      bits.push(style?.get("flex-direction")?.startsWith("column") ? "flex-col" : "flex-row");
    } else if (display === "grid") bits.push("grid");
    const pos = style?.get("position");
    const b = opts.boxes?.get(id);
    if (pos === "absolute" || pos === "fixed") bits.push(b ? `${pos} at (${b.x}, ${b.y})` : pos);
    const attrs = attrsOf(n);
    if (attrs?.has("data-component")) bits.push("component");
    const main = attrs?.get("data-instance");
    // A variant's own name is its values (shown next); name the set instead.
    if (main)
      bits.push(`instance of ${getNode(doc, main) ? `"${layerName(doc, setOfMain(doc, main) ?? main)}" #${main}` : "a deleted component"}`);
    // Sets, variant values and component properties (values on instances, definitions on mains).
    const comp = attrs?.has("data-component-set") || attrs?.has("data-component") || main ? componentSummary(doc, id) : "";
    if (comp) bits.push(comp);
    const theme = attrs?.get("data-theme");
    if (theme) bits.push(`theme ${theme}`);
    // Ids and url(#…) / href="#…" references, so clip paths, gradients and <use> pair up by name.
    const own = attrs?.get("id");
    if (own) bits.push(`id="${own}"`);
    const refs = new Set<string>();
    for (const [k, v] of [...(attrs?.entries() ?? []), ...(style?.entries() ?? [])]) {
      for (const m of v.matchAll(/url\(\s*['"]?#([^'")\s]+)/g)) refs.add(m[1]);
      if ((k === "href" || k === "xlink:href") && v.startsWith("#") && tag !== "a") refs.add(v.slice(1));
    }
    if (refs.size) bits.push(`uses ${[...refs].map((r) => `#${r}`).join(", ")}`);
    const link = attrs?.get("data-link");
    if (link) bits.push(`→ #${link}`);
    if (attrs?.has("hidden")) bits.push("hidden");
    if (attrs?.has("data-locked")) bits.push("locked");
    const onlyText = (childrenOf(n)?.toArray() ?? []).every((c) => getNode(doc, c)?.get("type") === "text");
    // Instances show their text too: their inner layers aren't listed, and the label is what tells them apart.
    const text = onlyText || main ? textContent(doc, id, 50) : "";
    return [tag, name ? `"${name}"` : "", `#${id}`, size(id), bits.join(" "), text ? `“${text}”` : ""].filter(Boolean).join(" ");
  };

  let base = 0; // indentation added by page headings
  const walk = (id: string, depth: number) => {
    const n = getNode(doc, id);
    if (!n || n.get("type") === "text") return;
    if (isFrame(n) && attrsOf(n)?.has("data-free")) {
      // On the canvas by itself (no frame): the layer, and where it is.
      const f = frameInfo(doc, id);
      push(`${"  ".repeat(depth)}${describe(id)} on the canvas at (${f.x}, ${f.y})`);
    } else if (isFrame(n)) {
      const f = frameInfo(doc, id);
      const b = opts.boxes?.get(id);
      const dims = `${f.width ?? b?.w ?? "auto"}×${f.height ?? (b ? `${b.h} (grows)` : "auto")}`;
      const summary = componentSummary(doc, id);
      const component = attrsOf(n)?.has("data-component") ? ` component${summary ? ` ${summary}` : ""}` : summary ? ` ${summary}` : "";
      const theme = attrsOf(n)?.get("data-theme");
      push(`${"  ".repeat(depth)}frame "${f.name}" #${id}${component} ${dims} at (${f.x}, ${f.y})${theme ? ` theme ${theme}` : ""}`);
    } else {
      push("  ".repeat(depth) + describe(id));
    }
    const kids = (childrenOf(n)?.toArray() ?? []).filter((c) => getNode(doc, c)?.get("type") !== "text");
    // An instance's layers come from its component: list them only when asked about it directly.
    if (attrsOf(n)?.has("data-instance") && id !== rootId && kids.length) return;
    if (depth - base + 1 > maxDepth && kids.length) {
      push(`${"  ".repeat(depth + 1)}… ${kids.length} more layers (outline id #${id})`);
      return;
    }
    for (const c of kids) walk(c, depth + 1);
  };

  if (rootId) walk(rootId, 0);
  else {
    if (framesOf(doc).length === 0) return "(no frames yet: draw one)";
    const pages = listPages(doc).filter((p) => !opts.pages || opts.pages.includes(p.id));
    if (listPages(doc).length <= 1 && !opts.pages) for (const f of framesOf(doc).toArray()) walk(f, 0);
    else {
      base = 1;
      for (const p of pages) {
        const frames = framesOnPage(doc, p.id);
        push(`page "${p.name}" #${p.id}${frames.length ? "" : " (empty)"}`);
        for (const f of frames) walk(f, 1);
      }
    }
  }
  if (omitted) lines.push(`… ${omitted} more lines left out: outline one frame (id) or lower depth.`);
  return lines.join("\n");
}
