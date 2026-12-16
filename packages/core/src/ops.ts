/**
 * Every change to a design goes through these operations: from the editor,
 * from AI agents over MCP, and from files changed on disk. Each runs in one
 * Yjs transaction tagged with an origin, which is what makes undo per-author
 * and live sync work.
 */
import * as Y from "yjs";
import { isSafeAttribute, isSafeTag, safeCssText, parseHTML, serialize, type ParsedElement, type ParsedNode } from "./html";
import { isValidId, newId } from "./ids";
import { longhandsOf } from "./styles";
import { ensurePage, framesOnPage, hasPage } from "./pages";
import {
  attrsOf,
  childrenOf,
  frameOf,
  framesOf,
  frameInfo,
  getNode,
  isFrame,
  isInside,
  nodesOf,
  parentOf,
  reader,
  requireNode,
  styleOf,
  type YNode,
  isFree,
  isBoard,
} from "./doc";
import { uniqueSvgIds } from "./svgids";

export type OpResult = { ids: string[]; warnings: string[] };

/** Add a parsed tree under `parent` (not yet listed in its children). Call inside a transaction. */
export function insertParsed(doc: Y.Doc, p: ParsedNode, parent: string | null): string {
  const nodes = nodesOf(doc);
  const n = new Y.Map<unknown>();
  if (p.type === "text") {
    const id = newId("t");
    n.set("id", id);
    n.set("type", "text");
    n.set("text", p.text);
    n.set("parent", parent);
    nodes.set(id, n);
    return id;
  }
  const id = p.id && isValidId(p.id) && !nodes.has(p.id) ? p.id : newId(p.frame && parent === null ? "f" : "n");
  n.set("id", id);
  n.set("type", "element");
  n.set("tag", p.tag);
  n.set("parent", parent);
  const attrs = new Y.Map<string>();
  for (const [k, v] of p.attrs) attrs.set(k, v);
  const style = new Y.Map<string>();
  for (const [k, v] of p.style) style.set(k, v);
  n.set("attrs", attrs);
  n.set("style", style);
  const children = new Y.Array<string>();
  n.set("children", children);
  nodes.set(id, n);
  const kids = p.children.map((c) => insertParsed(doc, c, id));
  children.push(kids);
  return id;
}

/** Say which SVG ids were renamed (agents may refer to them next). */
export function renamedSvgIds(renames: [string, string][], warnings: string[]) {
  if (renames.length)
    warnings.push(
      `SVG ids already in use were renamed in the new layers (with their references): ${renames
        .slice(0, 8)
        .map(([a, b]) => `#${a} → #${b}`)
        .join(", ")}${renames.length > 8 ? `, … ${renames.length - 8} more` : ""}.`,
    );
}

/** Remove a node and everything inside it from the node map. Call inside a transaction. */
export function deleteSubtree(doc: Y.Doc, id: string) {
  const nodes = nodesOf(doc);
  const n = nodes.get(id);
  if (!n) return;
  for (const c of childrenOf(n)?.toArray() ?? []) deleteSubtree(doc, c);
  nodes.delete(id);
}

/** Remove a node from its parent's child list (or the frame list). */
export function detach(doc: Y.Doc, id: string): { parent: string | null; index: number } {
  const n = requireNode(doc, id);
  const parent = parentOf(n);
  const list = parent ? childrenOf(requireNode(doc, parent))! : framesOf(doc);
  const index = list.toArray().indexOf(id);
  if (index >= 0) list.delete(index, 1);
  return { parent, index };
}

/** Add CSS to a frame's stylesheet unless it's already there. Call inside a transaction. */
export function appendCss(doc: Y.Doc, frameId: string | undefined, css: string) {
  if (!css || !frameId) return;
  const f = getNode(doc, frameId)!;
  const prev = String(f.get("css") ?? "");
  if (!prev.includes(css)) f.set("css", prev ? `${prev}\n${css}` : css);
}

export function requireElement(doc: Y.Doc, id: string): YNode {
  const n = requireNode(doc, id);
  if (n.get("type") === "text") throw new Error(`"${id}" is a text node; edit its parent element instead.`);
  return n;
}

function onlyElement(nodes: ParsedNode[], what: string): ParsedElement {
  const els = nodes.filter((n): n is ParsedElement => n.type === "element");
  if (els.length !== 1 || nodes.length !== 1) {
    throw new Error(`${what} must be exactly one root element, got ${nodes.length} top-level nodes.`);
  }
  return els[0];
}

export type CreateFrameInput = {
  name: string;
  html: string;
  width?: number;
  height?: number;
  x?: number;
  y?: number;
  background?: string;
  /** Page to put the frame on (default: the first page). */
  page?: string;
};

/** The page new frames go to: `page` when it exists, else the first page. */
export function targetPage(doc: Y.Doc, page: string | undefined, origin: unknown): string {
  if (page && hasPage(doc, page)) return page;
  if (page) throw new Error(`Unknown page "${page}". Call pages to see them.`);
  return ensurePage(doc, origin);
}

/** Insert a parsed element as a top-level frame. Call inside a transaction. */
export function addFrame(
  doc: Y.Doc,
  root: ParsedElement,
  pos: { x: number; y: number },
  css: string,
  page: string,
  index?: number,
): string {
  root.frame = true;
  const free = root.attrs.some(([k]) => k === "data-free");
  if (!free && !root.attrs.some(([k]) => k === "data-name")) root.attrs.push(["data-name", "Frame"]);
  const id = insertParsed(doc, root, null);
  const f = getNode(doc, id)!;
  f.set("frame", true);
  f.set("page", page);
  f.set("x", Math.round(pos.x));
  f.set("y", Math.round(pos.y));
  f.set("css", css);
  const frames = framesOf(doc);
  frames.insert(Math.min(index ?? frames.length, frames.length), [id]);
  return id;
}

export type CreateFreeInput = {
  /** One element (more top-level elements become more free layers, all at x/y). */
  html: string;
  x: number;
  y: number;
  page?: string;
};

/** Put layers straight on the canvas, outside any frame (free layers). */
export function createFree(doc: Y.Doc, input: CreateFreeInput, origin: unknown): OpResult {
  const parsed = parseHTML(input.html);
  const ids: string[] = [];
  doc.transact(() => {
    const page = targetPage(doc, input.page, origin);
    for (const p of parsed.nodes) {
      if (p.type !== "element") continue;
      if (!p.attrs.some(([k]) => k === "data-free")) p.attrs.push(["data-free", ""]);
      ids.push(addFrame(doc, p, { x: input.x, y: input.y }, parsed.css, page));
    }
  }, origin);
  if (!ids.length) throw new Error("Nothing to place: give one element.");
  return { ids, warnings: parsed.warnings };
}

/**
 * Take layers out of their frames onto the canvas as free layers, each at its own spot (world x/y).
 * They keep their styles, minus the placement inside their old parent; their frame's CSS comes along.
 */
export function freeLayers(doc: Y.Doc, items: { id: string; x: number; y: number }[], page: string | undefined, origin: unknown): OpResult {
  for (const { id } of items) {
    const n = requireElement(doc, id);
    if (isFrame(n)) throw new Error("That's already on the canvas.");
  }
  doc.transact(() => {
    const pageId = targetPage(doc, page, origin);
    const frames = framesOf(doc);
    for (const { id, x, y } of items) {
      const n = requireNode(doc, id);
      const from = frameOf(doc, id);
      const css = from ? String(getNode(doc, from)?.get("css") ?? "") : "";
      detach(doc, id);
      n.set("parent", null);
      n.set("frame", true);
      n.set("page", pageId);
      n.set("x", Math.round(x));
      n.set("y", Math.round(y));
      n.set("css", css);
      attrsOf(n)!.set("data-free", "");
      const style = styleOf(n)!;
      for (const k of PLACEMENT) style.delete(k);
      frames.push([id]);
    }
  }, origin);
  return { ids: items.map((i) => i.id), warnings: [] };
}

/** Default spot for a new frame: to the right of everything else on its page. */
export function nextFramePosition(doc: Y.Doc, page?: string, gap = 120): { x: number; y: number } {
  let right = -gap;
  const frames = page ? framesOnPage(doc, page) : framesOf(doc).toArray();
  for (const id of frames) {
    const f = frameInfo(doc, id);
    right = Math.max(right, f.x + (f.width ?? 1440));
  }
  return { x: right + gap, y: 0 };
}

export function createFrame(doc: Y.Doc, input: CreateFrameInput, origin: unknown): OpResult {
  const parsed = parseHTML(input.html);
  let id = "";
  doc.transact(() => {
    const page = targetPage(doc, input.page, origin);
    const pos = input.x === undefined || input.y === undefined ? nextFramePosition(doc, page) : { x: input.x, y: input.y };
    const style: [string, string][] = [
      ["position", "relative"],
      ["overflow", "hidden"],
      ["width", `${input.width ?? 1440}px`],
    ];
    if (input.height) style.push(["height", `${input.height}px`]);
    style.push(["background", input.background ?? "#ffffff"]);
    id = addFrame(
      doc,
      { type: "element", tag: "div", frame: true, attrs: [["data-name", input.name]], style, children: parsed.nodes },
      pos,
      parsed.css,
      page,
    );
  }, origin);
  return { ids: [id], warnings: parsed.warnings };
}

/** Load a frame from its on-disk HTML (root element carries data-frame). Replaces `replaceId` if given. */
export function loadFrame(
  doc: Y.Doc,
  html: string,
  pos: { x: number; y: number },
  origin: unknown,
  index?: number,
  page?: string,
): OpResult {
  const parsed = parseHTML(html);
  const root = parsed.nodes.find((n): n is ParsedElement => n.type === "element");
  if (!root) throw new Error("Frame file has no root element");
  root.frame = true;
  let id = "";
  doc.transact(() => {
    const pageId = page && hasPage(doc, page) ? page : ensurePage(doc, origin);
    if (root.id && getNode(doc, root.id)) deleteFrame(doc, root.id);
    id = addFrame(doc, root, pos, parsed.css, pageId, index);
  }, origin);
  return { ids: [id], warnings: parsed.warnings };
}

/**
 * Bring an existing frame in line with new HTML (its file was edited outside
 * the app), changing as little as possible. With `base` (the file as we last
 * wrote it) it's a three-way merge: only what the outside edit changed is
 * applied, so edits made meanwhile in the editor or by agents survive, even on
 * the same layers. Layers keep their identity either way. Returns null when
 * the root doesn't match (another frame's file, a different tag): the caller
 * then loads the frame whole.
 */
export function reloadFrame(doc: Y.Doc, id: string, html: string, origin: unknown, base?: string): (OpResult & { changes: number }) | null {
  const parsed = parseHTML(html);
  const root = parsed.nodes.find((n): n is ParsedElement => n.type === "element");
  const frame = getNode(doc, id);
  if (!root || !isFrame(frame) || (root.id && root.id !== id) || root.tag !== frame!.get("tag")) return null;
  const baseParsed = base !== undefined ? parseHTML(base) : null;
  const baseRoot = baseParsed?.nodes.find((n): n is ParsedElement => n.type === "element");
  const baseById = new Map<string, ParsedElement>();
  const index = (e: ParsedElement) => {
    if (e.id) baseById.set(e.id, e);
    for (const c of e.children) if (c.type === "element") index(c);
  };
  if (baseRoot) {
    baseRoot.id ??= id;
    index(baseRoot);
  }
  let changes = 0;
  doc.transact(() => {
    changes = syncElement(doc, id, root, baseById);
    const css = String(frame!.get("css") ?? "");
    if (css !== parsed.css && (!baseParsed || baseParsed.css !== parsed.css)) {
      frame!.set("css", parsed.css);
      changes++;
    }
  }, origin);
  return { ids: [id], warnings: parsed.warnings, changes };
}

/**
 * Make a Y.Map hold these entries, touching only what differs. With `base`, only keys the
 * outside edit changed (base → want) are applied; everything else is left as it is now.
 */
function syncMap(m: Y.Map<string>, entries: [string, string][], base?: [string, string][]): number {
  let changes = 0;
  const want = new Map(entries);
  const was = base ? new Map(base) : null;
  const keys = new Set([...m.keys(), ...want.keys(), ...(was?.keys() ?? [])]);
  for (const k of keys) {
    if (was && was.get(k) === want.get(k)) continue; // not changed on disk: keep ours
    const v = want.get(k);
    if (v === undefined ? m.has(k) : m.get(k) !== v) {
      if (v === undefined) m.delete(k);
      else m.set(k, v);
      changes++;
    }
  }
  return changes;
}

/** The same children in the same order (element ids, and text in between)? */
function sameShape(a: ParsedNode[], b: ParsedNode[]): boolean {
  return (
    a.length === b.length &&
    a.every((c, i) => c.type === b[i].type && (c.type === "text" || (c as ParsedElement).id === (b[i] as ParsedElement).id))
  );
}

function syncElement(doc: Y.Doc, id: string, p: ParsedElement, base: Map<string, ParsedElement>): number {
  const n = getNode(doc, id)!;
  const was = base.get(id);
  let changes = syncMap(attrsOf(n)!, p.attrs, was?.attrs) + syncMap(styleOf(n)!, p.style, was?.style);
  const kids = childrenOf(n)!;
  const current = kids.toArray();

  // Three-way, when the outside edit kept this layer's structure: recurse, and change only the text it changed.
  if (was && sameShape(was.children, p.children)) {
    const docText = current.filter((c) => getNode(doc, c)?.get("type") === "text");
    let t = 0;
    p.children.forEach((c, i) => {
      if (c.type === "text") {
        const before = (was.children[i] as { text: string }).text;
        const node = docText[t++] ? getNode(doc, docText[t - 1]) : undefined;
        if (before !== c.text && node && node.get("text") !== c.text) {
          node.set("text", c.text);
          changes++;
        }
      } else if (c.id && current.includes(c.id) && getNode(doc, c.id)?.get("tag") === c.tag) {
        changes += syncElement(doc, c.id, c, base);
      }
    });
    return changes;
  }

  // The structure changed on disk (or there's no base): take the file's children, reusing what we can.
  const kept = new Set<string>();
  const next: string[] = [];
  p.children.forEach((c, i) => {
    if (c.type === "text") {
      // Text has no id: reuse the text node in the same place.
      const at = current[i];
      const t = at && !kept.has(at) ? getNode(doc, at) : undefined;
      if (t?.get("type") === "text") {
        if (t.get("text") !== c.text) {
          t.set("text", c.text);
          changes++;
        }
        kept.add(at);
        next.push(at);
      } else {
        next.push(insertParsed(doc, c, id));
        changes++;
      }
      return;
    }
    const same = c.id && current.includes(c.id) && !kept.has(c.id) ? getNode(doc, c.id) : undefined;
    if (same?.get("type") === "element" && same.get("tag") === c.tag) {
      kept.add(c.id!);
      changes += syncElement(doc, c.id!, c, base);
      next.push(c.id!);
      return;
    }
    // New, moved in from elsewhere, or its tag changed: (re)create it, keeping its id when it was ours.
    if (same) deleteSubtree(doc, c.id!);
    next.push(insertParsed(doc, c, id));
    changes++;
  });
  for (const c of current) {
    if (!kept.has(c) && !next.includes(c) && getNode(doc, c)) {
      deleteSubtree(doc, c);
      changes++;
    }
  }
  if (current.length !== next.length || current.some((c, i) => c !== next[i])) {
    kids.delete(0, kids.length);
    kids.insert(0, next);
    changes++;
  }
  return changes;
}

export function deleteFrame(doc: Y.Doc, id: string) {
  const frames = framesOf(doc);
  const i = frames.toArray().indexOf(id);
  if (i >= 0) frames.delete(i, 1);
  deleteSubtree(doc, id);
}

export function insertHTML(doc: Y.Doc, parentId: string, html: string, index: number | undefined, origin: unknown): OpResult {
  const parent = requireElement(doc, parentId);
  const parsed = parseHTML(html);
  const ids: string[] = [];
  doc.transact(() => {
    const children = childrenOf(parent)!;
    const at = index === undefined ? children.length : Math.max(0, Math.min(index, children.length));
    for (const p of parsed.nodes) ids.push(insertParsed(doc, p, parentId));
    children.insert(at, ids);
    appendCss(doc, frameOf(doc, parentId), parsed.css);
    renamedSvgIds(uniqueSvgIds(doc, ids), parsed.warnings);
  }, origin);
  return { ids, warnings: parsed.warnings };
}

/** Replace a layer (and everything inside it) with new HTML. The new root keeps the old id. */
export function replaceNode(doc: Y.Doc, id: string, html: string, origin: unknown): OpResult {
  const old = requireElement(doc, id);
  const parsed = parseHTML(html);
  const root = onlyElement(parsed.nodes, "The HTML");
  let newId = id;
  doc.transact(() => {
    if (isFrame(old)) {
      // Keep canvas position and frame-ness; take everything else from the new HTML.
      const style = styleOf(old)!;
      const keep = { x: old.get("x"), y: old.get("y"), css: String(old.get("css") ?? ""), page: old.get("page") };
      const hasW = root.style.some(([p]) => p === "width");
      if (!hasW && style.get("width")) root.style.push(["width", style.get("width")!]);
      const frames = framesOf(doc);
      const index = frames.toArray().indexOf(id);
      deleteFrame(doc, id);
      root.id = id;
      root.frame = true;
      if (!root.attrs.some(([k]) => k === "data-name")) root.attrs.push(["data-name", "Frame"]);
      newId = insertParsed(doc, root, null);
      const f = getNode(doc, newId)!;
      f.set("frame", true);
      if (keep.page !== undefined) f.set("page", keep.page);
      f.set("x", keep.x);
      f.set("y", keep.y);
      f.set("css", [keep.css, parsed.css].filter(Boolean).join("\n"));
      frames.insert(index, [newId]);
      return;
    }
    const { parent, index } = detach(doc, id);
    deleteSubtree(doc, id);
    root.id = id;
    newId = insertParsed(doc, root, parent);
    childrenOf(requireNode(doc, parent!))!.insert(index, [newId]);
    appendCss(doc, frameOf(doc, newId), parsed.css);
  }, origin);
  return { ids: [newId], warnings: parsed.warnings };
}

/** Set (string) or remove (null) inline style properties on one or more layers. */
export function setStyles(doc: Y.Doc, ids: string[], styles: Record<string, string | null>, origin: unknown): OpResult {
  const targets = ids.map((id) => requireElement(doc, id));
  doc.transact(() => {
    for (const n of targets) {
      const style = styleOf(n)!;
      for (const [rawProp, value] of Object.entries(styles)) {
        const prop = rawProp.startsWith("--") ? rawProp : rawProp.trim().toLowerCase();
        if (value === null || value === "") {
          style.delete(prop);
          continue;
        }
        // Setting a shorthand resets its longhands, as it would in a stylesheet.
        for (const lh of longhandsOf(prop, style.keys())) style.delete(lh);
        style.set(prop, String(value).trim().replace(/;+$/, ""));
      }
    }
  }, origin);
  return { ids, warnings: [] };
}

export function setAttributes(doc: Y.Doc, id: string, attrs: Record<string, string | null>, origin: unknown): OpResult {
  const n = requireElement(doc, id);
  const warnings: string[] = [];
  doc.transact(() => {
    const map = attrsOf(n)!;
    for (const [rawKey, value] of Object.entries(attrs)) {
      const key = rawKey.trim();
      const lower = key.toLowerCase();
      if (lower === "style" || lower === "data-id" || lower === "data-frame") {
        warnings.push(`Ignored ${key}: styles go in style (edit), and ids can't be changed`);
        continue;
      }
      if (!isSafeAttribute(key, value ?? "")) {
        warnings.push(`Ignored ${key}: not an allowed attribute (designs can't contain JavaScript)`);
        continue;
      }
      if (value === null) map.delete(key);
      else map.set(key, value);
    }
  }, origin);
  return { ids: [id], warnings };
}

/** Replace a layer's content with plain text (line breaks make paragraphs). */
export function setText(doc: Y.Doc, id: string, text: string, origin: unknown): OpResult {
  const n = requireElement(doc, id);
  doc.transact(() => {
    const children = childrenOf(n)!;
    for (const c of children.toArray()) deleteSubtree(doc, c);
    children.delete(0, children.length);
    if (text === "") return;
    const lines = text.split("\n");
    if (lines.length === 1) {
      children.push([insertParsed(doc, { type: "text", text }, id)]);
      return;
    }
    // Several lines: a paragraph each (<span data-p>, a block; --paragraph-spacing sets the gap between them).
    children.push(
      lines.map((line) =>
        insertParsed(
          doc,
          {
            type: "element",
            tag: "span",
            attrs: [["data-p", ""]],
            style: [],
            children: line ? [{ type: "text", text: line }] : [{ type: "element", tag: "br", attrs: [], style: [], children: [] }],
          },
          id,
        ),
      ),
    );
  }, origin);
  return { ids: [id], warnings: [] };
}

/**
 * Move a layer to `index` in a new (or the same) parent.
 * By default `index` is the final position. With `insertionPoint`, it's a gap
 * between the parent's current children (what drag and drop produces).
 */
export function moveNode(
  doc: Y.Doc,
  id: string,
  parentId: string,
  index: number | undefined,
  origin: unknown,
  opts: { insertionPoint?: boolean } = {},
): OpResult {
  return moveNodes(doc, [id], parentId, index, origin, opts);
}

/** Move several layers, keeping their order, starting at `index`. */
export function moveNodes(
  doc: Y.Doc,
  ids: string[],
  parentId: string,
  index: number | undefined,
  origin: unknown,
  opts: { insertionPoint?: boolean } = {},
): OpResult {
  const target = requireElement(doc, parentId);
  for (const id of ids) {
    const n = requireElement(doc, id);
    if (isBoard(n)) throw new Error("Frames can't be moved into other layers; move a frame with x/y or page (edit).");
    if (isInside(doc, parentId, id)) throw new Error("Can't move a layer into itself.");
  }
  doc.transact(() => {
    // Free layers join the frame: their CSS goes to it, and they stop being on the canvas.
    for (const id of ids) {
      const n = requireNode(doc, id);
      if (!isFree(n)) continue;
      appendCss(doc, frameOf(doc, parentId), String(n.get("css") ?? ""));
      detach(doc, id);
      for (const k of ["frame", "x", "y", "page", "css"]) n.delete(k);
      attrsOf(n)!.delete("data-free");
    }
    const children = childrenOf(target)!;
    let at = index ?? children.length;
    if (opts.insertionPoint) {
      // Convert a gap in the current list into a final index once the moved layers are gone.
      const before = children.toArray().slice(0, at);
      at -= before.filter((c) => ids.includes(c)).length;
    }
    for (const id of ids) detach(doc, id);
    at = Math.max(0, Math.min(at, children.length));
    children.insert(at, ids);
    for (const id of ids) requireNode(doc, id).set("parent", parentId);
  }, origin);
  return { ids, warnings: [] };
}

/** Reorder a frame in the frame list (layers panel order). */
export function moveFrame(doc: Y.Doc, id: string, index: number, origin: unknown): OpResult {
  if (!isFrame(getNode(doc, id))) throw new Error(`"${id}" is not a frame.`);
  doc.transact(() => {
    const frames = framesOf(doc);
    const from = frames.toArray().indexOf(id);
    frames.delete(from, 1);
    frames.insert(Math.max(0, Math.min(index, frames.length)), [id]);
  }, origin);
  return { ids: [id], warnings: [] };
}

/** Change an element's tag (e.g. div → section). */
export function setTag(doc: Y.Doc, id: string, tag: string, origin: unknown): OpResult {
  const n = requireElement(doc, id);
  const clean = tag.trim().toLowerCase();
  if (!/^[a-z][a-z0-9-]*$/.test(clean) || !isSafeTag(clean)) {
    throw new Error(`"${tag}" is not an allowed tag.`);
  }
  doc.transact(() => n.set("tag", clean), origin);
  return { ids: [id], warnings: [] };
}

/** HTML for copying layers to the clipboard. Frames carry their CSS along. */
export function serializeForClipboard(doc: Y.Doc, ids: string[]): string {
  const read = reader(doc);
  return ids
    .filter((id) => getNode(doc, id))
    .map((id) => {
      const html = serialize(read, id);
      const css = isFrame(getNode(doc, id)) ? frameInfo(doc, id).css : "";
      return css ? `<style>\n${safeCssText(css)}\n</style>\n${html}` : html;
    })
    .join("\n");
}

/** Where a layer sat inside its parent: not part of it once it's on the canvas by itself. */
const PLACEMENT = new Set([
  "position",
  "left",
  "top",
  "right",
  "bottom",
  "inset",
  "margin",
  "flex-shrink",
  "flex-grow",
  "flex",
  "align-self",
  "justify-self",
  "order",
  "grid-column",
  "grid-row",
]);
const styleNum = (e: ParsedElement, k: string) => {
  const v = e.style.find(([key]) => key === k)?.[1];
  const n = v ? Number.parseFloat(v) : 0;
  return Number.isFinite(n) ? n : 0;
};
/** Pasted without a target, these go on the canvas as free layers: one element, or several placed freely. */
const looseAreFree = (loose: ParsedNode[]) => {
  if (loose.some((p) => p.type === "text" && p.text.trim())) return false;
  const els = loose.filter((p): p is ParsedElement => p.type === "element");
  if (!els.length) return false;
  return els.length === 1 || els.every((e) => /^(absolute|fixed)$/.test(e.style.find(([k]) => k === "position")?.[1] ?? ""));
};

/**
 * Paste HTML. Frames in the HTML become new frames; everything else goes into
 * `target` (or into a new frame when there is no target). Ids already in use
 * get fresh ones, so pasting a copy never collides.
 */
export function pasteHTML(
  doc: Y.Doc,
  html: string,
  target: { parentId: string; index?: number } | null,
  origin: unknown,
  opts: { frameName?: string; framePosition?: { x: number; y: number }; page?: string } = {},
): OpResult {
  const parsed = parseHTML(html);
  const ids: string[] = [];
  doc.transact(() => {
    const page = targetPage(doc, opts.page, origin);
    const loose: ParsedNode[] = [];
    for (const p of parsed.nodes) {
      if (p.type === "element" && p.frame) {
        ids.push(addFrame(doc, p, opts.framePosition ?? nextFramePosition(doc, page), parsed.css, page));
      } else loose.push(p);
    }
    if (!loose.length) return;
    if (target) {
      const parent = requireElement(doc, target.parentId);
      const children = childrenOf(parent)!;
      const at = Math.max(0, Math.min(target.index ?? children.length, children.length));
      const newIds = loose.map((p) => insertParsed(doc, p, target.parentId));
      children.insert(at, newIds);
      ids.push(...newIds);
      appendCss(doc, frameOf(doc, target.parentId), parsed.css);
    } else if (looseAreFree(loose)) {
      // Layers on their own (one, or placed freely in their old frame): free layers on the canvas, in the
      // same places relative to each other.
      const base = opts.framePosition ?? nextFramePosition(doc, page);
      const els = loose.filter((p): p is ParsedElement => p.type === "element");
      const at = els.map((e) => ({ left: styleNum(e, "left"), top: styleNum(e, "top") }));
      const minL = Math.min(...at.map((a) => a.left));
      const minT = Math.min(...at.map((a) => a.top));
      els.forEach((e, i) => {
        e.style = e.style.filter(([k]) => !PLACEMENT.has(k));
        if (!e.attrs.some(([k]) => k === "data-free")) e.attrs.push(["data-free", ""]);
        ids.push(addFrame(doc, e, { x: base.x + at[i].left - minL, y: base.y + at[i].top - minT }, parsed.css, page));
      });
    } else {
      ids.push(
        addFrame(
          doc,
          {
            type: "element",
            tag: "div",
            frame: true,
            attrs: [["data-name", opts.frameName ?? "Pasted"]],
            style: [
              ["position", "relative"],
              ["overflow", "hidden"],
              ["width", "800px"],
              ["background", "#ffffff"],
            ],
            children: loose,
          },
          opts.framePosition ?? nextFramePosition(doc, page),
          parsed.css,
          page,
        ),
      );
    }
  }, origin);
  // Copies of SVGs get their own clipPath / gradient / … ids (same transaction: one undo step).
  doc.transact(() => renamedSvgIds(uniqueSvgIds(doc, ids), parsed.warnings), origin);
  return { ids, warnings: parsed.warnings };
}

/**
 * Wrap sibling layers in a new container. The caller supplies the wrapper's
 * styles and any style changes for the children (e.g. offsets for absolute
 * layers), since those depend on rendered geometry.
 */
export function groupNodes(
  doc: Y.Doc,
  ids: string[],
  wrapper: { name: string; style: Record<string, string> },
  childStyles: Record<string, Record<string, string | null>>,
  origin: unknown,
): OpResult {
  if (!ids.length) throw new Error("Nothing to group.");
  const parents = new Set(ids.map((id) => parentOf(requireElement(doc, id))));
  if (parents.size !== 1 || parents.has(null)) throw new Error("Group layers that share the same parent.");
  const parentId = [...parents][0]!;
  const children = childrenOf(requireNode(doc, parentId))!;
  const order = children.toArray();
  const sorted = [...ids].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  let wrapperId = "";
  doc.transact(() => {
    const at = order.indexOf(sorted[0]);
    wrapperId = insertParsed(
      doc,
      { type: "element", tag: "div", attrs: [["data-name", wrapper.name]], style: Object.entries(wrapper.style), children: [] },
      parentId,
    );
    for (const id of sorted) detach(doc, id);
    children.insert(Math.min(at, children.length), [wrapperId]);
    childrenOf(requireNode(doc, wrapperId))!.push(sorted);
    for (const id of sorted) requireNode(doc, id).set("parent", wrapperId);
  }, origin);
  for (const [id, styles] of Object.entries(childStyles)) setStyles(doc, [id], styles, origin);
  return { ids: [wrapperId], warnings: [] };
}

/** Replace a container with its children. */
export function ungroupNode(doc: Y.Doc, id: string, childStyles: Record<string, Record<string, string | null>>, origin: unknown): OpResult {
  const n = requireElement(doc, id);
  if (isFrame(n)) throw new Error("Frames can't be ungrouped.");
  const kids = childrenOf(n)!.toArray();
  doc.transact(() => {
    const { parent, index } = detach(doc, id);
    const target = childrenOf(requireNode(doc, parent!))!;
    childrenOf(n)!.delete(0, kids.length);
    target.insert(index, kids);
    for (const k of kids) requireNode(doc, k).set("parent", parent);
    nodesOf(doc).delete(id);
  }, origin);
  for (const [cid, styles] of Object.entries(childStyles)) setStyles(doc, [cid], styles, origin);
  return { ids: kids.filter((k) => getNode(doc, k)?.get("type") === "element"), warnings: [] };
}

export function deleteNodes(doc: Y.Doc, ids: string[], origin: unknown): OpResult {
  ids.forEach((id) => {
    requireNode(doc, id);
  });
  doc.transact(() => {
    for (const id of ids) {
      const n = getNode(doc, id);
      if (!n) continue; // already removed with an ancestor
      if (isFrame(n)) deleteFrame(doc, id);
      else {
        detach(doc, id);
        deleteSubtree(doc, id);
      }
    }
  }, origin);
  return { ids, warnings: [] };
}

export type FrameUpdate = { name?: string; x?: number; y?: number; width?: number | null; height?: number | null };

/** Move, resize or rename a frame. width/height null = hug content. */
export function updateFrame(doc: Y.Doc, id: string, u: FrameUpdate, origin: unknown): OpResult {
  const n = requireNode(doc, id);
  if (!isFrame(n)) throw new Error(`"${id}" is not a frame.`);
  doc.transact(() => {
    if (u.name !== undefined) attrsOf(n)!.set("data-name", u.name);
    if (u.x !== undefined) n.set("x", Math.round(u.x));
    if (u.y !== undefined) n.set("y", Math.round(u.y));
    const style = styleOf(n)!;
    for (const key of ["width", "height"] as const) {
      const v = u[key];
      if (v === null) style.delete(key);
      else if (v !== undefined) style.set(key, `${Math.max(1, Math.round(v))}px`);
    }
  }, origin);
  return { ids: [id], warnings: [] };
}

/** Add CSS to a frame's stylesheet (e.g. a web font @import), unless it's already there. */
export function addFrameCss(doc: Y.Doc, frameId: string, css: string, origin: unknown): OpResult {
  if (!isFrame(getNode(doc, frameId))) throw new Error(`"${frameId}" is not a frame.`);
  doc.transact(() => appendCss(doc, frameId, css.trim()), origin);
  return { ids: [frameId], warnings: [] };
}
