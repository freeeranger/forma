/**
 * What changed in the doc, so views re-render for what they show instead of on every change.
 *
 * Each transaction is turned into topics:
 *  - `layer:<id>`  a layer's own fields (tag, attributes, styles, its children list, its text);
 *  - `structure`   layers added, removed or moved, names, visibility and locks, component and
 *                  shape markers, links, text (layer names fall back to it), pages, frame order;
 *  - `frames`      any frame's own fields (position, size, name): the minimap, the canvas;
 *  - `tokens`, `comments`, `brief`;
 *  - `any`         every change.
 * Dragging a layer only touches `layer:<id>` (and `frames` when it's a frame), so the Layers
 * panel, the pages list and the rest stay still while it moves.
 *
 * Views use `useChanges(topics)`; `layerTopics(ids)` gives a selection's layers with their
 * parents and children (what their computed styles depend on).
 */
import { useSyncExternalStore } from "react";
import type * as Y from "yjs";
import { briefOf, childrenOf, commentsOf, framesOf, getNode, nodesOf, pagesOf, parentOf, tokensOf, type YNode } from "@design/core";
import { doc } from "./doc";

/** Attributes the structure depends on (what the Layers panel, assets and pages show). */
const STRUCTURE_ATTRS =
  /^(data-name|hidden|data-locked|data-component|data-component-set|data-instance|data-variant|data-shape|data-heads|data-link|data-p)$/;

// biome-ignore lint/suspicious/noExplicitAny: any Yjs type (maps, arrays, text)
type AnyType = Y.AbstractType<any>;

const counters = new Map<string, number>();
const listeners = new Set<() => void>();
const bump = (topic: string) => counters.set(topic, (counters.get(topic) ?? 0) + 1);

const nodes = nodesOf(doc);

/** The layer (node map) a changed Yjs type belongs to, if any. */
function ownerOf(t: AnyType): YNode | null {
  let cur: AnyType | null = t;
  while (cur?.parent && cur.parent !== (nodes as unknown)) cur = cur.parent as AnyType;
  return cur && cur.parent === (nodes as unknown) ? (cur as YNode) : null;
}

doc.on("afterTransaction", (tr: Y.Transaction) => {
  if (!tr.changed.size) return;
  const topics = new Set<string>(["any"]);
  for (const [type, keys] of tr.changed) {
    if (type === (nodes as unknown)) {
      // Layers added or removed.
      topics.add("structure");
      for (const k of keys) if (k) topics.add(`layer:${k}`);
      continue;
    }
    if (type === (framesOf(doc) as unknown) || type === (pagesOf(doc) as unknown) || ownerIs(type, pagesOf(doc))) {
      topics.add("structure");
      continue;
    }
    if (type === (tokensOf(doc) as unknown)) {
      topics.add("tokens");
      continue;
    }
    if (type === (briefOf(doc) as unknown)) {
      topics.add("brief");
      continue;
    }
    if (type === (commentsOf(doc) as unknown) || ownerIs(type, commentsOf(doc))) {
      topics.add("comments");
      continue;
    }
    const n = ownerOf(type);
    if (!n) continue;
    const id = String(n.get("id"));
    topics.add(`layer:${id}`);
    if (n.get("frame") === true) topics.add("frames");
    if (n.get("type") === "text") {
      // A text node's change is its layer's change (and names can come from text).
      const parent = parentOf(n);
      if (parent) topics.add(`layer:${parent}`);
      topics.add("structure");
      continue;
    }
    // The node's own fields (tag, parent, x/y) or its children list or attributes.
    if (type === (n as unknown)) {
      if ([...keys].some((k) => k === "tag" || k === "children" || k === "parent" || k === "attrs")) topics.add("structure");
    } else if (type === (childrenOf(n) as unknown)) topics.add("structure");
    else if (type === (n.get("attrs") as unknown) && [...keys].some((k) => k && STRUCTURE_ATTRS.test(k))) topics.add("structure");
  }
  for (const t of topics) bump(t);
  for (const l of listeners) l();
});

function ownerIs(t: AnyType, root: AnyType): boolean {
  let cur: AnyType | null = t;
  while (cur) {
    if (cur === root) return true;
    cur = cur.parent as AnyType | null;
  }
  return false;
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

/** A number that changes whenever any of the topics does. */
export const changeCount = (topics: readonly string[]) => topics.reduce((sum, t) => sum + (counters.get(t) ?? 0), 0);

/** Re-render when any of these topics changes (see the top of this file). */
export function useChanges(topics: readonly string[]): number {
  return useSyncExternalStore(subscribe, () => changeCount(topics));
}

/** Topics for layers, their parents and their children: what their computed styles and the panel's values depend on. */
export function layerTopics(ids: readonly string[]): string[] {
  const out = new Set<string>();
  for (const id of ids) {
    out.add(`layer:${id}`);
    const n = getNode(doc, id);
    if (!n) continue;
    const parent = parentOf(n);
    if (parent) out.add(`layer:${parent}`);
    for (const c of childrenOf(n)?.toArray() ?? []) out.add(`layer:${c}`);
  }
  return [...out];
}

/** Listen to topics outside React (returns the unsubscribe). */
export function onChanges(topics: readonly string[], fn: () => void): () => void {
  let last = changeCount(topics);
  return subscribe(() => {
    const now = changeCount(topics);
    if (now !== last) {
      last = now;
      fn();
    }
  });
}
