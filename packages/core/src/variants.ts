/**
 * Component sets (variants) and component properties, in plain HTML:
 *
 *   <div data-component-set data-name="Button">                      the set
 *     <button data-component data-variant="Size=Small, State=Default"   one main per variant
 *             data-name="Size=Small, State=Default">
 *       <svg data-prop-visible="Show icon">…</svg>                     boolean property
 *       <span data-prop-text="Label">Buy</span>                         text property
 *     </button>
 *     <button data-component data-variant="Size=Large, State=Default">…</button>
 *   </div>
 *
 * Why this encoding: each variant stays an ordinary main (so ComponentSync,
 * instances, overrides and nesting work unchanged), the set is just the
 * container that groups them (one place on the canvas, one diff hunk), and
 * the values sit on the main as one readable "Prop=Value, …" string rather
 * than in a side table that could drift from the layers. The set's variant
 * properties are the union of its mains' values; the first main is the
 * default. Property bindings live on the layer they drive, so moving,
 * renaming or duplicating a layer carries its binding along.
 *
 * Instances point at one variant's main (data-instance). Switching variant
 * rebuilds the instance from the other main and carries its overrides over:
 * a layer corresponds when its name path (data-name or tag, with an index
 * among same-named siblings) matches, and property values carry by name.
 * Boolean/text property values on instances are ordinary overrides (hidden,
 * text), so the three-way merge keeps them when the main changes.
 */
import type * as Y from "yjs";
import { attrsOf, childrenOf, frameInfo, frameOf, getNode, isFrame, layerName, nodesOf, parentOf, requireNode, styleOf } from "./doc";
import {
  appendCss,
  addFrame,
  detach,
  deleteSubtree,
  insertParsed,
  pasteHTML,
  serializeForClipboard,
  setText,
  targetPage,
  type OpResult,
} from "./ops";
import { pageOf } from "./pages";
import {
  COMPONENT_ATTR,
  INSTANCE_ATTR,
  REF_ATTR,
  SET_ATTR,
  VARIANT_ATTR,
  componentRootOf,
  createComponent,
  instanceCopy,
  instanceMain,
  instanceRootOf,
  isComponent,
  isComponentSet,
  isDirectInstance,
  refOf,
  setOfMain,
  variantsOf,
} from "./components";

export const PROP_VISIBLE_ATTR = "data-prop-visible";
export const PROP_TEXT_ATTR = "data-prop-text";

// ---------- variant values ----------

export type VariantValues = [prop: string, value: string][];

/** "Size=Large, State=Hover" → [["Size", "Large"], ["State", "Hover"]]. */
export function parseVariant(s: string | undefined): VariantValues {
  const out: VariantValues = [];
  for (const part of (s ?? "").split(",")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k && !out.some(([p]) => p === k)) out.push([k, v]);
  }
  return out;
}
export const formatVariant = (vals: VariantValues) => vals.map(([k, v]) => `${k}=${v}`).join(", ");
const clean = (s: string) => s.replace(/[=,]/g, " ").replace(/\s+/g, " ").trim();

export const variantOf = (doc: Y.Doc, mainId: string): VariantValues => {
  const n = getNode(doc, mainId);
  return parseVariant(n ? attrsOf(n)?.get(VARIANT_ATTR) : undefined);
};

export type VariantProp = { name: string; values: string[] };

/** A set's variant properties: every property its mains use, with every value, in first-seen order. */
export function variantProps(doc: Y.Doc, setId: string): VariantProp[] {
  const props: VariantProp[] = [];
  for (const m of variantsOf(doc, setId)) {
    for (const [k, v] of variantOf(doc, m)) {
      let p = props.find((x) => x.name === k);
      if (!p) {
        p = { name: k, values: [] };
        props.push(p);
      }
      if (!p.values.includes(v)) p.values.push(v);
    }
  }
  return props;
}

export type ComponentSetInfo = {
  id: string;
  name: string;
  frame: string | undefined;
  variants: { id: string; name: string; values: VariantValues; instances: number }[];
  props: VariantProp[];
  instances: number;
};

export function listComponentSets(doc: Y.Doc): ComponentSetInfo[] {
  const out: ComponentSetInfo[] = [];
  const counts = new Map<string, number>();
  for (const [id, n] of nodesOf(doc).entries()) {
    const main = n.get("type") === "element" ? attrsOf(n)?.get(INSTANCE_ATTR) : undefined;
    if (main && isDirectInstance(doc, id)) counts.set(main, (counts.get(main) ?? 0) + 1);
  }
  for (const [id, n] of nodesOf(doc).entries()) {
    if (n.get("type") !== "element" || !attrsOf(n)?.has(SET_ATTR)) continue;
    const variants = variantsOf(doc, id).map((m) => ({
      id: m,
      name: layerName(doc, m),
      values: variantOf(doc, m),
      instances: counts.get(m) ?? 0,
    }));
    out.push({
      id,
      name: layerName(doc, id),
      frame: frameOf(doc, id),
      variants,
      props: variantProps(doc, id),
      instances: variants.reduce((a, v) => a + v.instances, 0),
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Write a main's values, renaming it to match when its name was its old values (or unset). */
function writeVariant(doc: Y.Doc, mainId: string, vals: VariantValues) {
  const attrs = attrsOf(requireNode(doc, mainId))!;
  const old = attrs.get(VARIANT_ATTR);
  const name = attrs.get("data-name");
  const s = formatVariant(vals);
  attrs.set(VARIANT_ATTR, s);
  if (!name || name === old || old === undefined) attrs.set("data-name", s || "Default");
}

function duplicateWarning(doc: Y.Doc, mainId: string): string[] {
  const set = setOfMain(doc, mainId);
  const mine = formatVariant(variantOf(doc, mainId));
  const twin = set && variantsOf(doc, set).find((m) => m !== mainId && sameValues(variantOf(doc, m), variantOf(doc, mainId)));
  return twin ? [`Two variants now have the same values (${mine}); give one of them a different value.`] : [];
}
const sameValues = (a: VariantValues, b: VariantValues) =>
  a.length === b.length && a.every(([k, v]) => b.some(([k2, v2]) => k2 === k && v2 === v));

/** Set some of a variant main's values (null removes a property from it). */
export function setVariantValues(doc: Y.Doc, mainId: string, values: Record<string, string | null>, origin: unknown): OpResult {
  if (!setOfMain(doc, mainId)) throw new Error("Only variants (mains inside a component set) have variant values. Add a variant first.");
  const vals = variantOf(doc, mainId);
  for (const [rawK, v] of Object.entries(values)) {
    const k = clean(rawK);
    if (!k) continue;
    const i = vals.findIndex(([p]) => p === k);
    if (v === null) {
      if (i >= 0) vals.splice(i, 1);
    } else if (i >= 0) vals[i] = [k, clean(v)];
    else vals.push([k, clean(v)]);
  }
  doc.transact(() => writeVariant(doc, mainId, vals), origin);
  return { ids: [mainId], warnings: duplicateWarning(doc, mainId) };
}

/** Rename a variant property across a set; or remove it (to = null). */
export function renameVariantProperty(doc: Y.Doc, setId: string, from: string, to: string | null, origin: unknown): OpResult {
  const name = to === null ? null : clean(to);
  if (to !== null && !name) throw new Error("A property needs a name.");
  const mains = variantsOf(doc, setId);
  doc.transact(() => {
    for (const m of mains) {
      const vals = variantOf(doc, m);
      const i = vals.findIndex(([p]) => p === from);
      if (i < 0) continue;
      if (name === null) vals.splice(i, 1);
      else if (!vals.some(([p]) => p === name)) vals[i] = [name, vals[i][1]];
      writeVariant(doc, m, vals);
    }
  }, origin);
  return { ids: mains, warnings: [] };
}

/** Add a variant property to every main of a set, with one value for all of them to start. */
export function addVariantProperty(doc: Y.Doc, setId: string, name: string, value: string, origin: unknown): OpResult {
  const k = clean(name);
  if (!k) throw new Error("A property needs a name.");
  if (variantProps(doc, setId).some((p) => p.name === k)) throw new Error(`The set already has a property "${k}".`);
  const mains = variantsOf(doc, setId);
  doc.transact(() => {
    for (const m of mains) writeVariant(doc, m, [...variantOf(doc, m), [k, clean(value) || "Default"]]);
  }, origin);
  return { ids: mains, warnings: [] };
}

// ---------- making sets and variants ----------

/** How a new set looks on the canvas: the variants side by side in a dashed box, like Figma. */
const SET_STYLE: [string, string][] = [
  ["display", "flex"],
  ["flex-wrap", "wrap"],
  ["align-items", "flex-start"],
  ["gap", "24px"],
  ["padding", "24px"],
  ["border", "1px dashed #9747ff"],
  ["border-radius", "8px"],
];
/** Styles that place a layer in its parent: they move from the first main to a new set around it. */
const PLACEMENT =
  /^(position|left|top|right|bottom|inset|margin.*|flex|flex-grow|flex-shrink|flex-basis|align-self|justify-self|order|grid-.*|z-index)$/;

/** Turn a top-level frame into a layer inside `parentId` (keeping its id, so instances still point at it). */
function unframe(doc: Y.Doc, id: string, parentId: string, index: number) {
  const n = requireNode(doc, id);
  const css = String(n.get("css") ?? "");
  detach(doc, id);
  for (const k of ["frame", "page", "x", "y", "css"]) n.delete(k);
  n.set("parent", parentId);
  const kids = childrenOf(requireNode(doc, parentId))!;
  kids.insert(Math.min(index, kids.length), [id]);
  appendCss(doc, frameOf(doc, parentId), css);
}

/**
 * Combine layers into one component set: each becomes a main (if it isn't
 * one) and a variant. Frames become a new frame holding them; other layers
 * must share a parent and get wrapped where the first one is. `values` gives
 * each layer's variant values ("Size=Small"); otherwise its name is used.
 */
export function createComponentSet(
  doc: Y.Doc,
  ids: string[],
  origin: unknown,
  opts: { name?: string; values?: Record<string, string> } = {},
): OpResult & { set: string } {
  if (!ids.length) throw new Error("Give the layers to combine.");
  const nodes = ids.map((id) => requireNode(doc, id));
  for (const id of ids) {
    if (nodes[ids.indexOf(id)].get("type") !== "element") throw new Error(`"${id}" is a text node.`);
    const set = setOfMain(doc, id);
    if (set) throw new Error(`#${id} is already a variant of "${layerName(doc, set)}".`);
  }
  const frames = nodes.filter(isFrame).length;
  if (frames && frames !== ids.length) throw new Error("Combine either whole frames or layers inside one parent, not both.");
  const parents = new Set(nodes.map(parentOf));
  if (!frames && parents.size !== 1) throw new Error("Variants made from layers must share the same parent.");
  const parent = frames ? null : [...parents][0]!;
  if (parent && (componentRootOf(doc, parent) || instanceRootOf(doc, parent)))
    throw new Error("A component set can't go inside a component or an instance.");
  const name = opts.name?.trim() || layerName(doc, ids[0]);
  let setId = "";
  const warnings: string[] = [];
  doc.transact(() => {
    for (const id of ids) if (!isComponent(doc, id)) createComponent(doc, id, origin);
    if (frames) {
      const first = frameInfo(doc, ids[0]);
      setId = addFrame(
        doc,
        // On the canvas a frame that hugs has no width to wrap in: keep the variants in one row.
        {
          type: "element",
          tag: "div",
          attrs: [
            ["data-name", name],
            [SET_ATTR, ""],
          ],
          style: [["position", "relative"], ["width", "max-content"], ...SET_STYLE.filter(([k]) => k !== "flex-wrap")],
          children: [],
        },
        { x: first.x, y: first.y },
        "",
        targetPage(doc, pageOf(doc, ids[0]), origin),
      );
      ids.forEach((id, i) => {
        unframe(doc, id, setId, i);
      });
    } else {
      const kids = childrenOf(requireNode(doc, parent!))!;
      const order = kids.toArray();
      const sorted = [...ids].sort((a, b) => order.indexOf(a) - order.indexOf(b));
      const firstStyle = styleOf(requireNode(doc, sorted[0]))!;
      const placement = [...firstStyle.entries()].filter(([k]) => PLACEMENT.test(k));
      setId = insertParsed(
        doc,
        {
          type: "element",
          tag: "div",
          attrs: [
            ["data-name", name],
            [SET_ATTR, ""],
          ],
          style: [...SET_STYLE, ...placement],
          children: [],
        },
        parent,
      );
      const at = order.indexOf(sorted[0]);
      for (const id of sorted) detach(doc, id);
      kids.insert(Math.min(at, kids.length), [setId]);
      childrenOf(requireNode(doc, setId))!.push(sorted);
      for (const id of sorted) {
        const n = requireNode(doc, id);
        n.set("parent", setId);
        // Placed by the set now: drop absolute offsets so they line up in it.
        for (const k of ["position", "left", "top", "right", "bottom", "inset"]) styleOf(n)!.delete(k);
      }
    }
    const used = new Set<string>();
    for (const id of ids) {
      let vals = parseVariant(opts.values?.[id]);
      if (!vals.length) vals = variantOf(doc, id);
      if (!vals.length) {
        // Name each after its layer; a lone main starts as the "Default" of a new property.
        let v = ids.length === 1 ? "Default" : clean(layerName(doc, id)) || "Variant";
        for (let i = 2; used.has(v); i++) v = `${v.replace(/ \d+$/, "")} ${i}`;
        vals = [["Property 1", v]];
      }
      used.add(vals[0][1]);
      writeVariant(doc, id, vals);
    }
  }, origin);
  for (const id of ids) warnings.push(...duplicateWarning(doc, id));
  return { ids: [setId, ...ids], set: setId, warnings: [...new Set(warnings)] };
}

/**
 * Duplicate a main as a new variant next to it (making a set first if it
 * isn't in one). `values` override the copy's values; without them the
 * first property gets a fresh value ("Variant 2").
 */
export function addVariant(doc: Y.Doc, mainId: string, origin: unknown, values?: Record<string, string>): OpResult {
  if (!isComponent(doc, mainId)) throw new Error(`#${mainId} isn't a main component.`);
  let id = "";
  const warnings: string[] = [];
  doc.transact(() => {
    if (!setOfMain(doc, mainId)) warnings.push(...createComponentSet(doc, [mainId], origin).warnings);
    const set = setOfMain(doc, mainId)!;
    const at = childrenOf(requireNode(doc, set))!.toArray().indexOf(mainId) + 1;
    id = pasteHTML(doc, serializeForClipboard(doc, [mainId]), { parentId: set, index: at }, origin).ids[0];
    const vals = variantOf(doc, mainId);
    if (values && Object.keys(values).length) {
      for (const [k, v] of Object.entries(values)) {
        const i = vals.findIndex(([p]) => p === clean(k));
        if (i >= 0) vals[i] = [vals[i][0], clean(v)];
        else vals.push([clean(k), clean(v)]);
      }
    } else {
      const prop = vals[0]?.[0] ?? "Property 1";
      const taken = new Set(variantProps(doc, set).find((p) => p.name === prop)?.values ?? []);
      let n = variantsOf(doc, set).length;
      while (taken.has(`Variant ${n}`)) n++;
      if (vals.length) vals[0] = [prop, `Variant ${n}`];
      else vals.push([prop, `Variant ${n}`]);
    }
    writeVariant(doc, id, vals);
  }, origin);
  return { ids: [id], warnings: [...warnings, ...duplicateWarning(doc, id)] };
}

// ---------- component properties ----------

export type PropType = "boolean" | "text";
export type ComponentProp = { name: string; type: PropType; layers: string[]; value: boolean | string };

const NOT_TEXT = new Set(["svg", "img", "video", "audio", "iframe", "canvas", "input", "textarea", "select", "hr", "br", "picture"]);
const isTextLeaf = (doc: Y.Doc, id: string) => {
  const n = getNode(doc, id);
  return (
    !!n &&
    n.get("type") === "element" &&
    !NOT_TEXT.has(String(n.get("tag"))) &&
    (childrenOf(n)?.toArray() ?? []).every((c) => getNode(doc, c)?.get("type") === "text")
  );
};
const fullText = (doc: Y.Doc, id: string) =>
  (childrenOf(requireNode(doc, id))?.toArray() ?? []).map((c) => String(getNode(doc, c)?.get("text") ?? "")).join("");

/**
 * The boolean and text properties of a main or an instance: layers bound
 * with data-prop-visible / data-prop-text, not counting those inside nested
 * instances (those belong to their own component).
 */
export function componentProps(doc: Y.Doc, rootId: string): ComponentProp[] {
  const props: ComponentProp[] = [];
  const add = (name: string, type: PropType, id: string) => {
    let p = props.find((x) => x.name === name && x.type === type);
    if (!p) {
      p = { name, type, layers: [], value: type === "boolean" ? true : fullText(doc, id) };
      props.push(p);
    }
    p.layers.push(id);
    if (type === "boolean") p.value = p.value && !attrsOf(getNode(doc, id)!)?.has("hidden");
  };
  const walk = (id: string, root: boolean) => {
    const n = getNode(doc, id);
    if (n?.get("type") !== "element") return;
    const attrs = attrsOf(n);
    if (!root) {
      const vis = attrs?.get(PROP_VISIBLE_ATTR);
      if (vis) add(vis, "boolean", id);
      const txt = attrs?.get(PROP_TEXT_ATTR);
      if (txt) add(txt, "text", id);
      if (attrs?.has(INSTANCE_ATTR)) return;
    }
    for (const c of childrenOf(n)?.toArray() ?? []) walk(c, false);
  };
  walk(rootId, true);
  return props;
}

/** Corresponding layers in the other variants of a set (same name path), for set-wide property bindings. */
function siblingsOf(doc: Y.Doc, layerId: string): string[] {
  const main = componentRootOf(doc, layerId);
  const set = main ? setOfMain(doc, main) : undefined;
  if (!main || !set) return [];
  const path = pathsOf(doc, main).get(layerId);
  if (path === undefined) return [];
  return variantsOf(doc, set)
    .filter((m) => m !== main)
    .flatMap((m) => {
      for (const [id, p] of pathsOf(doc, m)) if (p === path) return [id];
      return [];
    });
}

/**
 * Bind a layer inside a main to a component property: its visibility
 * (boolean) or its text. name null unbinds. Matching layers in the set's
 * other variants get the same binding, so the property works on every variant.
 */
export function bindProperty(doc: Y.Doc, layerId: string, type: PropType, name: string | null, origin: unknown): OpResult {
  const main = componentRootOf(doc, layerId);
  if (!main) throw new Error("Properties are defined on layers inside a main component.");
  if (main === layerId) throw new Error("Bind a layer inside the main, not the main itself.");
  const around = instanceRootOf(doc, layerId);
  if (around && around !== layerId)
    throw new Error("This layer belongs to a nested instance; bind the instance itself (show/hide) or edit its own main.");
  if (type === "text" && !isTextLeaf(doc, layerId)) throw new Error("Text properties go on a text layer.");
  const attr = type === "boolean" ? PROP_VISIBLE_ATTR : PROP_TEXT_ATTR;
  const value = name === null ? null : clean(name);
  if (name !== null && !value) throw new Error("A property needs a name.");
  const ids = [layerId, ...siblingsOf(doc, layerId).filter((id) => type === "boolean" || isTextLeaf(doc, id))];
  doc.transact(() => {
    for (const id of ids) {
      const attrs = attrsOf(requireNode(doc, id))!;
      if (value === null) attrs.delete(attr);
      else attrs.set(attr, value);
    }
  }, origin);
  return { ids, warnings: [] };
}

// ---------- instances: switching variants and setting properties ----------

/** Each layer's name path inside a main or instance root: "Label", "Row/Icon[1]". The root is "". */
function pathsOf(doc: Y.Doc, rootId: string): Map<string, string> {
  const out = new Map<string, string>([[rootId, ""]]);
  const walk = (id: string, path: string) => {
    const seen = new Map<string, number>();
    for (const c of childrenOf(requireNode(doc, id))?.toArray() ?? []) {
      const n = getNode(doc, c);
      if (n?.get("type") !== "element") continue;
      const name = attrsOf(n)?.get("data-name") ?? String(n.get("tag"));
      const k = seen.get(name) ?? 0;
      seen.set(name, k + 1);
      const p = `${path}${path ? "/" : ""}${name}${k ? `[${k}]` : ""}`;
      out.set(c, p);
      walk(c, p);
    }
  };
  walk(rootId, "");
  return out;
}

type Override = { attrs: Map<string, string | null>; style: Map<string, string | null>; text?: string };
const SKIP_ATTRS = new Set([COMPONENT_ATTR, INSTANCE_ATTR, REF_ATTR, VARIANT_ATTR]);

function diff(a: Y.Map<string> | undefined, b: Y.Map<string> | undefined, skip: (k: string) => boolean): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const k of new Set([...(a?.keys() ?? []), ...(b?.keys() ?? [])])) {
    if (skip(k)) continue;
    const va = a?.get(k);
    if (va !== b?.get(k)) out.set(k, va ?? null);
  }
  return out;
}

/** What an instance changed relative to its main, keyed by the main layer's name path. */
function overridesOf(doc: Y.Doc, instId: string, mainId: string): Map<string, Override> {
  const paths = pathsOf(doc, mainId);
  const out = new Map<string, Override>();
  const walk = (id: string, src: string) => {
    const n = getNode(doc, id);
    const m = getNode(doc, src);
    if (!n || !m || n.get("type") !== "element") return;
    const root = id === instId;
    const ov: Override = {
      attrs: diff(attrsOf(n), attrsOf(m), (k) => SKIP_ATTRS.has(k)),
      style: diff(styleOf(n), styleOf(m), (k) => root && PLACEMENT.test(k)),
    };
    if (isTextLeaf(doc, id) && isTextLeaf(doc, src) && fullText(doc, id) !== fullText(doc, src)) ov.text = fullText(doc, id);
    const path = paths.get(src);
    if (path !== undefined && (ov.attrs.size || ov.style.size || ov.text !== undefined)) out.set(path, ov);
    for (const c of childrenOf(n)?.toArray() ?? []) {
      const r = refOf(doc, c);
      if (r) walk(c, r);
    }
  };
  walk(instId, mainId);
  return out;
}

function applyOverride(doc: Y.Doc, id: string, ov: Override, origin: unknown) {
  const n = requireNode(doc, id);
  for (const [k, v] of ov.attrs) v === null ? attrsOf(n)!.delete(k) : attrsOf(n)!.set(k, v);
  for (const [k, v] of ov.style) v === null ? styleOf(n)!.delete(k) : styleOf(n)!.set(k, v);
  if (ov.text !== undefined && isTextLeaf(doc, id)) setText(doc, id, ov.text, origin);
}

/** Layers of an instance by the main layer they copy (the root maps to the main). */
function copiesOf(doc: Y.Doc, instId: string, mainId: string): Map<string, string> {
  const out = new Map<string, string>([[mainId, instId]]);
  const walk = (id: string) => {
    for (const c of childrenOf(requireNode(doc, id))?.toArray() ?? []) {
      if (getNode(doc, c)?.get("type") !== "element") continue;
      const r = refOf(doc, c);
      if (r && !out.has(r)) out.set(r, c);
      walk(c);
    }
  };
  walk(instId);
  return out;
}

/**
 * Point a direct instance at another main (usually another variant of its
 * set), keeping its overrides where layers correspond and its property
 * values by name. The instance keeps its id and placement.
 */
export function switchVariant(doc: Y.Doc, instId: string, mainId: string, origin: unknown): OpResult {
  const old = instanceMain(doc, instId);
  if (old === undefined) throw new Error(`#${instId} isn't an instance.`);
  if (!isDirectInstance(doc, instId))
    throw new Error("This instance is part of another instance: switch variants in that one's main instead.");
  if (!isComponent(doc, mainId)) throw new Error(`#${mainId} isn't a main component.`);
  if (old === mainId) return { ids: [instId], warnings: [] };
  const hadMain = isComponent(doc, old);
  const overrides = hadMain ? overridesOf(doc, instId, old) : new Map<string, Override>();
  // Property values that differ from the old main's: they carry by name even where layers moved.
  const before = hadMain ? componentProps(doc, old) : [];
  const changed = componentProps(doc, instId).filter((p) => {
    const b = before.find((x) => x.name === p.name && x.type === p.type);
    return b && b.value !== p.value;
  });
  const n = requireNode(doc, instId);
  doc.transact(() => {
    // Rebuild from the new main (like reset), keeping placement.
    const fresh = instanceCopy(doc, mainId);
    const attrs = attrsOf(n)!;
    for (const k of [...attrs.keys()]) attrs.delete(k);
    for (const [k, v] of fresh.attrs) attrs.set(k, v);
    const style = styleOf(n)!;
    for (const k of [...style.keys()]) if (!PLACEMENT.test(k)) style.delete(k);
    for (const [k, v] of fresh.style) if (!PLACEMENT.test(k)) style.set(k, v);
    if (n.get("tag") !== fresh.tag) n.set("tag", fresh.tag);
    const kids = childrenOf(n)!;
    for (const c of kids.toArray()) deleteSubtree(doc, c);
    kids.delete(0, kids.length);
    kids.push(fresh.children.map((c) => insertParsed(doc, c, instId)));

    const paths = pathsOf(doc, mainId);
    for (const [ref, copyId] of copiesOf(doc, instId, mainId)) {
      const ov = overrides.get(paths.get(ref) ?? "\0");
      if (ov) applyOverride(doc, copyId, ov, origin);
    }
    const now = componentProps(doc, instId);
    for (const p of changed) {
      const target = now.find((x) => x.name === p.name && x.type === p.type);
      if (target) setProp(doc, target, p.value, origin);
    }
  }, origin);
  return { ids: [instId], warnings: [] };
}

function setProp(doc: Y.Doc, p: ComponentProp, value: boolean | string, origin: unknown) {
  for (const id of p.layers) {
    if (p.type === "boolean") {
      const attrs = attrsOf(requireNode(doc, id))!;
      if (value) attrs.delete("hidden");
      else attrs.set("hidden", "");
    } else setText(doc, id, String(value), origin);
  }
}

const asBool = (v: boolean | string): boolean | undefined =>
  typeof v === "boolean"
    ? v
    : /^(true|on|yes|show|shown|visible|1)$/i.test(v)
      ? true
      : /^(false|off|no|hide|hidden|0)$/i.test(v)
        ? false
        : undefined;

/** The variant main of `setId` that best matches `want` (every wanted value, then as many current ones as possible). */
export function findVariant(doc: Y.Doc, setId: string, want: Record<string, string>, current: VariantValues = []): string | undefined {
  let best: string | undefined;
  let score = -1;
  for (const m of variantsOf(doc, setId)) {
    const vals = new Map(variantOf(doc, m));
    if (Object.entries(want).some(([k, v]) => vals.get(k) !== v)) continue;
    const s = current.filter(([k, v]) => !(k in want) && vals.get(k) === v).length;
    if (s > score) [best, score] = [m, s];
  }
  return best;
}

/**
 * Set an instance's properties by name: variant properties (switching to the
 * matching variant), booleans (show/hide) and texts. Unknown names come back
 * as warnings that list the ones it has.
 */
export function setInstanceProps(doc: Y.Doc, instId: string, values: Record<string, string | boolean>, origin: unknown): OpResult {
  const main = instanceMain(doc, instId);
  if (main === undefined) throw new Error(`#${instId} isn't an instance; props set an instance's properties.`);
  const warnings: string[] = [];
  const set = isComponent(doc, main) ? setOfMain(doc, main) : undefined;
  const vprops = set ? variantProps(doc, set) : [];
  const want: Record<string, string> = {};
  const rest: [string, string | boolean][] = [];
  for (const [k, v] of Object.entries(values)) {
    if (vprops.some((p) => p.name === k)) want[k] = String(v);
    else rest.push([k, v]);
  }
  doc.transact(() => {
    if (Object.keys(want).length) {
      const target = findVariant(doc, set!, want, variantOf(doc, main));
      if (!isDirectInstance(doc, instId))
        warnings.push("This instance is part of another instance; switch its variant in that component's main.");
      else if (!target) {
        warnings.push(
          `No variant has ${Object.entries(want)
            .map(([k, v]) => `${k}=${v}`)
            .join(", ")}. Values: ${vprops.map((p) => `${p.name} (${p.values.join(", ")})`).join("; ")}.`,
        );
      } else switchVariant(doc, instId, target, origin);
    }
    const props = componentProps(doc, instId);
    for (const [k, v] of rest) {
      const p = props.find((x) => x.name === k);
      if (!p) {
        const known = [...vprops.map((x) => x.name), ...props.map((x) => x.name)];
        warnings.push(`No property "${k}"${known.length ? `; it has: ${known.join(", ")}` : " (this component has no properties)"}.`);
        continue;
      }
      if (p.type === "boolean") {
        const b = asBool(v);
        if (b === undefined) warnings.push(`"${k}" is a boolean (true/false).`);
        else setProp(doc, p, b, origin);
      } else setProp(doc, p, String(v), origin);
    }
  }, origin);
  return { ids: [instId], warnings };
}

/** Short words about a component layer for outlines: a set's properties, a variant's values, bound properties, an instance's current values. */
export function componentSummary(doc: Y.Doc, id: string): string {
  const bits: string[] = [];
  const fmtProps = (props: ComponentProp[]) =>
    props
      .map((p) => (p.type === "boolean" ? `${p.name}=${p.value ? "on" : "off"}` : `${p.name}=“${String(p.value).slice(0, 40)}”`))
      .join(", ");
  if (isComponentSet(doc, id)) {
    const props = variantProps(doc, id);
    bits.push(`component set (${props.map((p) => `${p.name}: ${p.values.join("|")}`).join("; ")})`);
  } else if (isComponent(doc, id)) {
    const v = variantOf(doc, id);
    if (v.length && setOfMain(doc, id)) bits.push(`variant ${formatVariant(v)}`);
    const props = componentProps(doc, id);
    if (props.length) bits.push(`props ${props.map((p) => `${p.name} (${p.type})`).join(", ")}`);
  } else if (instanceMain(doc, id) !== undefined) {
    const main = instanceMain(doc, id)!;
    if (isComponent(doc, main) && setOfMain(doc, main)) bits.push(formatVariant(variantOf(doc, main)));
    const props = componentProps(doc, id);
    if (props.length) bits.push(fmtProps(props));
  }
  return bits.join("; ");
}
