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
  frameOf,
  framesOf,
  frameShadowHTML,
  isFrame,
  isSafeAttribute,
  tokensOf,
  frameStyleText,
  getNode,
  nodesOf,
  reader,
  serialize,
  serializeStyle,
  type StyleEntry,
  type YNode,
} from "@design/core";
import { doc } from "../state/doc";
import { useEditor } from "../state/store";
import { previewWidth, statePart } from "../state/styleTarget";

const hosts = new Map<string, HTMLElement>();
/** Each host's frame, for change records (a frame's host can be swapped by React). */
const frameOfHost = new WeakMap<Node, string>();
/**
 * Elements looked up before, while they're still the layer's (the overlay and gestures ask for the same
 * layers over and over). Emptied whenever elements are replaced, so it never keeps removed ones alive.
 */
const found = new Map<string, HTMLElement>();

/** Editor-only styles inside frames (never saved or exported). */
const EDITOR_FRAME_CSS = `<style data-editor>
.design-dragging { opacity: 0.35 !important; }
[contenteditable] { outline: none; cursor: text; caret-color: #0969da; user-select: text; -webkit-user-select: text; }
:host([data-outlines]) [data-id], :host([data-outlines]) [data-id]::before, :host([data-outlines]) [data-id]::after {
  background: transparent !important; border-color: transparent !important; box-shadow: none !important; text-shadow: none !important;
  filter: none !important; backdrop-filter: none !important; opacity: 1 !important; color: var(--outline-ink) !important;
  -webkit-text-fill-color: var(--outline-ink) !important;
}
:host([data-outlines]) [data-id] { outline: 1px solid var(--outline-ink) !important; outline-offset: -1px !important; }
:host([data-outlines]) svg[data-id] *, :host([data-outlines]) svg [data-id] { fill: none !important; stroke: var(--outline-ink) !important; stroke-width: 1px !important; vector-effect: non-scaling-stroke; }
:host([data-outlines]) img, :host([data-outlines]) video { opacity: 0.15 !important; }
</style>`;
/** The node instance each host last rendered, to detect frames replaced wholesale (reload from disk, a draw that replaces it). */
const renderedNode = new Map<string, YNode>();

export function frameHosts(): IterableIterator<HTMLElement> {
  return hosts.values();
}
export function hostOf(frameId: string): HTMLElement | undefined {
  return hosts.get(frameId);
}
/** The frame a host shows. */
export const frameIdOfHost = (host: Element): string | undefined => frameOfHost.get(host);

// ---------- frame changes ----------
// Anything that can move or resize what's drawn in a frame: its DOM changing (patches, renders, text being
// typed, the editor's own marks), its host moving, images and fonts loading, CSS animations running.
// The overlay, the frames' geometry and culling listen instead of measuring every frame.

const changeListeners = new Set<(frameId: string | null) => void>();
/** Called (in a microtask or an event) when what a frame draws may have moved or resized; null: any frame. */
export function onFrameChange(fn: (frameId: string | null) => void): () => void {
  changeListeners.add(fn);
  return () => {
    changeListeners.delete(fn);
  };
}
function changed(frameId: string | null) {
  for (const fn of changeListeners) fn(frameId);
}
const frameOfNode = (n: Node): string | undefined => {
  const root = n.getRootNode();
  return frameOfHost.get(root instanceof ShadowRoot ? root.host : n);
};
const mutations = new MutationObserver((records) => {
  const ids = new Set<string>();
  for (const r of records) {
    const id = frameOfNode(r.target);
    if (id) ids.add(id);
  }
  for (const id of ids) changed(id);
});
if (typeof document !== "undefined") document.fonts?.addEventListener("loadingdone", () => changed(null));

/** Frames with CSS animations or transitions that may be running (checked again with getAnimations()). */
const animating = new Set<string>();
/** Frames whose animations or transitions are running now: what they draw moves without changes to tell. */
export function animatingFrames(): string[] {
  for (const id of animating) {
    const root = hosts.get(id)?.shadowRoot;
    if (!root?.getAnimations().some((a) => a.playState === "running")) animating.delete(id);
  }
  return [...animating];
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
  // Loads and animations don't bubble out of the shadow root: listen while they pass through it (capture).
  const loaded = () => {
    const id = frameOfHost.get(root.host);
    if (id) changed(id);
  };
  root.addEventListener("load", loaded, true);
  root.addEventListener("error", loaded, true);
  const started = () => {
    const id = frameOfHost.get(root.host);
    if (!id) return;
    animating.add(id);
    changed(id);
  };
  for (const type of ["transitionrun", "animationstart"]) root.addEventListener(type, started, true);
  for (const type of ["transitionend", "transitioncancel", "animationend", "animationcancel"]) root.addEventListener(type, loaded, true);
  mutations.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
  // The host's place and width (React's style); not the culling marks (canvas/culling.ts).
  mutations.observe(root.host, { attributes: true, attributeFilter: ["style"] });
}

const attachListeners = new Set<(frameId: string, host: HTMLElement | null) => void>();
/** Called when a frame's host is attached (and has rendered) or detached (host null). */
export function onFrameHost(fn: (frameId: string, host: HTMLElement | null) => void): () => void {
  attachListeners.add(fn);
  return () => {
    attachListeners.delete(fn);
  };
}

/** Outline view (Mod+Y): each frame host carries data-outlines, which its editor styles draw. */
const markOutlines = (host: HTMLElement) => host.toggleAttribute("data-outlines", useEditor.getState().outlines);
useEditor.subscribe((s, p) => {
  if (s.outlines === p.outlines) return;
  for (const host of hosts.values()) markOutlines(host);
});

export function attachFrame(frameId: string, host: HTMLElement) {
  hosts.set(frameId, host);
  markOutlines(host);
  frameOfHost.set(host, frameId);
  inert(host.shadowRoot ?? host.attachShadow({ mode: "open" }));
  renderFrame(frameId);
  for (const fn of attachListeners) fn(frameId, host);
}

export function detachFrame(frameId: string, host: HTMLElement) {
  if (hosts.get(frameId) === host) {
    hosts.delete(frameId);
    renderedNode.delete(frameId);
    animating.delete(frameId);
    for (const fn of attachListeners) fn(frameId, null);
  }
}

/** The width each frame is drawn at, when a breakpoint preview changes it. */
const drawnWidth = new Map<string, number | undefined>();
const styleText = (frameId: string) => frameStyleText(doc, frameId, { width: drawnWidth.get(frameId) });
function refreshStyle(frameId: string): boolean {
  const style = hosts.get(frameId)?.shadowRoot?.querySelector("style:not([data-editor])");
  if (!style) return false;
  const text = styleText(frameId);
  if (style.textContent !== text) style.textContent = text;
  return true;
}

function renderFrame(frameId: string) {
  const host = hosts.get(frameId);
  if (!host || !getNode(doc, frameId)) return;
  const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
  drawnWidth.set(frameId, previewWidth(frameId));
  root.innerHTML = EDITOR_FRAME_CSS + frameShadowHTML(doc, frameId, { width: drawnWidth.get(frameId) });
  found.clear();
  renderedNode.set(frameId, getNode(doc, frameId)!);
  markStates();
  restoreEditing();
}

/** A layer's element on the canvas (null when its frame isn't on this page). */
export function elementFor(id: string): HTMLElement | null {
  const known = found.get(id);
  if (known?.isConnected && known.getAttribute("data-id") === id) return known;
  const frameId = frameOf(doc, id);
  const host = frameId ? hosts.get(frameId) : undefined;
  const el = (host?.shadowRoot?.querySelector(`[data-id="${CSS.escape(id)}"]`) as HTMLElement | null) ?? null;
  if (el) found.set(id, el);
  else found.delete(id);
  return el;
}

// Attributes the editor adds (editing text, previewing a state); patches must leave them alone.
const EDITOR_ATTRS = new Set(["contenteditable", "spellcheck", "data-show-state"]);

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

  for (const frameId of d.css) if (!refreshStyle(frameId)) failed.add(frameId);
  // Replaced elements leave the lookup cache (after looking them up for the patches themselves).
  const replacing = d.outer.size > 0 || d.children.size > 0;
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
  if (replacing) found.clear();
  for (const frameId of failed) renderFrame(frameId);
  if (d.outer.size || d.children.size) markStates();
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
        } else if (key === "tag" || key === "attrs" || key === "style" || key === "children") {
          d.outer.add(id);
          // Pasted or replaced layers can bring breakpoint and state styles with them.
          const f = frameOf(doc, id);
          if (f) d.css.add(f);
        } else if (key === "css") {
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
    if (owner.get("children") === t) {
      d.children.add(id);
      const f = frameOf(doc, id);
      if (f) d.css.add(f); // new layers may have breakpoint and state styles
    } else {
      d.attrs.add(id);
      // A frame's own size is in its style too: the host's container rule (:host { width }) follows it.
      if (isFrame(owner)) d.css.add(id);
      // Breakpoint and state styles live in data-style-* attributes and render as frame CSS.
      if (owner.get("attrs") === t && [...(e as Y.YMapEvent<unknown>).keysChanged].some((k) => k.startsWith("data-style-"))) {
        const f = frameOf(doc, id);
        if (f) d.css.add(f);
      }
    }
  }
  // Frames that were just added get a full render when their host mounts.
  if (d.attrs.size || d.children.size || d.outer.size || d.css.size) applyPatches(d);
});

// Tokens live in every frame's style: refresh them all when tokens.css changes.
tokensOf(doc).observe(() => {
  for (const [frameId] of hosts) refreshStyle(frameId);
});

/**
 * Breakpoint preview: the frame being edited at a breakpoint is drawn at its width.
 * State preview: the selected layers show the state being edited (data-show-state).
 */
let marked: Element[] = [];
function markStates() {
  const { styleTarget, selection } = useEditor.getState();
  for (const el of marked) el.removeAttribute("data-show-state");
  marked = [];
  const state = statePart(styleTarget);
  if (!state) return;
  for (const id of selection) {
    const el = elementFor(id);
    if (!el) continue;
    el.setAttribute("data-show-state", state);
    marked.push(el);
  }
}
useEditor.subscribe((s, prev) => {
  if (s.styleTarget === prev.styleTarget && s.breakpointFrame === prev.breakpointFrame && s.selection === prev.selection) return;
  if (s.styleTarget !== prev.styleTarget || s.breakpointFrame !== prev.breakpointFrame) {
    for (const [frameId] of hosts) {
      const w = previewWidth(frameId);
      if (drawnWidth.get(frameId) === w) continue;
      drawnWidth.set(frameId, w);
      refreshStyle(frameId);
    }
  }
  markStates();
});

framesOf(doc).observe(() => {
  for (const [frameId] of hosts) if (getNode(doc, frameId) !== renderedNode.get(frameId)) renderFrame(frameId);
});

/** After a full render, the element being edited is new: put it back into edit mode. */
let restoreEditing = () => {};
export function onFullRender(fn: () => void) {
  restoreEditing = fn;
}
