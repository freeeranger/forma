/**
 * The operations behind the agent tools: few, big verbs that each do a lot in
 * one step (one transaction, so one undo step):
 *
 * - draw: HTML in. New frames, or layers inside/instead of one. Placeholders
 *   reuse what exists: data-copy="<id>" (a copy; an instance for components),
 *   data-move="<id>" (move a layer here), data-instance="<main id>".
 * - editLayers: many changes to many layers (styles, text, attributes, names,
 *   visibility, structure, frame geometry, links, theme, component ops).
 * - swapStyles: re-brand colors, fonts or radii across a frame or the file.
 * - searchLayers: find layers by name, text, kind or style.
 */
import { OVERRIDE_KEYS, setOverrides, type OverrideKey } from "./overrides";
import type * as Y from "yjs";
import { parseHTML, serialize, type ParsedElement, type ParsedNode } from "./html";
import {
  addFrame,
  appendCss,
  deleteFrame,
  deleteSubtree,
  detach,
  insertParsed,
  moveNodes,
  nextFramePosition,
  renamedSvgIds,
  requireElement,
  setAttributes,
  setStyles,
  setText,
  targetPage,
  updateFrame,
  type OpResult,
} from "./ops";
import {
  attrsOf,
  childrenOf,
  frameOf,
  framesOf,
  getNode,
  isFrame,
  isInside,
  layerName,
  nodesOf,
  parentOf,
  reader,
  styleOf,
  textContent,
} from "./doc";
import {
  createInstance,
  detachInstance,
  instanceMain,
  instanceRootOf,
  isComponent,
  resetInstance,
  resolveMain,
  wouldNest,
} from "./components";
import { bindProperty, parseVariant, setInstanceProps, setVariantValues } from "./variants";
import { moveFramesToPage, pageOf } from "./pages";
import { refersTo, uniqueSvgIds } from "./svgids";

const elementsOf = (nodes: ParsedNode[]) => nodes.filter((n): n is ParsedElement => n.type === "element");
const hasStyle = (el: ParsedElement, prop: string) => el.style.some(([p]) => p === prop);
const getAttr = (el: ParsedElement, name: string) => el.attrs.find(([k]) => k === name)?.[1];

// ---------- draw ----------

export type DrawTarget = {
  /** Insert into this layer (at `index`, default the end). */
  parent?: string;
  index?: number;
  /** Replace this layer (it keeps its id; a frame keeps its place). */
  replace?: string;
  /** New frames: the page (default: the first page), and where the first one goes. */
  page?: string;
  x?: number;
  y?: number;
};

export type DrawResult = OpResult & {
  /** The new top-level ids: frames, inserted layers, or the replaced layer. */
  roots: string[];
  /** Layers with a data-name in what was drawn, for the agent's next edits. */
  named: { id: string; name: string }[];
  /** Frames that changed. */
  frames: string[];
};

/**
 * Draw HTML. Without parent/replace, each top-level element becomes a frame:
 * its data-name names it, style width/height size it (default 1440 wide,
 * growing with its content), and it gets a white background unless it sets one.
 * A top-level element with data-free goes on the canvas by itself instead (a free
 * layer: a lone text, shape or line, no frame around it), as it is.
 */
export function draw(doc: Y.Doc, html: string, target: DrawTarget, origin: unknown): DrawResult {
  const parsed = parseHTML(html);
  const warnings = [...parsed.warnings];
  const roots: string[] = [];
  if (target.parent && target.replace) throw new Error("Pass parent (to add inside a layer) or replace (to swap one), not both.");
  if (target.parent) requireElement(doc, target.parent);
  if (target.replace) requireElement(doc, target.replace);

  doc.transact(() => {
    if (target.replace) {
      const els = elementsOf(parsed.nodes);
      if (els.length !== 1) throw new Error(`replace needs exactly one root element, got ${els.length}.`);
      roots.push(replaceWith(doc, target.replace, els[0], parsed.css));
    } else if (target.parent) {
      const parent = getNode(doc, target.parent)!;
      const kids = childrenOf(parent)!;
      const at = Math.max(0, Math.min(target.index ?? kids.length, kids.length));
      const ids = parsed.nodes.map((p) => insertParsed(doc, p, target.parent!));
      kids.insert(at, ids);
      roots.push(...ids.filter((id) => getNode(doc, id)?.get("type") === "element"));
      appendCss(doc, frameOf(doc, target.parent), parsed.css);
    } else {
      if (parsed.nodes.some((n) => n.type === "text" && n.text.trim()))
        warnings.push("Text outside an element was left out: each top-level element is a frame.");
      const page = targetPage(doc, target.page, origin);
      elementsOf(parsed.nodes).forEach((el, i) => {
        const pos =
          i === 0 && target.x !== undefined && target.y !== undefined ? { x: target.x, y: target.y } : nextFramePosition(doc, page);
        if (el.attrs.some(([k]) => k === "data-free")) {
          // Where it sat in an imagined parent means nothing on the canvas.
          el.style = el.style.filter(([k]) => !["position", "left", "top", "right", "bottom", "inset", "margin"].includes(k));
          roots.push(addFrame(doc, el, pos, parsed.css, page));
          return;
        }
        if (!getAttr(el, "data-name")) el.attrs.push(["data-name", "Frame"]);
        if (!hasStyle(el, "position")) el.style.unshift(["position", "relative"]);
        if (!hasStyle(el, "overflow")) el.style.push(["overflow", "hidden"]);
        if (!hasStyle(el, "width")) el.style.push(["width", "1440px"]);
        if (!hasStyle(el, "background") && !hasStyle(el, "background-color")) el.style.push(["background", "#ffffff"]);
        roots.push(addFrame(doc, el, pos, parsed.css, page));
      });
      if (!roots.length) throw new Error("Nothing to draw: give at least one element (each top-level element becomes a frame).");
    }
    resolvePlaceholders(doc, roots, origin, warnings);
    renamedSvgIds(uniqueSvgIds(doc, roots), warnings);
  }, origin);

  const alive = roots.filter((id) => getNode(doc, id));
  return {
    ids: alive,
    roots: alive,
    named: namedLayers(doc, alive),
    frames: [...new Set(alive.map((id) => frameOf(doc, id)).filter((f): f is string => !!f))],
    warnings,
  };
}

/** Replace a layer (or frame) with a parsed element, keeping its id and place. */
function replaceWith(doc: Y.Doc, id: string, el: ParsedElement, css: string): string {
  const old = getNode(doc, id)!;
  if (isFrame(old)) {
    const keep = { x: old.get("x"), y: old.get("y"), css: String(old.get("css") ?? ""), page: old.get("page") };
    const width = styleOf(old)!.get("width");
    if (!hasStyle(el, "width") && width) el.style.push(["width", width]);
    if (!hasStyle(el, "position")) el.style.unshift(["position", "relative"]);
    if (!hasStyle(el, "overflow")) el.style.push(["overflow", "hidden"]);
    if (!getAttr(el, "data-name")) el.attrs.push(["data-name", layerName(doc, id)]);
    const index = framesOf(doc).toArray().indexOf(id);
    deleteFrame(doc, id);
    el.id = id;
    el.frame = true;
    const newId = insertParsed(doc, el, null);
    const f = getNode(doc, newId)!;
    f.set("frame", true);
    if (keep.page !== undefined) f.set("page", keep.page);
    f.set("x", keep.x);
    f.set("y", keep.y);
    f.set("css", [keep.css, css].filter(Boolean).join("\n"));
    framesOf(doc).insert(index, [newId]);
    return newId;
  }
  const { parent, index } = detach(doc, id);
  deleteSubtree(doc, id);
  el.id = id;
  const newId = insertParsed(doc, el, parent);
  childrenOf(getNode(doc, parent!)!)!.insert(index, [newId]);
  appendCss(doc, frameOf(doc, newId), css);
  return newId;
}

const PLACEHOLDERS = ["data-copy", "data-move", "data-instance"] as const;

/** Turn data-copy / data-move / data-instance placeholders into the real layers. Inside the draw transaction. */
function resolvePlaceholders(doc: Y.Doc, roots: string[], origin: unknown, warnings: string[]) {
  const found: string[] = [];
  const walk = (id: string) => {
    const n = getNode(doc, id);
    if (n?.get("type") !== "element") return;
    if (PLACEHOLDERS.some((a) => attrsOf(n)?.has(a))) found.push(id);
    for (const c of childrenOf(n)?.toArray() ?? []) walk(c);
  };
  roots.forEach(walk);

  for (const pid of found) {
    const p = getNode(doc, pid);
    if (!p) continue;
    const attrs = attrsOf(p)!;
    const style = Object.fromEntries(styleOf(p)!.entries()) as Record<string, string>;
    const name = attrs.get("data-name");
    const [kind, source] = PLACEHOLDERS.map((a) => [a, attrs.get(a)] as const).find(([, v]) => v !== undefined)!;
    const parent = parentOf(p);
    if (!parent) {
      warnings.push(`${kind} works on layers inside a frame, not on a whole frame; it was ignored.`);
      attrs.delete(kind);
      continue;
    }
    const src = source ? getNode(doc, source) : undefined;
    if (!source || !src || src.get("type") !== "element") {
      warnings.push(`${kind}="${source}": no layer with that id (call outline or search). Left an empty placeholder.`);
      attrs.delete(kind);
      continue;
    }
    const { index } = detach(doc, pid);
    deleteSubtree(doc, pid);
    let placed: string | undefined;

    if (kind === "data-move") {
      if (isFrame(src)) warnings.push(`data-move="${source}": frames can't move into layers.`);
      else if (isInside(doc, parent, source)) warnings.push(`data-move="${source}": can't move a layer into itself.`);
      else {
        moveNodes(doc, [source], parent, index, origin);
        placed = source;
      }
    } else if (kind === "data-instance" || isComponent(doc, source)) {
      // A copy of a main component is an instance of it: that's what reusing a component means. A set places its default variant.
      const main = resolveMain(doc, source);
      if (!isComponent(doc, main)) warnings.push(`data-instance="${source}": that layer isn't a component (make_component first).`);
      else if (instanceRootOf(doc, parent)) warnings.push(`Instances can't go inside another instance; "${source}" was left out.`);
      else if (wouldNest(doc, parent, main)) warnings.push(`A component can't contain an instance of itself; "${source}" was left out.`);
      else placed = createInstance(doc, source, parent, index, origin, { style: placement(style) }).ids[0];
    } else {
      const copy = elementsOf(parseHTML(serialize(reader(doc), source)).nodes)[0];
      copy.frame = false;
      const id = insertParsed(doc, copy, parent);
      childrenOf(getNode(doc, parent)!)!.insert(index, [id]);
      if (isFrame(src)) appendCss(doc, frameOf(doc, parent), String(src.get("css") ?? ""));
      placed = id;
    }
    if (!placed) continue;
    // The placeholder's own styles and name win (e.g. a different width, absolute position, a new name).
    const extra = kind === "data-instance" || (kind === "data-copy" && isComponent(doc, source)) ? {} : style;
    if (Object.keys(extra).length) setStyles(doc, [placed], extra, origin);
    if (name) setAttributes(doc, placed, { "data-name": name }, origin);
    const r = roots.indexOf(pid);
    if (r >= 0) roots[r] = placed;
  }
}

/** Styles that place a layer in its parent (kept when a layer is swapped for an instance). */
const PLACEMENT = new Set([
  "position",
  "left",
  "top",
  "right",
  "bottom",
  "inset",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "flex",
  "flex-grow",
  "flex-shrink",
  "flex-basis",
  "align-self",
  "justify-self",
  "order",
  "grid-area",
  "grid-column",
  "grid-row",
  "z-index",
  "width",
  "max-width",
  "min-width",
]);
function placement(style: Record<string, string>): Record<string, string | null> {
  const out: Record<string, string | null> = { position: null, left: null, top: null, right: null, bottom: null, margin: null };
  for (const [k, v] of Object.entries(style)) if (PLACEMENT.has(k)) out[k] = v;
  return out;
}

/** Named layers (and the roots) in drawn subtrees, for the agent to address next. */
function namedLayers(doc: Y.Doc, roots: string[], max = 60): { id: string; name: string }[] {
  const out: { id: string; name: string }[] = [];
  const walk = (id: string, root: boolean) => {
    if (out.length >= max) return;
    const n = getNode(doc, id);
    if (n?.get("type") !== "element") return;
    const name = attrsOf(n)?.get("data-name");
    if (name || root) out.push({ id, name: name ?? layerName(doc, id) });
    // An instance's inner layers belong to its component: name the instance only.
    if (instanceMain(doc, id) !== undefined && !root) return;
    for (const c of childrenOf(n)?.toArray() ?? []) walk(c, false);
  };
  roots.forEach((r) => {
    walk(r, true);
  });
  return out;
}

// ---------- edit ----------

export type LayerChange = {
  id: string;
  /** CSS properties; null removes one. */
  style?: Record<string, string | null>;
  /** Styles for a breakpoint or state only (core/overrides.ts): { phone: { "flex-direction": "column" }, hover: { … } }. */
  at?: Partial<Record<OverrideKey, Record<string, string | null>>>;
  /** Replace the layer's content with plain text. */
  text?: string;
  /** HTML attributes (src, href, alt, placeholder…); null removes one. */
  attrs?: Record<string, string | null>;
  name?: string | null;
  visible?: boolean;
  locked?: boolean;
  /** A token mode (data-theme) for this layer and everything in it; null follows its parent. */
  theme?: string | null;
  /** Prototype link to a frame; null removes it. */
  link?: { to: string | null; transition?: "instant" | "dissolve" | "slide-left" | "slide-right" | "slide-up" };
  /** Frames: canvas position. Absolutely positioned layers: left/top in their parent. */
  x?: number;
  y?: number;
  /** Pixels; null = hug content. */
  width?: number | null;
  height?: number | null;
  /** Frames: move to another page. */
  page?: string;
  /** Move into this layer (at index, default the end), or reorder with index alone. */
  parent?: string;
  index?: number;
  /** Components: make this layer an instance of another main (keeps its placement). */
  instance_of?: string;
  detach?: boolean;
  reset?: boolean;
  /** Instances: set properties by name (variant properties switch variant; booleans show/hide; texts). */
  props?: Record<string, string | boolean>;
  /** Layers inside a main: bind visibility (boolean) and/or text to a named property; null unbinds. */
  bind?: { visible?: string | null; text?: string | null };
  /** Variant mains: their values, e.g. "Size=Large, State=Hover". */
  variant?: string;
};

export type EditResult = OpResult & { frames: string[]; changed: string[] };

/** Apply many changes to many layers in one step. Every id is checked before anything changes. */
export function editLayers(doc: Y.Doc, changes: LayerChange[], origin: unknown): EditResult {
  const unknown = new Set<string>();
  const need = (id: string | undefined | null) => {
    if (id && !getNode(doc, id)) unknown.add(id);
  };
  for (const c of changes) {
    need(c.id);
    need(c.parent);
    need(c.instance_of);
    need(c.link?.to);
  }
  if (unknown.size)
    throw new Error(
      `Unknown ids: ${[...unknown].map((i) => `#${i}`).join(", ")}. Nothing was changed; call outline or search for current ids.`,
    );

  const warnings: string[] = [];
  const changed: string[] = [];
  doc.transact(() => {
    for (const c of changes) {
      let id = c.id;
      const label = `#${id}`;
      try {
        if (c.instance_of) id = swapInstance(doc, id, c.instance_of, origin);
        if (c.detach) detachInstance(doc, id, origin);
        if (c.reset) resetInstance(doc, id, origin);
        if (c.variant !== undefined)
          warnings.push(
            ...setVariantValues(doc, id, Object.fromEntries(parseVariant(c.variant)), origin).warnings.map((w) => `${label}: ${w}`),
          );
        if (c.bind?.visible !== undefined) bindProperty(doc, id, "boolean", c.bind.visible, origin);
        if (c.bind?.text !== undefined) bindProperty(doc, id, "text", c.bind.text, origin);
        if (c.props) warnings.push(...setInstanceProps(doc, id, c.props, origin).warnings.map((w) => `${label}: ${w}`));
        const n = getNode(doc, id)!;
        const frame = isFrame(n);
        if (c.parent !== undefined || c.index !== undefined) {
          if (frame) warnings.push(`${label}: frames don't go inside layers (use page or x/y).`);
          else moveNodes(doc, [id], c.parent ?? parentOf(n)!, c.index, origin);
        }
        if (frame) {
          if (c.x !== undefined || c.y !== undefined || c.width !== undefined || c.height !== undefined) {
            updateFrame(doc, id, { x: c.x, y: c.y, width: c.width, height: c.height }, origin);
          }
          if (c.page) moveFramesToPage(doc, [id], c.page, origin);
        } else {
          const box: Record<string, string | null> = {};
          if (c.width !== undefined) box.width = c.width === null ? null : `${Math.round(c.width)}px`;
          if (c.height !== undefined) box.height = c.height === null ? null : `${Math.round(c.height)}px`;
          if (c.x !== undefined || c.y !== undefined) {
            const pos = c.style?.position ?? styleOf(n)?.get("position");
            if (pos === "absolute" || pos === "fixed") {
              if (c.x !== undefined) box.left = `${Math.round(c.x)}px`;
              if (c.y !== undefined) box.top = `${Math.round(c.y)}px`;
            } else
              warnings.push(
                `${label}: x/y move absolutely positioned layers; this one flows in its parent's layout (set style position: absolute, or reorder with index).`,
              );
          }
          if (Object.keys(box).length) setStyles(doc, [id], box, origin);
          if (c.page) warnings.push(`${label}: only frames move between pages.`);
        }
        const attrs: Record<string, string | null> = { ...(c.attrs ?? {}) };
        if (c.name !== undefined) attrs["data-name"] = c.name || null;
        if (c.visible !== undefined) attrs.hidden = c.visible ? null : "";
        if (c.locked !== undefined) attrs["data-locked"] = c.locked ? "" : null;
        if (c.theme !== undefined) attrs["data-theme"] = c.theme || null;
        if (c.link !== undefined) {
          if (c.link.to && !isFrame(getNode(doc, c.link.to))) warnings.push(`${label}: links go to frames; #${c.link.to} isn't one.`);
          else {
            attrs["data-link"] = c.link.to;
            attrs["data-link-transition"] = c.link.to && c.link.transition && c.link.transition !== "instant" ? c.link.transition : null;
          }
        }
        if (Object.keys(attrs).length) warnings.push(...setAttributes(doc, id, attrs, origin).warnings.map((w) => `${label}: ${w}`));
        if (c.style && Object.keys(c.style).length) setStyles(doc, [id], c.style, origin);
        for (const [key, styles] of Object.entries(c.at ?? {})) {
          if (styles && OVERRIDE_KEYS.includes(key as OverrideKey)) setOverrides(doc, [id], key as OverrideKey, styles, origin);
        }
        if (c.text !== undefined) setText(doc, id, c.text, origin);
        changed.push(id);
      } catch (e) {
        warnings.push(`${label}: ${(e as Error).message}`);
      }
    }
  }, origin);
  return {
    ids: changed,
    changed,
    frames: [...new Set(changed.map((id) => frameOf(doc, id)).filter((f): f is string => !!f))],
    warnings,
  };
}

/** Replace a layer with an instance of `mainId` in the same place, keeping how it's placed. Returns the new id. */
function swapInstance(doc: Y.Doc, id: string, mainId: string, origin: unknown): string {
  const n = getNode(doc, id)!;
  if (isFrame(n)) throw new Error("a whole frame can't become an instance; swap a layer inside it.");
  mainId = resolveMain(doc, mainId);
  if (!isComponent(doc, mainId)) throw new Error(`#${mainId} isn't a component (make_component first).`);
  const parent = parentOf(n)!;
  const style = Object.fromEntries(styleOf(n)!.entries()) as Record<string, string>;
  const name = attrsOf(n)?.get("data-name");
  const index = childrenOf(getNode(doc, parent)!)!.toArray().indexOf(id);
  detach(doc, id);
  deleteSubtree(doc, id);
  const newId = createInstance(doc, mainId, parent, index, origin, { style: placement(style) }).ids[0];
  if (name && name !== layerName(doc, mainId)) setAttributes(doc, newId, { "data-name": name }, origin);
  return newId;
}

// ---------- swap (re-brand) ----------

export type Swap = {
  /** Old color → new (a color or var(--token)). Matches hex/rgb in any style, regardless of spelling. */
  colors?: Record<string, string>;
  /** Old font family → new; "*" for every font. */
  fonts?: Record<string, string>;
  /** Old border radius → new; "*" for every rounded corner (not circles or pills). */
  radii?: Record<string, string>;
  /** Only inside this frame (or layer); default the whole file. */
  within?: string;
};

/** Normalize a color literal for comparison: #ABC → #aabbcc, rgb(…) → #rrggbb(aa). */
export function normColor(c: string): string | null {
  const s = c.trim().toLowerCase();
  let m = /^#([0-9a-f]{3,4})$/.exec(s);
  if (m) return `#${[...m[1]].map((x) => x + x).join("")}`;
  if (/^#([0-9a-f]{6}|[0-9a-f]{8})$/.test(s)) return s;
  m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(s);
  if (m) {
    const hex = (n: number) =>
      Math.max(0, Math.min(255, Math.round(n)))
        .toString(16)
        .padStart(2, "0");
    const a = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return `#${hex(+m[1])}${hex(+m[2])}${hex(+m[3])}${a < 1 ? hex(a * 255) : ""}`;
  }
  return null;
}
const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g;

const firstFamily = (v: string) =>
  v
    .split(",")[0]
    .trim()
    .replace(/^["']|["']$/g, "")
    .toLowerCase();

/** Re-brand: swap colors, fonts and radii across a frame or the whole file in one step. Returns how many values changed. */
export function swapStyles(doc: Y.Doc, swap: Swap, origin: unknown): number {
  const colors = new Map<string, string>();
  for (const [from, to] of Object.entries(swap.colors ?? {})) {
    const k = normColor(from);
    if (!k) throw new Error(`"${from}" isn't a color I can match (use hex or rgb()).`);
    colors.set(k, to);
  }
  const fonts = new Map(Object.entries(swap.fonts ?? {}).map(([k, v]) => [k === "*" ? "*" : firstFamily(k), v]));
  const radii = new Map(Object.entries(swap.radii ?? {}).map(([k, v]) => [k.trim().replace(/\s+/g, " "), v]));
  const scope: string[] = [];
  if (swap.within) {
    if (!getNode(doc, swap.within)) throw new Error(`Unknown id #${swap.within}.`);
    const walk = (id: string) => {
      scope.push(id);
      for (const c of childrenOf(getNode(doc, id)!)?.toArray() ?? []) walk(c);
    };
    walk(swap.within);
  } else scope.push(...nodesOf(doc).keys());

  const recolor = (v: string) => v.replace(COLOR_RE, (m) => colors.get(normColor(m) ?? "") ?? m);
  let count = 0;
  doc.transact(() => {
    for (const id of scope) {
      const n = getNode(doc, id);
      if (n?.get("type") !== "element") continue;
      const style = styleOf(n)!;
      for (const [prop, value] of [...style.entries()]) {
        let next = value;
        if (colors.size) next = recolor(next);
        if (fonts.size && (prop === "font-family" || prop === "font")) {
          const fam = firstFamily(prop === "font" ? value.replace(/^.*?\d+(px|rem|em|%)(\/\S+)?\s+/, "") : value);
          const to = fonts.get(fam) ?? fonts.get("*");
          if (to && prop === "font-family")
            next = [
              quoteFamily(to),
              ...value
                .split(",")
                .slice(1)
                .map((s) => s.trim()),
            ].join(", ");
        }
        if (radii.size && /radius$/.test(prop)) {
          const norm = value.trim().replace(/\s+/g, " ");
          const round = !/^0(px)?$/.test(norm) && !/50%|\b([5-9]\d\d|\d{4,})px/.test(norm);
          const to = radii.get(norm) ?? (round ? radii.get("*") : undefined);
          if (to) next = to;
        }
        if (next !== value) {
          style.set(prop, next);
          count++;
        }
      }
      // SVG paint (icons, shapes) is often in attributes.
      if (colors.size) {
        const attrs = attrsOf(n)!;
        for (const a of ["fill", "stroke", "stop-color"]) {
          const v = attrs.get(a);
          if (v && recolor(v) !== v) {
            attrs.set(a, recolor(v));
            count++;
          }
        }
      }
      if (isFrame(n)) {
        const css = String(n.get("css") ?? "");
        let next = colors.size ? recolor(css) : css;
        for (const [from, to] of fonts) {
          if (from !== "*")
            next = next.replace(new RegExp(`(["']?)${from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\1(?=\\s*[,;}])`, "gi"), quoteFamily(to));
        }
        if (next !== css) {
          n.set("css", next);
          count++;
        }
      }
    }
  }, origin);
  return count;
}

const quoteFamily = (f: string) => (/^[\w-]+$/.test(f) || /^["']/.test(f) || /^var\(/.test(f) ? f : `"${f}"`);

// ---------- search ----------

export type LayerKind = "frame" | "text" | "image" | "icon" | "component" | "instance" | "container";
export type SearchQuery = {
  /** Words in the layer's name, text, tag, id, alt or link (case-insensitive). */
  query?: string;
  kind?: LayerKind;
  /** A CSS property (or prefix, like "border") and/or a value it contains; colors match in any spelling. */
  style?: { property?: string; value?: string };
  /** An attribute by name and/or a value it contains (e.g. an SVG id: { name: "id", value: "clip-1" }). */
  attr?: { name?: string; value?: string };
  /** Elements that point at this id: url(#id) in an attribute or style, or href="#id". */
  references?: string;
  /** Only inside this frame or layer. */
  within?: string;
  page?: string;
  limit?: number;
};
export type SearchHit = { id: string; name: string; tag: string; kind: string; frame: string | null; text: string; match?: string };

function kindOf(doc: Y.Doc, id: string): LayerKind {
  const n = getNode(doc, id)!;
  if (isFrame(n)) return "frame";
  if (isComponent(doc, id)) return "component";
  if (instanceMain(doc, id) !== undefined) return "instance";
  const tag = String(n.get("tag"));
  if (tag === "svg") return "icon";
  if (
    tag === "img" ||
    tag === "picture" ||
    tag === "video" ||
    /url\(/.test(styleOf(n)?.get("background-image") ?? styleOf(n)?.get("background") ?? "")
  )
    return "image";
  const kids = childrenOf(n)?.toArray() ?? [];
  if (kids.some((c) => getNode(doc, c)?.get("type") === "element")) return "container";
  return "text";
}

export function searchLayers(doc: Y.Doc, q: SearchQuery): { hits: SearchHit[]; total: number } {
  const words = (q.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const wantColor = q.style?.value ? normColor(q.style.value) : null;
  const hits: SearchHit[] = [];
  let total = 0;
  const limit = q.limit ?? 50;
  const roots = q.within
    ? [q.within]
    : framesOf(doc)
        .toArray()
        .filter((f) => !q.page || pageOf(doc, f) === q.page);
  if (q.within && !getNode(doc, q.within)) throw new Error(`Unknown id #${q.within}.`);
  const visit = (id: string) => {
    const n = getNode(doc, id);
    if (n?.get("type") !== "element") return;
    let ok = true;
    let match: string | undefined;
    if (q.kind && kindOf(doc, id) !== q.kind) ok = false;
    if (ok && words.length) {
      const attrs = attrsOf(n);
      // Its own text only: a container shouldn't match every word in everything inside it.
      const own = (childrenOf(n)?.toArray() ?? [])
        .map((c) => getNode(doc, c))
        .filter((c) => c?.get("type") === "text")
        .map((c) => String(c!.get("text") ?? ""))
        .join(" ");
      const hay = [
        attrs?.get("data-name"),
        own,
        n.get("tag"),
        id,
        attrs?.get("id"),
        attrs?.get("alt"),
        attrs?.get("href"),
        attrs?.get("placeholder"),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      ok = words.every((w) => hay.includes(w));
    }
    if (ok && q.style) {
      const prop = q.style.property?.toLowerCase();
      const val = q.style.value?.toLowerCase();
      ok = [...(styleOf(n)?.entries() ?? [])].some(([p, v]) => {
        if (prop && !(p === prop || p.startsWith(`${prop}-`) || (prop === "color" && /color|background|border|fill|stroke|shadow/.test(p))))
          return false;
        if (!val) return true;
        const hit = v.toLowerCase().includes(val) || (!!wantColor && (v.match(COLOR_RE) ?? []).some((c) => normColor(c) === wantColor));
        if (hit) match = `${p}: ${v}`;
        return hit;
      });
    }
    if (ok && q.attr) {
      const name = q.attr.name?.toLowerCase();
      const val = q.attr.value?.toLowerCase();
      const hit = [...(attrsOf(n)?.entries() ?? [])].find(
        ([k, v]) => (!name || k.toLowerCase() === name) && (!val || v.toLowerCase().includes(val)),
      );
      ok = !!hit;
      if (hit) match = `${hit[0]}="${hit[1]}"`;
    }
    if (ok && q.references) {
      const ref = q.references.replace(/^#/, "");
      const a = [...(attrsOf(n)?.entries() ?? [])].find(([k, v]) => refersTo(v, ref, k === "href" || k === "xlink:href"));
      const st = a ? undefined : [...(styleOf(n)?.entries() ?? [])].find(([, v]) => refersTo(v, ref));
      ok = !!(a || st);
      if (a) match = `${a[0]}="${a[1]}"`;
      else if (st) match = `${st[0]}: ${st[1]}`;
    }
    if (ok) {
      total++;
      if (hits.length < limit) {
        const frame = frameOf(doc, id) ?? null;
        hits.push({
          id,
          name: layerName(doc, id),
          tag: String(n.get("tag")),
          kind: kindOf(doc, id),
          frame,
          text: textContent(doc, id, 60),
          match,
        });
      }
    }
    for (const c of childrenOf(n)?.toArray() ?? []) visit(c);
  };
  roots.forEach(visit);
  return { hits, total };
}
