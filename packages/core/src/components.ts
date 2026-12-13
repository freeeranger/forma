/**
 * Components and instances, in plain HTML:
 *
 *   <div data-component data-name="Button">…</div>          main component
 *   <div data-instance="n1a2b3">                             instance of it
 *     <span data-ref="n4c5d6">Buy now</span>                 copy of main node n4c5d6
 *   </div>
 *
 * Overrides are implicit: any value in an instance that differs from its
 * main is an override. When a main changes, ComponentSync compares the new
 * main with its previous snapshot and applies each change to every instance
 * that still had the old value (a three-way merge), so overrides survive.
 *
 * A "direct" instance is a data-instance root with no instance above it.
 * Inside an instance, data-ref always points into the main of the nearest
 * direct instance root, so nested instances update through their parent.
 *
 * Variants (see variants.ts) are mains grouped in a data-component-set
 * container; an instance of the set is an instance of one of its mains.
 */
import type * as Y from "yjs";
import { attrsOf, childrenOf, frameOf, getNode, isFrame, nodesOf, parentOf, requireNode, styleOf, type YNode } from "./doc";
import type { ParsedElement, ParsedNode } from "./html";
import { deleteSubtree, insertParsed, type OpResult } from "./ops";

export const COMPONENT_ATTR = "data-component";
export const INSTANCE_ATTR = "data-instance";
export const REF_ATTR = "data-ref";
/** A container whose child mains are the variants of one component (variants.ts). */
export const SET_ATTR = "data-component-set";
/** A variant main's property values: "Size=Large, State=Hover". */
export const VARIANT_ATTR = "data-variant";
/** Attributes that describe component structure and are never copied or merged. */
const STRUCTURAL = new Set([COMPONENT_ATTR, INSTANCE_ATTR, REF_ATTR]);
/** Root styles that place an instance in its parent; reset keeps them. */
const PLACEMENT =
  /^(position|left|top|right|bottom|inset|margin.*|flex|flex-grow|flex-shrink|flex-basis|align-self|justify-self|order|grid-.*|z-index)$/;

const attr = (doc: Y.Doc, id: string, name: string) => {
  const n = getNode(doc, id);
  return n && n.get("type") === "element" ? attrsOf(n)?.get(name) : undefined;
};
export const isComponent = (doc: Y.Doc, id: string) => attr(doc, id, COMPONENT_ATTR) !== undefined;
export const instanceMain = (doc: Y.Doc, id: string) => attr(doc, id, INSTANCE_ATTR);
export const refOf = (doc: Y.Doc, id: string) => attr(doc, id, REF_ATTR);
export const isComponentSet = (doc: Y.Doc, id: string) => attr(doc, id, SET_ATTR) !== undefined;

/** The set a main belongs to: its parent, when that's a component set. */
export function setOfMain(doc: Y.Doc, mainId: string): string | undefined {
  const n = getNode(doc, mainId);
  const p = n && isComponent(doc, mainId) ? parentOf(n) : null;
  return p && isComponentSet(doc, p) ? p : undefined;
}

/** A set's variants (its child mains), in order; the first is the default. */
export function variantsOf(doc: Y.Doc, setId: string): string[] {
  const n = getNode(doc, setId);
  return n && isComponentSet(doc, setId) ? (childrenOf(n)?.toArray() ?? []).filter((c) => isComponent(doc, c)) : [];
}

/** The main to instance for `id`: itself, or a set's default variant. */
export const resolveMain = (doc: Y.Doc, id: string) => (isComponentSet(doc, id) ? (variantsOf(doc, id)[0] ?? id) : id);

/** The nearest instance root at or above `id` (or undefined). */
export function instanceRootOf(doc: Y.Doc, id: string): string | undefined {
  let cur: string | null = id;
  let found: string | undefined;
  for (let guard = 0; cur && guard < 10_000; guard++) {
    if (instanceMain(doc, cur) !== undefined) found = cur;
    const n = getNode(doc, cur);
    if (!n || isFrame(n)) break;
    cur = parentOf(n);
  }
  return found;
}

/** An instance root with no instance around it: synced straight from its main. */
export function isDirectInstance(doc: Y.Doc, id: string): boolean {
  if (instanceMain(doc, id) === undefined) return false;
  const n = getNode(doc, id);
  const p = n ? parentOf(n) : null;
  return !p || instanceRootOf(doc, p) === undefined;
}

/** The main component layer at or above `id`. */
export function componentRootOf(doc: Y.Doc, id: string): string | undefined {
  let cur: string | null = id;
  for (let guard = 0; cur && guard < 10_000; guard++) {
    if (isComponent(doc, cur)) return cur;
    const n = getNode(doc, cur);
    if (!n || isFrame(n)) break;
    cur = parentOf(n);
  }
  return undefined;
}

export type ComponentInfo = { id: string; name: string; frame: string | undefined; instances: number; set?: string };

export function listComponents(doc: Y.Doc): ComponentInfo[] {
  const out: ComponentInfo[] = [];
  const counts = new Map<string, number>();
  for (const [id, n] of nodesOf(doc).entries()) {
    const main = n.get("type") === "element" ? attrsOf(n)?.get(INSTANCE_ATTR) : undefined;
    if (main && isDirectInstance(doc, id)) counts.set(main, (counts.get(main) ?? 0) + 1);
  }
  for (const [id, n] of nodesOf(doc).entries()) {
    if (n.get("type") !== "element" || !attrsOf(n)?.has(COMPONENT_ATTR)) continue;
    const set = setOfMain(doc, id);
    out.push({
      id,
      name: attrsOf(n)?.get("data-name") ?? "Component",
      frame: frameOf(doc, id),
      instances: counts.get(id) ?? 0,
      ...(set ? { set } : {}),
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export function directInstancesOf(doc: Y.Doc, mainId: string): string[] {
  const out: string[] = [];
  for (const [id, n] of nodesOf(doc).entries()) {
    if (n.get("type") === "element" && attrsOf(n)?.get(INSTANCE_ATTR) === mainId && isDirectInstance(doc, id)) out.push(id);
  }
  return out;
}

/** Turn a layer into a main component. */
export function createComponent(doc: Y.Doc, id: string, origin: unknown, name?: string): OpResult {
  const n = requireNode(doc, id);
  if (n.get("type") !== "element") throw new Error(`"${id}" is a text node.`);
  if (isComponent(doc, id)) throw new Error("This layer is already a component.");
  if (instanceRootOf(doc, id)) throw new Error("Layers inside an instance can't become components. Detach the instance first.");
  const p = parentOf(n);
  if (p && componentRootOf(doc, p)) throw new Error("Components can't be nested inside other components; use an instance instead.");
  for (const d of descendants(doc, id)) {
    if (isComponent(doc, d)) throw new Error("This layer contains a component. Components can't be nested.");
  }
  doc.transact(() => {
    const attrs = attrsOf(n)!;
    attrs.set(COMPONENT_ATTR, "");
    if (name) attrs.set("data-name", name);
    else if (!attrs.has("data-name")) attrs.set("data-name", isFrame(n) ? "Component" : String(n.get("tag")));
  }, origin);
  return { ids: [id], warnings: [] };
}

function descendants(doc: Y.Doc, id: string): string[] {
  const out: string[] = [];
  const walk = (nid: string) => {
    for (const c of childrenOf(getNode(doc, nid)!)?.toArray() ?? []) {
      if (getNode(doc, c)?.get("type") !== "element") continue;
      out.push(c);
      walk(c);
    }
  };
  walk(id);
  return out;
}

/** Parsed copy of a main's subtree, with data-ref pointing at each source node. */
function copyOf(doc: Y.Doc, srcId: string, root: boolean): ParsedNode {
  const n = requireNode(doc, srcId);
  if (n.get("type") === "text") return { type: "text", text: String(n.get("text") ?? "") };
  const attrs: [string, string][] = [];
  const set = root ? setOfMain(doc, srcId) : undefined;
  for (const [k, v] of attrsOf(n)?.entries() ?? []) {
    if (k === COMPONENT_ATTR || k === REF_ATTR) continue;
    if (root && (k === INSTANCE_ATTR || k === VARIANT_ATTR)) continue;
    // A variant's name is its values ("Size=Large"); its instances are named after the set.
    attrs.push([k, set && k === "data-name" ? (attrsOf(getNode(doc, set)!)?.get("data-name") ?? v) : v]);
  }
  if (set && !attrs.some(([k]) => k === "data-name"))
    attrs.push(["data-name", attrsOf(getNode(doc, set)!)?.get("data-name") ?? "Component"]);
  if (root) attrs.unshift([INSTANCE_ATTR, srcId]);
  else attrs.unshift([REF_ATTR, srcId]);
  return {
    type: "element",
    tag: String(n.get("tag")),
    attrs,
    style: [...(styleOf(n)?.entries() ?? [])],
    children: (childrenOf(n)?.toArray() ?? []).map((c) => copyOf(doc, c, false)),
  };
}

/** A fresh instance of a main as parsed HTML (data-instance on the root, data-ref on every copied layer). */
export const instanceCopy = (doc: Y.Doc, mainId: string) => copyOf(doc, mainId, true) as ParsedElement;

export type InstanceOptions = {
  /** Root style changes, e.g. to drop the main's absolute position. */
  style?: Record<string, string | null>;
};

/** Insert an instance of a main component (or of a set: its default variant) into `parentId` at `index` (default: end). */
export function createInstance(
  doc: Y.Doc,
  mainOrSet: string,
  parentId: string,
  index: number | undefined,
  origin: unknown,
  opts: InstanceOptions = {},
): OpResult {
  const mainId = resolveMain(doc, mainOrSet);
  if (!isComponent(doc, mainId)) throw new Error(`"${mainId}" is not a component. Call components to see them.`);
  const parent = requireNode(doc, parentId);
  if (parent.get("type") !== "element") throw new Error("Instances go inside an element.");
  if (instanceRootOf(doc, parentId)) {
    throw new Error("Instances can't go inside another instance. Add it to the main component, or detach the instance first.");
  }
  if (wouldNest(doc, parentId, mainId))
    throw new Error("A component can't contain an instance of itself (directly or through other components).");
  const copy = copyOf(doc, mainId, true) as ParsedElement;
  for (const [k, v] of Object.entries(opts.style ?? {})) {
    copy.style = copy.style.filter(([p]) => p !== k);
    if (v !== null) copy.style.push([k, v]);
  }
  let id = "";
  doc.transact(() => {
    id = insertParsed(doc, copy, parentId);
    const kids = childrenOf(parent)!;
    kids.insert(index === undefined ? kids.length : Math.max(0, Math.min(index, kids.length)), [id]);
  }, origin);
  return { ids: [id], warnings: [] };
}

/** Turn an instance back into ordinary layers. */
export function detachInstance(doc: Y.Doc, id: string, origin: unknown): OpResult {
  if (instanceMain(doc, id) === undefined) throw new Error(`"${id}" is not an instance.`);
  doc.transact(() => {
    attrsOf(requireNode(doc, id))!.delete(INSTANCE_ATTR);
    const walk = (nid: string) => {
      for (const c of childrenOf(getNode(doc, nid)!)?.toArray() ?? []) {
        const cn = getNode(doc, c);
        if (cn?.get("type") !== "element") continue;
        // A nested instance stays an instance: re-point its refs at its own main (and leave its layers to that).
        if (instanceMain(doc, c) !== undefined) rebaseNested(doc, c);
        else {
          attrsOf(cn)!.delete(REF_ATTR);
          walk(c);
        }
      }
    };
    walk(id);
  }, origin);
  return { ids: [id], warnings: [] };
}

/**
 * A nested instance inside a detached instance becomes a direct instance.
 * Its descendants' refs pointed into the outer main, at nodes that are
 * themselves copies of its own main: follow those to the real sources.
 */
function rebaseNested(doc: Y.Doc, rootId: string) {
  const root = getNode(doc, rootId)!;
  attrsOf(root)!.delete(REF_ATTR);
  const walk = (nid: string) => {
    for (const c of childrenOf(getNode(doc, nid)!)?.toArray() ?? []) {
      const cn = getNode(doc, c);
      if (cn?.get("type") !== "element") continue;
      const outerRef = attrsOf(cn)!.get(REF_ATTR);
      const realRef = outerRef ? refOf(doc, outerRef) : undefined;
      if (realRef) attrsOf(cn)!.set(REF_ATTR, realRef);
      else attrsOf(cn)!.delete(REF_ATTR);
      walk(c);
    }
  };
  walk(rootId);
}

/** Drop every override: the instance matches its main again (placement is kept). */
export function resetInstance(doc: Y.Doc, id: string, origin: unknown): OpResult {
  const mainId = instanceMain(doc, id);
  if (mainId === undefined) throw new Error(`"${id}" is not an instance.`);
  if (!isDirectInstance(doc, id)) throw new Error("This instance is part of another instance: reset that one instead.");
  if (!isComponent(doc, mainId)) throw new Error("The main component no longer exists; detach the instance instead.");
  const n = requireNode(doc, id);
  const fresh = copyOf(doc, mainId, true) as ParsedElement;
  doc.transact(() => {
    const attrs = attrsOf(n)!;
    for (const k of [...attrs.keys()]) if (!STRUCTURAL.has(k)) attrs.delete(k);
    for (const [k, v] of fresh.attrs) if (!STRUCTURAL.has(k)) attrs.set(k, v);
    const style = styleOf(n)!;
    for (const k of [...style.keys()]) if (!PLACEMENT.test(k)) style.delete(k);
    for (const [k, v] of fresh.style) if (!PLACEMENT.test(k)) style.set(k, v);
    if (n.get("tag") !== fresh.tag) n.set("tag", fresh.tag);
    const kids = childrenOf(n)!;
    for (const c of kids.toArray()) deleteSubtree(doc, c);
    kids.delete(0, kids.length);
    kids.push(fresh.children.map((c) => insertParsed(doc, c, id)));
  }, origin);
  return { ids: [id], warnings: [] };
}

/** Mains whose instances appear (at any depth, through other mains) inside `mainId`. */
export function reachableMains(doc: Y.Doc, mainId: string): Set<string> {
  const seen = new Set<string>();
  const visit = (m: string) => {
    for (const d of descendants(doc, m)) {
      const inner = instanceMain(doc, d);
      if (inner && !seen.has(inner) && isComponent(doc, inner)) {
        seen.add(inner);
        visit(inner);
      }
    }
  };
  if (isComponent(doc, mainId)) visit(mainId);
  return seen;
}

/** Would an instance of `mainId` inside `parentId` make some component contain itself? */
export function wouldNest(doc: Y.Doc, parentId: string, mainId: string): boolean {
  const host = componentRootOf(doc, parentId);
  return !!host && (host === mainId || reachableMains(doc, mainId).has(host));
}

// ---------- snapshots and sync ----------

type SnapKid = { ref: string } | { text: string };
type SnapNode = { tag: string; attrs: Map<string, string>; style: Map<string, string>; kids: SnapKid[] };
type Snapshot = Map<string, SnapNode>;

function snapshotOf(doc: Y.Doc, mainId: string): Snapshot {
  const snap: Snapshot = new Map();
  const walk = (id: string) => {
    const n = getNode(doc, id);
    if (n?.get("type") !== "element") return;
    const attrs = new Map([...(attrsOf(n)?.entries() ?? [])].filter(([k]) => k !== COMPONENT_ATTR));
    const kids: SnapKid[] = [];
    for (const c of childrenOf(n)?.toArray() ?? []) {
      const cn = getNode(doc, c);
      if (!cn) continue;
      if (cn.get("type") === "text") kids.push({ text: String(cn.get("text") ?? "") });
      else {
        kids.push({ ref: c });
        walk(c);
      }
    }
    snap.set(id, { tag: String(n.get("tag")), attrs, style: new Map(styleOf(n)?.entries() ?? []), kids });
  };
  walk(mainId);
  return snap;
}

const kidKey = (k: SnapKid) => ("ref" in k ? `r:${k.ref}` : `t:${k.text}`);
const sameKids = (a: SnapKid[], b: SnapKid[]) => a.length === b.length && a.every((k, i) => kidKey(k) === kidKey(b[i]));

function instanceKids(doc: Y.Doc, id: string): { kids: SnapKid[]; own: boolean } {
  const kids: SnapKid[] = [];
  let own = false;
  for (const c of childrenOf(getNode(doc, id)!)?.toArray() ?? []) {
    const cn = getNode(doc, c);
    if (!cn) continue;
    if (cn.get("type") === "text") kids.push({ text: String(cn.get("text") ?? "") });
    else {
      const r = attrsOf(cn)?.get(REF_ATTR);
      if (r) kids.push({ ref: r });
      else own = true;
    }
  }
  return { kids, own };
}

function mergeMap(target: Y.Map<string>, base: Map<string, string>, next: Map<string, string>, skip: (k: string) => boolean) {
  for (const k of new Set([...base.keys(), ...next.keys()])) {
    if (skip(k)) continue;
    const b = base.get(k);
    const v = next.get(k);
    if (b === v || target.get(k) !== b) continue; // unchanged in main, or overridden here
    if (v === undefined) target.delete(k);
    else target.set(k, v);
  }
}

/**
 * Layers of one instance being merged. Existing copies are found by
 * data-ref anywhere in the instance, so a layer the main moved to another
 * parent (e.g. grouped) keeps its overrides; removed layers are deleted
 * only at the end, once nothing reused them.
 */
type MergeCtx = { pool: Map<string, string>; trash: Set<string> };

function poolOf(doc: Y.Doc, instId: string): Map<string, string> {
  const pool = new Map<string, string>();
  for (const d of descendants(doc, instId)) {
    const r = refOf(doc, d);
    if (r && !pool.has(r)) pool.set(r, d);
  }
  return pool;
}

/** Take an existing copy of `ref` out of wherever it is in the instance, for `parentId`. */
function take(doc: Y.Doc, ctx: MergeCtx, ref: string, parentId: string): string | undefined {
  const id = ctx.pool.get(ref);
  const n = id ? getNode(doc, id) : undefined;
  if (!id || !n) return undefined;
  ctx.pool.delete(ref);
  ctx.trash.delete(id);
  const p = parentOf(n);
  const list = p ? childrenOf(getNode(doc, p)!) : undefined;
  const i = list ? list.toArray().indexOf(id) : -1;
  if (list && i >= 0) list.delete(i, 1);
  n.set("parent", parentId);
  return id;
}

/** A copy of main node `ref` under `parentId`: an existing one if the instance has it, else a fresh copy. */
function materialize(doc: Y.Doc, ctx: MergeCtx, ref: string, parentId: string): string {
  const existing = take(doc, ctx, ref, parentId);
  if (existing) return existing;
  const src = requireNode(doc, ref);
  const attrs: [string, string][] = [[REF_ATTR, ref]];
  for (const [k, v] of attrsOf(src)?.entries() ?? []) if (k !== COMPONENT_ATTR && k !== REF_ATTR) attrs.push([k, v]);
  const id = insertParsed(
    doc,
    { type: "element", tag: String(src.get("tag")), attrs, style: [...(styleOf(src)?.entries() ?? [])], children: [] },
    parentId,
  );
  const kids = childrenOf(getNode(doc, id)!)!;
  for (const c of childrenOf(src)?.toArray() ?? []) {
    const cn = getNode(doc, c);
    if (!cn) continue;
    kids.push([
      cn.get("type") === "text"
        ? insertParsed(doc, { type: "text", text: String(cn.get("text") ?? "") }, id)
        : materialize(doc, ctx, c, id),
    ]);
  }
  return id;
}

/** Apply main changes (base → next) to one instance node whose source is `srcId`. */
function mergeInto(doc: Y.Doc, ctx: MergeCtx, instId: string, srcId: string, base: Snapshot, next: Snapshot) {
  const b = base.get(srcId);
  const nx = next.get(srcId);
  const n = getNode(doc, instId);
  if (!b || !nx || !n) return;
  if (b.tag !== nx.tag && n.get("tag") === b.tag) n.set("tag", nx.tag);
  // data-instance merges too: a nested instance switched to another variant in the main switches in its copies.
  mergeMap(attrsOf(n)!, b.attrs, nx.attrs, (k) => k === COMPONENT_ATTR || k === REF_ATTR);
  mergeMap(styleOf(n)!, b.style, nx.style, () => false);

  const children = childrenOf(n)!;
  if (!sameKids(b.kids, nx.kids)) {
    const current = instanceKids(doc, instId);
    if (!current.own && sameKids(current.kids, b.kids)) {
      // Structure not overridden here: take the main's, reusing existing copies.
      const direct = new Map<string, string>();
      for (const c of children.toArray()) {
        const r = refOf(doc, c);
        if (r) direct.set(r, c);
      }
      const order: string[] = [];
      for (const k of nx.kids) {
        if (!("ref" in k)) order.push(insertParsed(doc, { type: "text", text: k.text }, instId));
        else if (direct.has(k.ref)) {
          order.push(direct.get(k.ref)!);
          direct.delete(k.ref);
          ctx.pool.delete(k.ref);
        } else order.push(materialize(doc, ctx, k.ref, instId));
      }
      for (const c of children.toArray()) {
        if (order.includes(c)) continue;
        if (getNode(doc, c)?.get("type") === "text") deleteSubtree(doc, c);
        else ctx.trash.add(c);
      }
      children.delete(0, children.length);
      children.push(order);
    } else {
      // Overridden here: only add new layers and drop deleted ones; keep this instance's text and order.
      const nextRefs = new Set(nx.kids.flatMap((k) => ("ref" in k ? [k.ref] : [])));
      const baseRefs = new Set(b.kids.flatMap((k) => ("ref" in k ? [k.ref] : [])));
      for (let i = children.length - 1; i >= 0; i--) {
        const c = children.get(i);
        const r = refOf(doc, c);
        if (r && baseRefs.has(r) && !nextRefs.has(r)) {
          children.delete(i, 1);
          ctx.trash.add(c);
        }
      }
      nx.kids.forEach((k, i) => {
        if (!("ref" in k) || baseRefs.has(k.ref)) return;
        if (children.toArray().some((c) => refOf(doc, c) === k.ref)) return;
        // After the copy of the previous main sibling, else first.
        const prev = nx.kids
          .slice(0, i)
          .reverse()
          .find((p): p is { ref: string } => "ref" in p);
        const after = prev ? children.toArray().findIndex((c) => refOf(doc, c) === prev.ref) : -1;
        children.insert(after + 1, [materialize(doc, ctx, k.ref, instId)]);
      });
    }
  }
  for (const c of children.toArray()) {
    const r = refOf(doc, c);
    if (r) mergeInto(doc, ctx, c, r, base, next);
  }
}

/** Merge main changes into one direct instance. */
function mergeInstance(doc: Y.Doc, instId: string, mainId: string, base: Snapshot, next: Snapshot) {
  const ctx: MergeCtx = { pool: poolOf(doc, instId), trash: new Set() };
  mergeInto(doc, ctx, instId, mainId, base, next);
  for (const t of ctx.trash) deleteSubtree(doc, t);
}

/**
 * Keeps instances in step with their mains. One per document, on the side
 * that owns it (the server). Call `flush()` after changes; `track()` wires it
 * to the doc so it runs after every transaction (asynchronously).
 */
export class ComponentSync {
  private snapshots = new Map<string, Snapshot>();
  private dirty = new Set<string>();
  private scheduled = false;
  private chain = 0;

  constructor(
    private doc: Y.Doc,
    readonly origin: unknown = "components",
  ) {
    for (const c of listComponents(doc)) this.snapshots.set(c.id, snapshotOf(doc, c.id));
  }

  /** Run `flush` after every change (on a microtask, outside the transaction). */
  track(schedule: (fn: () => void) => void = queueMicrotask): () => void {
    const onTx = (tr: Y.Transaction) => {
      this.collect(tr);
      if (!this.dirty.size || this.scheduled) return;
      if (tr.origin === this.origin) {
        if (++this.chain > 20) return; // instance cycles: give up rather than loop
      } else this.chain = 0;
      this.scheduled = true;
      schedule(() => {
        this.scheduled = false;
        this.flush();
      });
    };
    this.doc.on("afterTransaction", onTx);
    return () => this.doc.off("afterTransaction", onTx);
  }

  /** Note which mains a transaction touched. */
  collect(tr: Y.Transaction) {
    const nodes: unknown = nodesOf(this.doc);
    const touched = new Set<string>();
    for (const [type, keys] of tr.changed) {
      if (type === nodes) {
        for (const k of keys) if (k) touched.add(k);
        continue;
      }
      // Walk up from a nested attrs/style/children type to the node map that owns it.
      let t: { parent: unknown } | null = type;
      while (t && t.parent !== nodes) t = t.parent as { parent: unknown } | null;
      if (t) touched.add(String((t as unknown as YNode).get("id")));
    }
    for (const id of touched) {
      if (this.snapshots.has(id)) this.dirty.add(id); // includes deleted mains
      const n = getNode(this.doc, id);
      if (!n) continue;
      const main = componentRootOf(this.doc, n.get("type") === "text" ? (parentOf(n) ?? id) : id);
      if (main) this.dirty.add(main);
    }
  }

  /** Push every pending main change to its instances. */
  flush() {
    const mains = [...this.dirty];
    this.dirty.clear();
    for (const mainId of mains) {
      if (!isComponent(this.doc, mainId)) {
        this.snapshots.delete(mainId);
        continue;
      }
      const base = this.snapshots.get(mainId);
      const next = snapshotOf(this.doc, mainId);
      this.snapshots.set(mainId, next);
      if (!base) continue; // new component: nothing to propagate yet
      // Never sync into a component that (through instances) contains this one: that cycle would grow forever.
      const reach = reachableMains(this.doc, mainId);
      const instances = directInstancesOf(this.doc, mainId).filter((i) => {
        const host = componentRootOf(this.doc, i);
        return !host || (host !== mainId && !reach.has(host));
      });
      if (!instances.length) continue;
      this.doc.transact(() => {
        for (const inst of instances) mergeInstance(this.doc, inst, mainId, base, next);
      }, this.origin);
    }
  }
}
