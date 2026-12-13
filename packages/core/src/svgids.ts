/**
 * Ids inside SVGs: clipPath, gradients, patterns, masks, filters, markers and symbols are found by
 * id (`fill="url(#g1)"`, `<use href="#m">`), so two SVGs using the same id in one frame (or in one
 * exported page) clash: one SVG paints with the other's gradient. New layers (draw, data-copy,
 * duplicate, paste) get their SVG ids made unique, with every reference inside the same SVG
 * rewritten to match.
 */
import type * as Y from "yjs";
import { attrsOf, childrenOf, getNode, nodesOf, styleOf, type YNode } from "./doc";

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `url(#id)` in any quoting, or a whole `#id` link. */
function refPattern(id: string) {
  return new RegExp(`url\\(\\s*(['"]?)#${esc(id)}\\1\\s*\\)`, "g");
}

/** Does this value point at #id (url(#id), or a whole "#id" in href)? */
export function refersTo(value: string, id: string, href = false): boolean {
  if (href && value.trim() === `#${id}`) return true;
  return refPattern(id).test(value);
}

const isHref = (name: string) => name === "href" || name === "xlink:href";

const isSvg = (n: YNode) => String(n.get("tag")).toLowerCase() === "svg";

/** Every element in the subtree, depth first: whether it's in an <svg> (or is one), and whether it's an outermost <svg>. */
function walk(doc: Y.Doc, id: string, inSvg: boolean, visit: (id: string, n: YNode, inSvg: boolean, outer: boolean) => void) {
  const n = getNode(doc, id);
  if (n?.get("type") !== "element") return;
  const svg = inSvg || isSvg(n);
  visit(id, n, svg, !inSvg && isSvg(n));
  for (const c of childrenOf(n)?.toArray() ?? []) walk(doc, c, svg, visit);
}

/**
 * Give the SVGs in these new layers ids nobody else uses. Each outermost <svg> is handled on its
 * own: an id it defines that is already taken (elsewhere in the design, or by an SVG handled
 * before it) gets a suffix ("glow" → "glow-2"), and the references inside that SVG follow, as do
 * references from later SVGs in these layers that use it without defining it (a shared <symbol>).
 * Call inside the transaction that added the layers. Returns the renames, old → new.
 */
export function uniqueSvgIds(doc: Y.Doc, roots: string[]): [string, string][] {
  // The outermost <svg> elements in the new layers, and whether any of them defines an id at all.
  const svgs: string[] = [];
  const fresh = new Set<string>();
  const htmlIds: string[] = [];
  let anyIds = false;
  for (const r of roots)
    walk(doc, r, false, (id, n, inSvg, outer) => {
      fresh.add(id);
      if (outer) svgs.push(id);
      const v = attrsOf(n)?.get("id");
      if (v && inSvg) anyIds = true;
      else if (v) htmlIds.push(v);
    });
  if (!anyIds || !svgs.length) return [];

  // Ids in use by everything else.
  const taken = new Set<string>();
  for (const [key, n] of nodesOf(doc).entries()) {
    if (fresh.has(key) || n.get("type") !== "element") continue;
    const v = attrsOf(n)?.get("id");
    if (v) taken.add(v);
  }
  // Ids in the new layers outside any SVG count as taken too.
  for (const v of htmlIds) taken.add(v);

  const renames: [string, string][] = [];
  // Where an id drawn in an earlier SVG of these layers went: a later SVG may use it (<use href="#symbol">).
  const latest = new Map<string, string>();
  for (const svg of svgs) {
    const map = new Map<string, string>();
    const own: string[] = [];
    const defines = new Set<string>();
    walk(doc, svg, true, (id, n) => {
      const v = attrsOf(n)?.get("id");
      if (!v) return;
      own.push(id);
      defines.add(v);
      if (!taken.has(v) || map.has(v)) return;
      let k = 2;
      while (taken.has(`${v}-${k}`)) k++;
      map.set(v, `${v}-${k}`);
    });
    for (const id of own) {
      const a = attrsOf(getNode(doc, id)!)!;
      const v = a.get("id")!;
      const to = map.get(v);
      if (to) a.set("id", to);
      taken.add(to ?? v);
    }
    renames.push(...map);
    // References inside this SVG (attributes, inline styles, <style> text) follow its own renames, and
    // the renames of earlier SVGs for ids it uses without defining.
    const refs = new Map([...latest].filter(([k]) => !defines.has(k)));
    for (const [k, v] of map) refs.set(k, v);
    for (const v of defines) {
      const to = map.get(v);
      if (to) latest.set(v, to);
      else latest.delete(v);
    }
    if (!refs.size) continue;
    walk(doc, svg, true, (_id, n) => {
      const a = attrsOf(n);
      for (const [k, v] of a?.entries() ?? []) {
        const next = rewrite(v, refs, isHref(k));
        if (next !== v) a!.set(k, next);
      }
      const s = styleOf(n);
      for (const [k, v] of s?.entries() ?? []) {
        const next = rewrite(v, refs, false);
        if (next !== v) s!.set(k, next);
      }
      if (String(n.get("tag")).toLowerCase() === "style")
        for (const c of childrenOf(n)?.toArray() ?? []) {
          const t = getNode(doc, c);
          if (t?.get("type") !== "text") continue;
          const text = String(t.get("text") ?? "");
          const next = rewrite(text, refs, false);
          if (next !== text) t.set("text", next);
        }
    });
  }
  return renames;
}

function rewrite(value: string, map: Map<string, string>, href: boolean): string {
  if (href) {
    const m = /^\s*#(.+?)\s*$/.exec(value);
    if (m && map.has(m[1])) return `#${map.get(m[1])}`;
  }
  if (!value.includes("url(")) return value;
  let out = value;
  for (const [from, to] of map) out = out.replace(refPattern(from), (_m, q: string) => `url(${q}#${to}${q})`);
  return out;
}

/** Elements that point at the element with this id (url(#id) in attributes or styles, or href="#id"). */
export function referencesTo(doc: Y.Doc, id: string): string[] {
  const out: string[] = [];
  for (const [key, n] of nodesOf(doc).entries()) {
    if (n.get("type") !== "element") continue;
    const a = attrsOf(n);
    const hit =
      [...(a?.entries() ?? [])].some(([k, v]) => refersTo(v, id, isHref(k))) ||
      [...(styleOf(n)?.entries() ?? [])].some(([, v]) => refersTo(v, id));
    if (hit) out.push(key);
  }
  return out;
}
