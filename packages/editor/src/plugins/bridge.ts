/**
 * The plugin API. A plugin's iframe sends
 *   { source: "design-plugin", id, method, params }
 * and gets back { source: "design", id, result } or { …, error }. The editor also
 * sends { source: "design", event: "selectionchange" | "documentchange" }.
 * Edits run as your own (undoable) changes; view-only editors can only read.
 */
import {
  attrsOf,
  childrenOf,
  createFrame,
  createInstance,
  deleteNodes,
  getNode,
  insertHTML,
  isFrame,
  layerName,
  listComponents,
  outline,
  parseTokens,
  reader,
  replaceNode,
  serialize,
  setAttributes,
  setStyles,
  setText,
  setToken,
  styleOf,
  tokensCss,
  type CreateFrameInput,
} from "@design/core";
import { elementFor } from "../canvas/renderer";
import { doc, LOCAL, undoManager } from "../state/doc";
import { canEdit, useEditor } from "../state/store";

type Params = Record<string, unknown>;
const str = (v: unknown, name: string) => {
  if (typeof v !== "string") throw new Error(`${name} must be a string.`);
  return v;
};
const strs = (v: unknown, name: string) => {
  if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) throw new Error(`${name} must be an array of strings.`);
  return v as string[];
};
const record = (v: unknown, name: string) => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error(`${name} must be an object.`);
  return v as Record<string, string | null>;
};

function nodeInfo(id: string) {
  const n = getNode(doc, id);
  if (!n) throw new Error(`Unknown layer "${id}".`);
  if (n.get("type") === "text") return { id, type: "text", text: String(n.get("text") ?? "") };
  return {
    id,
    type: "element",
    tag: String(n.get("tag")),
    name: layerName(doc, id),
    frame: isFrame(n),
    attributes: Object.fromEntries(attrsOf(n)?.entries() ?? []),
    style: Object.fromEntries(styleOf(n)?.entries() ?? []),
    children: childrenOf(n)?.toArray() ?? [],
  };
}

const READ: Record<string, (p: Params) => unknown> = {
  getSelection: () => useEditor.getState().selection,
  getPage: () => useEditor.getState().page,
  getNode: (p) => nodeInfo(str(p.id, "id")),
  getOutline: (p) => outline(doc, typeof p.id === "string" ? p.id : undefined),
  readHTML: (p) => serialize(reader(doc), str(p.id, "id")),
  /** Rendered (computed) CSS values, e.g. ["color", "background-color", "font-size"]. */
  getRendered: (p) => {
    const el = elementFor(str(p.id, "id"));
    if (!el) throw new Error("That layer isn't on screen (another page?).");
    const cs = getComputedStyle(el);
    return Object.fromEntries(strs(p.properties, "properties").map((k) => [k, cs.getPropertyValue(k)]));
  },
  getParent: (p) => (getNode(doc, str(p.id, "id"))?.get("parent") as string | null) ?? null,
  getTokens: () => parseTokens(tokensCss(doc)).map(({ name, value, kind }) => ({ name, value, kind })),
  listComponents: () => listComponents(doc),
};

const WRITE: Record<string, (p: Params) => unknown> = {
  setSelection: (p) => useEditor.getState().select(strs(p.ids, "ids")),
  setStyles: (p) => setStyles(doc, strs(p.ids, "ids"), record(p.styles, "styles"), LOCAL).ids,
  setText: (p) => setText(doc, str(p.id, "id"), str(p.text, "text"), LOCAL).ids,
  setAttributes: (p) => setAttributes(doc, str(p.id, "id"), record(p.attributes, "attributes"), LOCAL).ids,
  insertHTML: (p) =>
    insertHTML(doc, str(p.parentId, "parentId"), str(p.html, "html"), typeof p.index === "number" ? p.index : undefined, LOCAL).ids,
  replaceNode: (p) => replaceNode(doc, str(p.id, "id"), str(p.html, "html"), LOCAL).ids,
  deleteNodes: (p) => deleteNodes(doc, strs(p.ids, "ids"), LOCAL).ids,
  createFrame: (p) =>
    createFrame(doc, { ...(record(p, "input") as unknown as CreateFrameInput), page: useEditor.getState().page ?? undefined }, LOCAL).ids,
  setToken: (p) => setToken(doc, str(p.name, "name"), str(p.value, "value"), LOCAL),
  createInstance: (p) =>
    createInstance(
      doc,
      str(p.componentId, "componentId"),
      str(p.parentId, "parentId"),
      typeof p.index === "number" ? p.index : undefined,
      LOCAL,
    ).ids,
};

const UI: Record<string, (p: Params, host: PluginHost) => unknown> = {
  notify: (p) => useEditor.getState().notify(str(p.text, "text").slice(0, 300)),
  resize: (p, host) => host.resize(Number(p.width) || 320, Number(p.height) || 400),
  close: (_p, host) => host.close(),
};

export type PluginHost = { resize: (w: number, h: number) => void; close: () => void };

/** Answer one message from a plugin frame. */
export function handlePluginMessage(win: Window, data: unknown, host: PluginHost) {
  const msg = data as { source?: string; id?: unknown; method?: unknown; params?: unknown };
  if (msg?.source !== "design-plugin" || typeof msg.method !== "string") return;
  const reply = (body: object) => win.postMessage({ source: "design", id: msg.id, ...body }, "*");
  const params = (msg.params && typeof msg.params === "object" ? msg.params : {}) as Params;
  try {
    let result: unknown;
    if (msg.method in READ) result = READ[msg.method](params);
    else if (msg.method in UI) result = UI[msg.method](params, host);
    else if (msg.method in WRITE) {
      if (!canEdit()) throw new Error("This file is view-only.");
      result = WRITE[msg.method](params);
      undoManager.stopCapturing(); // each plugin call is one undo step
    } else throw new Error(`Unknown method "${msg.method}".`);
    reply({ result: result === undefined ? null : JSON.parse(JSON.stringify(result)) });
  } catch (e) {
    reply({ error: (e as Error).message });
  }
}
