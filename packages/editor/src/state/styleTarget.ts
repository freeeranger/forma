/**
 * Where style edits go. With "All sizes" (base) they change a layer's inline styles; with a
 * breakpoint, a state or both (`phone-hover`) they change that override (core/overrides.ts). The properties panel
 * writes through here for every target; canvas gestures (move, resize, align) follow
 * breakpoints (a layer can sit elsewhere on a phone) but not states (dragging a layer while
 * styling its hover look moves the layer).
 *
 * While a breakpoint is the target, the selection's frame is drawn at that breakpoint's width
 * (canvas/renderer.ts), so what you edit is what you see.
 */
import {
  breakpointOf,
  frameInfo,
  joinOverrideKey,
  splitOverrideKey,
  frameOf,
  getNode,
  overrideOf,
  setOverrides,
  setStyles,
  styleOf,
  BREAKPOINTS,
  type BreakpointKey,
  type OverrideKey,
  type StateKey,
} from "@design/core";
import { doc, LOCAL } from "./doc";
import { useEditor, type StyleTarget } from "./store";
import { isRelative, resolveRelative } from "../lib/math";
import { elementFor } from "../canvas/renderer";

/** The breakpoint part of a target (`phone-hover` → phone), or null. */
export const breakpointPart = (t: StyleTarget): BreakpointKey | null => (t === "base" ? null : splitOverrideKey(t).breakpoint);
/** The state part of a target (`phone-hover` → hover), or null. */
export const statePart = (t: StyleTarget): StateKey | null => (t === "base" ? null : splitOverrideKey(t).state);
/** A target with one part changed: the other part stays. */
export const withParts = (t: StyleTarget, parts: { breakpoint?: BreakpointKey | null; state?: StateKey | null }): StyleTarget =>
  joinOverrideKey(
    parts.breakpoint !== undefined ? parts.breakpoint : breakpointPart(t),
    parts.state !== undefined ? parts.state : statePart(t),
  ) ?? "base";

/** Styles from the properties panel: to the current target. */
export function writeStyles(ids: string[], styles: Record<string, string | null>) {
  if (perLayer(ids, styles, writeStyles)) return;
  const t = useEditor.getState().styleTarget;
  if (t === "base") setStyles(doc, ids, styles, LOCAL);
  else writeOverride(ids, t as OverrideKey, styles);
}

/** Styles from canvas gestures (position and size): to the breakpoint being edited, else the base. */
export function writeGeometry(ids: string[], styles: Record<string, string | null>) {
  if (perLayer(ids, styles, writeGeometry)) return;
  const bp = breakpointPart(useEditor.getState().styleTarget);
  if (bp) writeOverride(ids, bp, styles);
  else setStyles(doc, ids, styles, LOCAL);
}

/**
 * A relative edit ("+16" typed for layers with different values, lib/math.ts): each layer's own
 * value changes. Written one layer at a time; false when there's nothing relative.
 */
function perLayer(ids: string[], styles: Record<string, string | null>, write: (ids: string[], s: Record<string, string | null>) => void) {
  if (!Object.values(styles).some(isRelative)) return false;
  doc.transact(() => {
    for (const id of ids) {
      const out: Record<string, string | null> = {};
      for (const [p, v] of Object.entries(styles)) {
        if (!isRelative(v)) {
          out[p] = v;
          continue;
        }
        // Its value now: as written (in px, deg, %…), else as rendered.
        const own = effectiveStyle(id).get(p)?.trim();
        const el = elementFor(id);
        const shown = own && /^-?\d*\.?\d+[a-z%]*$/i.test(own) ? own : el ? getComputedStyle(el).getPropertyValue(p).trim() : "";
        const m = /^(-?\d*\.?\d+)([a-z%]*)$/i.exec(shown);
        const base = m ? Number(m[1]) : 0;
        const unit = m?.[2] || (p === "rotate" ? "deg" : /opacity|z-index|weight|flex-grow|line-height/.test(p) ? "" : "px");
        const n = resolveRelative(v, base)!;
        out[p] = `${Math.round(n * 100) / 100}${unit}`;
      }
      write([id], out);
    }
  }, LOCAL);
  return true;
}

/**
 * Removing a property for a breakpoint or state only takes it out of the override when the
 * layer doesn't otherwise have it; when it does (inline, or Tablet's under Phone), the
 * override says `unset`, or the base value would still apply there.
 */
function writeOverride(ids: string[], key: OverrideKey, styles: Record<string, string | null>) {
  doc.transact(() => {
    for (const id of ids) {
      const below = stacked(id, layersFor(key).slice(0, -1));
      const out: Record<string, string | null> = {};
      for (const [p, v] of Object.entries(styles)) out[p] = v === null && below.has(p) && below.get(p) !== "unset" ? "unset" : v;
      setOverrides(doc, [id], key, out, LOCAL);
    }
  }, LOCAL);
}

/**
 * The overrides that apply at a target, in cascade order (the target's own last): wider
 * breakpoints, the state, then the state at each of those sizes. Phone · Hover is tablet,
 * phone, hover, tablet-hover, phone-hover.
 */
function layersFor(t: StyleTarget): OverrideKey[] {
  if (t === "base") return [];
  const bp = breakpointPart(t);
  const state = statePart(t);
  const sizes = bp ? BREAKPOINTS.slice(0, BREAKPOINTS.findIndex((b) => b.key === bp) + 1).map((b) => b.key) : [];
  if (!state) return sizes;
  return [...sizes, state, ...sizes.map((b) => joinOverrideKey(b, state)!)];
}

/** A value that means "not set" for reading a layer's position (unset, auto, initial). */
export const isUnset = (v: string | undefined) => !v || v === "unset" || v === "auto" || v === "initial";

/**
 * A layer's styles as the current target sees them: the base with the overrides that apply
 * on top. At Phone, Tablet's overrides apply too (a phone is narrower than a tablet).
 */
export function effectiveStyle(id: string, t: StyleTarget = useEditor.getState().styleTarget): Map<string, string> {
  return stacked(id, layersFor(t));
}

function stacked(id: string, layers: OverrideKey[]): Map<string, string> {
  const n = getNode(doc, id);
  const out = new Map<string, string>(n ? [...(styleOf(n)?.entries() ?? [])] : []);
  if (!n) return out;
  for (const k of layers) for (const [p, v] of overrideOf(doc, id, k)) out.set(p, v);
  return out;
}

/** A layer's styles as canvas gestures see them: at the breakpoint being edited, else the base (states don't move layers). */
export const geometryStyle = (id: string) => {
  return effectiveStyle(id, breakpointPart(useEditor.getState().styleTarget) ?? "base");
};

/** The width a frame is drawn at for the current target (undefined: its own width). */
export function previewWidth(frameId: string): number | undefined {
  const { styleTarget, breakpointFrame } = useEditor.getState();
  const key = breakpointPart(styleTarget);
  if (!key || breakpointFrame !== frameId || !getNode(doc, frameId)) return undefined;
  const bp = breakpointOf(key)!;
  const own = frameInfo(doc, frameId).width;
  // A frame that's already this size shows as it is (a 390px frame is a phone).
  const i = BREAKPOINTS.findIndex((b) => b.key === bp.key);
  const narrower = BREAKPOINTS[i + 1]?.max ?? 0;
  if (own !== undefined && own <= bp.max && own > narrower) return undefined;
  return bp.preview;
}

/** Edit a breakpoint, a state or both (or the base again). */
export function setStyleTarget(t: StyleTarget) {
  const st = useEditor.getState();
  const frame = st.selection.map((id) => frameOf(doc, id)).find(Boolean) ?? st.breakpointFrame;
  st.set({ styleTarget: t, breakpointFrame: breakpointPart(t) ? (frame ?? null) : null });
}

// The breakpoint preview follows the selection to other frames.
useEditor.subscribe((s, prev) => {
  if (s.selection === prev.selection || !breakpointPart(s.styleTarget)) return;
  const frame = s.selection.map((id) => frameOf(doc, id)).find(Boolean);
  if (frame && frame !== s.breakpointFrame) s.set({ breakpointFrame: frame });
});
