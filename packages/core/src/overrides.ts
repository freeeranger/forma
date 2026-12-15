/**
 * Responsive breakpoints and interaction states, as per-layer style overrides.
 *
 * A layer's base styles are its inline `style`. Overrides for a breakpoint or a state live in
 * an attribute next to it, in the same declaration syntax:
 *
 *   <div style="display: flex; flex-direction: row; gap: 24px"
 *        data-style-phone="flex-direction: column; gap: 12px"
 *        data-style-hover="background: #1d4ed8"
 *        data-style-phone-hover="background: #1e40af">
 *
 * A breakpoint and a state together (`phone-hover`) is the state's look at that size.
 *
 * Being attributes, they travel with the layer everywhere HTML goes: copy and paste,
 * components and instances, undo, files on disk, and what the AI reads and writes.
 * They become real CSS when the frame is drawn:
 *  - on the canvas, rules keyed by data-id (!important, to beat inline styles), with
 *    breakpoints as @media rules that a fixed-width frame runs as container queries, and
 *    states shown only while the editor previews them (data-show-state), not on hover;
 *  - in exported pages and code, a class per layer: `.hero { … } @media (max-width: 767px)
 *    { .hero { … } } .hero:hover { … }`.
 */
import type * as Y from "yjs";
import { attrsOf, getNode } from "./doc";
import { requireElement, type OpResult } from "./ops";
import type { NodeView, Reader } from "./html";
import { longhandsOf, parseStyle, serializeStyle, type StyleEntry } from "./styles";

export type BreakpointKey = "tablet" | "phone";
export type StateKey = "hover" | "active" | "focus";
/** A state at a breakpoint: `phone-hover` is the hover look on phones. */
export type ComboKey = `${BreakpointKey}-${StateKey}`;
export type OverrideKey = BreakpointKey | StateKey | ComboKey;

export const BREAKPOINTS: { key: BreakpointKey; label: string; max: number; preview: number }[] = [
  { key: "tablet", label: "Tablet", max: 1023, preview: 768 },
  { key: "phone", label: "Phone", max: 767, preview: 390 },
];
export const STATES: { key: StateKey; label: string; pseudo: string }[] = [
  { key: "hover", label: "Hover", pseudo: ":hover" },
  { key: "active", label: "Pressed", pseudo: ":active" },
  { key: "focus", label: "Focus", pseudo: ":focus-visible" },
];
/**
 * Cascade order: wider breakpoints first (narrower ones win), then states (they win over sizes),
 * then states at a size (wider first again).
 */
export const OVERRIDE_KEYS: OverrideKey[] = [
  ...BREAKPOINTS.map((b) => b.key),
  ...STATES.map((s) => s.key),
  ...BREAKPOINTS.flatMap((b) => STATES.map((s): ComboKey => `${b.key}-${s.key}`)),
];

export const overrideAttr = (key: OverrideKey) => `data-style-${key}`;
export const isOverrideAttr = (name: string) => /^data-style-((tablet|phone)(-(hover|active|focus))?|hover|active|focus)$/.test(name);
export const isOverrideKey = (key: string): key is OverrideKey => (OVERRIDE_KEYS as string[]).includes(key);
export const breakpointOf = (key: string) => BREAKPOINTS.find((b) => b.key === key);
export const stateOf = (key: string) => STATES.find((s) => s.key === key);
/** A key's breakpoint and state parts (`phone-hover` → phone, hover). */
export function splitOverrideKey(key: OverrideKey): { breakpoint: BreakpointKey | null; state: StateKey | null } {
  const [a, b] = key.split("-");
  const bp = breakpointOf(a)?.key ?? null;
  return { breakpoint: bp, state: (stateOf(bp ? (b ?? "") : a)?.key ?? null) as StateKey | null };
}
/** The key for a breakpoint and a state (either may be missing); null for neither. */
export function joinOverrideKey(breakpoint: BreakpointKey | null, state: StateKey | null): OverrideKey | null {
  if (breakpoint && state) return `${breakpoint}-${state}`;
  return breakpoint ?? state;
}
export const overrideLabel = (key: OverrideKey) => {
  const { breakpoint, state } = splitOverrideKey(key);
  return [breakpoint && breakpointOf(breakpoint)!.label, state && stateOf(state)!.label].filter(Boolean).join(" · ");
};

/** A layer's overrides for one breakpoint or state. */
export function overrideOf(doc: Y.Doc, id: string, key: OverrideKey): Map<string, string> {
  const n = getNode(doc, id);
  const raw = n ? attrsOf(n)?.get(overrideAttr(key)) : undefined;
  return new Map(raw ? parseStyle(raw) : []);
}

/** Which overrides a layer has. */
export function overrideKeys(doc: Y.Doc, id: string): OverrideKey[] {
  const n = getNode(doc, id);
  const attrs = n ? attrsOf(n) : undefined;
  return OVERRIDE_KEYS.filter((k) => !!attrs?.get(overrideAttr(k)));
}

/** Change overrides like setStyles changes inline styles (null removes a property). */
export function setOverrides(
  doc: Y.Doc,
  ids: string[],
  key: OverrideKey,
  styles: Record<string, string | null>,
  origin: unknown,
): OpResult {
  const targets = ids.map((id) => requireElement(doc, id));
  doc.transact(() => {
    for (const n of targets) {
      const attrs = attrsOf(n)!;
      const entries = new Map(parseStyle(attrs.get(overrideAttr(key)) ?? ""));
      for (const [rawProp, value] of Object.entries(styles)) {
        const prop = rawProp.startsWith("--") ? rawProp : rawProp.trim().toLowerCase();
        if (value === null || value === "") {
          entries.delete(prop);
          continue;
        }
        for (const lh of longhandsOf(prop, entries.keys())) entries.delete(lh);
        entries.set(prop, String(value).trim().replace(/;+$/, ""));
      }
      const text = serializeStyle([...entries]);
      if (text) attrs.set(overrideAttr(key), text);
      else attrs.delete(overrideAttr(key));
    }
  }, origin);
  return { ids, warnings: [] };
}

/** Remove a breakpoint's or state's overrides from layers. */
export function clearOverrides(doc: Y.Doc, ids: string[], key: OverrideKey, origin: unknown): OpResult {
  doc.transact(() => {
    for (const id of ids) attrsOf(requireElement(doc, id))!.delete(overrideAttr(key));
  }, origin);
  return { ids, warnings: [] };
}

const decls = (entries: StyleEntry[], important: boolean) =>
  entries.map(([p, v]) => `  ${p}: ${v.replace(/\s*!important\s*$/i, "")}${important ? " !important" : ""};`).join("\n");

const mediaFor = (key: BreakpointKey) => `@media (max-width: ${breakpointOf(key)!.max}px)`;

/** Each layer under `root` (itself included) that has overrides, with them. */
function collect(read: Reader, root: string): { id: string; view: NodeView; overrides: [OverrideKey, StyleEntry[]][] }[] {
  const out: ReturnType<typeof collect> = [];
  const walk = (id: string) => {
    const v = read(id);
    if (v?.type !== "element") return;
    const overrides: [OverrideKey, StyleEntry[]][] = [];
    for (const key of OVERRIDE_KEYS) {
      const raw = v.attrs.find(([k]) => k === overrideAttr(key))?.[1];
      const entries = raw ? parseStyle(raw) : [];
      if (entries.length) overrides.push([key, entries]);
    }
    if (overrides.length) out.push({ id, view: v, overrides });
    v.children.forEach(walk);
  };
  walk(root);
  return out;
}

/** Rules for a list of layers, given each one's selector. */
function rulesFor(
  items: { sel: string; overrides: [OverrideKey, StyleEntry[]][]; base?: StyleEntry[] }[],
  important: boolean,
  stateSel: (sel: string, key: StateKey) => string,
): string {
  const out: string[] = [];
  const rule = (sel: string, e: StyleEntry[]) => `${sel} {\n${decls(e, important)}\n}`;
  const media = (bp: BreakpointKey, rules: string[]) => {
    if (rules.length) out.push(`${mediaFor(bp)} {\n${rules.join("\n").replace(/^/gm, "  ")}\n}`);
  };
  const find = (it: (typeof items)[number], key: OverrideKey) => it.overrides.find(([k]) => k === key)?.[1];
  for (const it of items) if (it.base?.length) out.push(`${it.sel} {\n${decls(it.base, false)}\n}`);
  for (const bp of BREAKPOINTS)
    media(
      bp.key,
      items.flatMap((it) => (find(it, bp.key) ? [rule(it.sel, find(it, bp.key)!)] : [])),
    );
  for (const st of STATES) {
    for (const it of items) {
      const e = find(it, st.key);
      if (e) out.push(rule(stateSel(it.sel, st.key), e));
    }
  }
  // A state at a size: inside the size's @media, after the plain states so it wins there.
  for (const bp of BREAKPOINTS) {
    media(
      bp.key,
      STATES.flatMap((st) =>
        items.flatMap((it) => {
          const e = find(it, `${bp.key}-${st.key}`);
          return e ? [rule(stateSel(it.sel, st.key), e)] : [];
        }),
      ),
    );
  }
  return out.join("\n");
}

/**
 * Canvas CSS for a frame's overrides: keyed by data-id, !important over inline styles.
 * States apply while the editor marks a layer with data-show-state (the screenshot
 * renderer and the canvas show the resting look otherwise).
 */
export function canvasOverrideCss(read: Reader, frameId: string): string {
  const items = collect(read, frameId).map((it) => ({ sel: `[data-id="${it.id.replace(/["\\]/g, "\\$&")}"]`, overrides: it.overrides }));
  if (!items.length) return "";
  return rulesFor(items, true, (sel, key) => `${sel}[data-show-state="${key}"]`);
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32);

/**
 * For exported pages and code: a reader where every layer with overrides has its own class
 * (and no data-style-* attributes), and the CSS for those classes. `keepInline`: base styles
 * stay inline (code "as designed"), so overrides need !important; otherwise they move into
 * the class rule and the overrides are plain CSS.
 */
export function exportOverrides(
  read: Reader,
  root: string,
  opts: { keepInline?: boolean; used?: Set<string>; nameOf?: (id: string) => string | undefined } = {},
): { read: Reader; css: string } {
  const found = collect(read, root);
  if (!found.length) return { read, css: "" };
  const used = opts.used ?? new Set<string>();
  const classOf = new Map<string, string>();
  for (const it of found) {
    const name = opts.nameOf?.(it.id) ?? it.view.attrs.find(([k]) => k === "data-name")?.[1];
    const stem = slug(name ?? "") || it.view.tag;
    let cls = stem;
    for (let i = 2; used.has(cls); i++) cls = `${stem}-${i}`;
    used.add(cls);
    classOf.set(it.id, cls);
  }
  const items = found.map((it) => ({
    sel: `.${classOf.get(it.id)}`,
    overrides: it.overrides,
    base: opts.keepInline ? undefined : it.view.style,
  }));
  const css = rulesFor(items, !!opts.keepInline, (sel, key) => `${sel}${stateOf(key)!.pseudo}`);
  const wrapped: Reader = (id) => {
    const v = read(id);
    if (v?.type !== "element") return v;
    const attrs = v.attrs.filter(([k]) => !isOverrideAttr(k));
    const cls = classOf.get(id);
    if (!cls) return attrs.length === v.attrs.length ? v : { ...v, attrs };
    const existing = attrs.find(([k]) => k === "class")?.[1];
    return {
      ...v,
      attrs: [["class", existing ? `${cls} ${existing}` : cls], ...attrs.filter(([k]) => k !== "class")],
      style: opts.keepInline ? v.style : [],
    };
  };
  return { read: wrapped, css };
}
