/**
 * Keeps each frame's shadow DOM in sync with the doc.
 *
 * A frame is fully rendered once; after that, Yjs change events are turned
 * into small DOM patches (one element's attributes, one element's children),
 * so dragging a layer in a large frame doesn't re-render the whole frame.
 * Anything unexpected falls back to a full re-render of that frame.
 */
import type * as Y from "yjs";
import {
  frameOf, framesOf, frameShadowHTML, isSafeAttribute, tokensOf, frameStyleText, getNode, nodesOf, reader, serialize, serializeStyle,
  type StyleEntry, type YNode,
} from "@design/core";
import { doc } from "../doc";
import { useEditor } from "../state";

const hosts = new Map<string, HTMLElement>();

/** Editor-only styles inside frames (never saved or exported). */
const EDITOR_FRAME_CSS = `<style data-editor>
.design-dragging { opacity: 0.35 !important; }
[contenteditable] { outline: none; cursor: text; caret-color: #0969da; user-select: text; -webkit-user-select: text; }
</style>`;
/** The node instance each host last rendered, to detect frames replaced wholesale (reload from disk, a draw that replaces it). */
const renderedNode = new Map<string, YNode>();

export function frameHosts(): IterableIterator<HTMLElement> {
  return hosts.values();
}
export function hostOf(frameId: string): HTMLElement | undefined {
  return hosts.get(frameId);
}

/** Designs are pictures of pages: links and forms inside frames must never navigate the editor. */
const inertRoots = new WeakSet<ShadowRoot>();
function inert(root: ShadowRoot) {
  if (inertRoots.has(root)) return;
  inertRoots.add(root);
  root.addEventListener("click", (e) => {
    if ((e.target as Element | null)?.closest?.("a[href], button, input, label, summary, select")) e.preventDefault();
  });
  root.addEventListener("submit", (e) => e.preventDefault());
}

export function attachFrame(frameId: string, host: HTMLElement) {
  hosts.set(frameId, host);
  inert(host.shadowRoot ?? host.attachShadow({ mode: "open" }));
  renderFrame(frameId);
}

export function detachFrame(frameId: string, host: HTMLElement) {
  if (hosts.get(frameId) === host) {
    hosts.delete(frameId);
    renderedNode.delete(frameId);
  }
}

function renderFrame(frameId: string) {
  const host = hosts.get(frameId);
  if (!host || !getNode(doc, frameId)) return;
  const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
  root.innerHTML = EDITOR_FRAME_CSS + frameShadowHTML(doc, frameId);
  renderedNode.set(frameId, getNode(doc, frameId)!);
  restoreEditing();
}

export function elementFor(id: string): HTMLElement | null {
  const frameId = frameOf(doc, id);
  const host = frameId ? hosts.get(frameId) : undefined;
  return (host?.shadowRoot?.querySelector(`[data-id="${CSS.escape(id)}"]`) as HTMLElement | null) ?? null;
}

// Attributes the editor adds while editing text; patches must leave them alone.
const EDITOR_ATTRS = new Set(["contenteditable", "spellcheck"]);

function syncAttributes(el: Element, id: string, n: YNode) {
  const want = new Map<string, string>([["data-id", id]]);
  if (n.get("frame") === true) want.set("data-frame", "");
  for (const [k, v] of (n.get("attrs") as Y.Map<string>).entries()) if (isSafeAttribute(k, v)) want.set(k, v);
  const style = serializeStyle([...(n.get("style") as Y.Map<string>).entries()] as StyleEntry[]);
  if (style) want.set("style", style);
  for (const a of [...el.attributes]) {
    if (!want.has(a.name) && !EDITOR_ATTRS.has(a.name)) el.removeAttribute(a.name);
  }
  for (const [k, v] of want) if (el.getAttribute(k) !== v) el.setAttribute(k, v);
}

function childrenHTML(id: string): string {
  const read = reader(doc);
  return (read(id)?.children ?? []).map((c) => serialize(read, c, { pretty: false })).join("");
}

type Dirty = { attrs: Set<string>; children: Set<string>; outer: Set<string>; css: Set<string> };

function applyPatches(d: Dirty) {
  const failed = new Set<string>();
  const frameFor = (id: string) => frameOf(doc, id);
  const editing = useEditor.getState().editing;

  const patch = (ids: Set<string>, fn: (el: Element, id: string, n: YNode) => void) => {
    for (const id of ids) {
      const n = getNode(doc, id);
      const frameId = n && frameFor(id);
      if (!n || !frameId || !hosts.has(frameId) || failed.has(frameId)) continue;
      const el = elementFor(id);
      if (!el) {
        failed.add(frameId);
        continue;
      }
      try {
        fn(el, id, n);
      } catch {
        failed.add(frameId);
      }
    }
  };

  for (const frameId of d.css) {
    const style = hosts.get(frameId)?.shadowRoot?.querySelector("style:not([data-editor])");
    if (style) style.textContent = frameStyleText(doc, frameId);
    else failed.add(frameId);
  }
  // Outer replacements cover their own attributes and children.
  patch(d.outer, (el, id) => {
    el.outerHTML = serialize(reader(doc), id, { pretty: false });
  });
  for (const id of d.outer) {
    d.children.delete(id);
    d.attrs.delete(id);
  }
  patch(d.children, (el, id) => {
    if (id === editing) return; // don't fight the caret
    el.innerHTML = childrenHTML(id);
  });
  patch(d.attrs, syncAttributes);
  for (const frameId of failed) renderFrame(frameId);
}

/** Map Yjs events to the smallest DOM updates. */
nodesOf(doc).observeDeep((events) => {
  const d: Dirty = { attrs: new Set(), children: new Set(), outer: new Set(), css: new Set() };
  const nodes = nodesOf(doc);
  for (const e of events) {
    const t = e.target as Y.AbstractType<unknown>;
    if (t === nodes) continue; // node added/removed: covered by the parent's children change
    if (t.parent === nodes) {
      // A node's own fields changed.
      const n = t as YNode;
      const id = String(n.get("id"));
      for (const key of (e as Y.YMapEvent<unknown>).keysChanged) {
        if (key === "text") {
          const parent = n.get("parent") as string | null;
          if (parent) d.children.add(parent);
        } else if (key === "tag" || key === "attrs" || key === "style" || key === "children") d.outer.add(id);
        else if (key === "css") {
          const f = frameOf(doc, id);
          if (f) d.css.add(f);
        }
        // x / y / parent: positions are handled by React, structure by children events.
      }
      continue;
    }
    const owner = t.parent as YNode | null;
    if (owner?.parent !== nodes) continue;
    const id = String(owner.get("id"));
    if (owner.get("children") === t) d.children.add(id);
    else d.attrs.add(id);
  }
  // Frames that were just added get a full render when their host mounts.
  if (d.attrs.size || d.children.size || d.outer.size || d.css.size) applyPatches(d);
});

// Tokens live in every frame's style: refresh them all when tokens.css changes.
tokensOf(doc).observe(() => {
  for (const [frameId, host] of hosts) {
    const style = host.shadowRoot?.querySelector("style:not([data-editor])");
    if (style) style.textContent = frameStyleText(doc, frameId);
  }
});

framesOf(doc).observe(() => {
  for (const [frameId] of hosts) if (getNode(doc, frameId) !== renderedNode.get(frameId)) renderFrame(frameId);
});

/** After a full render, the element being edited is new: put it back into edit mode. */
let restoreEditing = () => {};
export function onFullRender(fn: () => void) {
  restoreEditing = fn;
}
