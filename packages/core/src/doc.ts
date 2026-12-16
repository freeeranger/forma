/**
 * The live document, stored in a Yjs doc so the editor, the MCP server and
 * (later) other people can all edit it at once, with undo per origin.
 *
 * Shape:
 *   nodes:  Y.Map<id, Y.Map>   every layer, flat
 *     element: { type, tag, attrs: Y.Map, style: Y.Map, children: Y.Array<id>, parent }
 *     text:    { type: "text", text, parent }
 *     frame roots also have: { frame: true, x, y, css }
 *   frames: Y.Array<id>       frame order on the canvas
 *
 * Everything on the canvas itself is a root ("frame" in the storage sense: its own file, x/y, page).
 * Most are frames; a root carrying data-free is a free layer instead: a text, shape, line or picture
 * placed straight on the canvas, without a frame's name label, background or clipping.
 */
import type * as Y from "yjs";
import type { NodeView, Reader } from "./html";
import { pxValue, type StyleEntry } from "./styles";

export type YNode = Y.Map<unknown>;

export const nodesOf = (doc: Y.Doc) => doc.getMap<YNode>("nodes");
export const framesOf = (doc: Y.Doc) => doc.getArray<string>("frames");

export function getNode(doc: Y.Doc, id: string): YNode | undefined {
  return nodesOf(doc).get(id);
}

export function requireNode(doc: Y.Doc, id: string): YNode {
  const n = getNode(doc, id);
  if (!n) throw new Error(`Unknown layer id "${id}". Call outline or search for current ids.`);
  return n;
}

export const attrsOf = (n: YNode) => n.get("attrs") as Y.Map<string> | undefined;
export const styleOf = (n: YNode) => n.get("style") as Y.Map<string> | undefined;
export const childrenOf = (n: YNode) => n.get("children") as Y.Array<string> | undefined;
export const parentOf = (n: YNode) => (n.get("parent") as string | null | undefined) ?? null;
export const isFrame = (n: YNode | undefined) => n?.get("frame") === true;
/** A free layer: on the canvas itself, outside any frame (a root that isn't a frame to the person). */
export const isFree = (n: YNode | undefined) => isFrame(n) && !!attrsOf(n!)?.has("data-free");
/** A frame proper: a root that is not a free layer. */
export const isBoard = (n: YNode | undefined) => isFrame(n) && !attrsOf(n!)?.has("data-free");

export function reader(doc: Y.Doc): Reader {
  const nodes = nodesOf(doc);
  return (id: string): NodeView | undefined => {
    const n = nodes.get(id);
    if (!n) return undefined;
    if (n.get("type") === "text") {
      return { type: "text", tag: "", attrs: [], style: [], children: [], text: String(n.get("text") ?? ""), frame: false };
    }
    return {
      type: "element",
      tag: String(n.get("tag")),
      attrs: [...(attrsOf(n)?.entries() ?? [])],
      style: [...(styleOf(n)?.entries() ?? [])] as StyleEntry[],
      children: childrenOf(n)?.toArray() ?? [],
      text: "",
      frame: isFrame(n),
    };
  };
}

/** The frame a layer belongs to (a frame belongs to itself). */
export function frameOf(doc: Y.Doc, id: string): string | undefined {
  const nodes = nodesOf(doc);
  let cur: string | null = id;
  for (let guard = 0; cur && guard < 10_000; guard++) {
    const n = nodes.get(cur);
    if (!n) return undefined;
    if (isFrame(n)) return cur;
    cur = parentOf(n);
  }
  return undefined;
}

/** True if `id` is `ancestor` or sits somewhere inside it. */
export function isInside(doc: Y.Doc, id: string, ancestor: string): boolean {
  const nodes = nodesOf(doc);
  let cur: string | null = id;
  for (let guard = 0; cur && guard < 10_000; guard++) {
    if (cur === ancestor) return true;
    const n = nodes.get(cur);
    if (!n) return false;
    cur = parentOf(n);
  }
  return false;
}

export type FrameInfo = {
  id: string;
  name: string;
  x: number;
  y: number;
  /** Fixed width/height in px, or undefined when the frame hugs its content. */
  width?: number;
  height?: number;
  css: string;
};

export function frameInfo(doc: Y.Doc, id: string): FrameInfo {
  const n = requireNode(doc, id);
  const style = styleOf(n);
  return {
    id,
    name: attrsOf(n)?.get("data-name") ?? "Frame",
    x: Number(n.get("x") ?? 0),
    y: Number(n.get("y") ?? 0),
    width: pxValue(style?.get("width")),
    height: pxValue(style?.get("height")),
    css: String(n.get("css") ?? ""),
  };
}

export function layerName(doc: Y.Doc, id: string): string {
  const n = getNode(doc, id);
  if (!n) return "?";
  return attrsOf(n)?.get("data-name") ?? String(n.get("tag") ?? "text");
}

/** Plain text content of a layer, for previews. */
export function textContent(doc: Y.Doc, id: string, max = 60): string {
  let out = "";
  const walk = (nid: string) => {
    if (out.length > max) return;
    const n = getNode(doc, nid);
    if (!n) return;
    if (n.get("type") === "text") out += String(n.get("text") ?? "");
    else {
      // Paragraphs read as lines.
      if (attrsOf(n)?.has("data-p") && out && !out.endsWith("\n")) out += "\n";
      childrenOf(n)?.forEach(walk);
    }
  };
  walk(id);
  out = out.replace(/\s+/g, " ").trim();
  return out.length > max ? `${out.slice(0, max - 1)}…` : out;
}
