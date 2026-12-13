/**
 * Where style edits go. With "All sizes" (base) they change a layer's inline styles; with a
 * breakpoint or a state they change that override (core/overrides.ts). The properties panel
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
  frameOf,
  getNode,
  overrideOf,
  setOverrides,
  setStyles,
  styleOf,
  BREAKPOINTS,
  type BreakpointKey,
  type OverrideKey,
} from "@design/core";
import { doc, LOCAL } from "./doc";
import { useEditor, type StyleTarget } from "./store";

export const isBreakpoint = (t: StyleTarget): t is BreakpointKey => !!breakpointOf(t);
export const isState = (t: StyleTarget) => t === "hover" || t === "active" || t === "focus";

/** Styles from the properties panel: to the current target. */
export function writeStyles(ids: string[], styles: Record<string, string | null>) {
  const t = useEditor.getState().styleTarget;
  if (t === "base") setStyles(doc, ids, styles, LOCAL);
  else writeOverride(ids, t as OverrideKey, styles);
}

/** Styles from canvas gestures (position and size): to the breakpoint being edited, else the base. */
export function writeGeometry(ids: string[], styles: Record<string, string | null>) {
  const t = useEditor.getState().styleTarget;
  if (isBreakpoint(t)) writeOverride(ids, t, styles);
  else setStyles(doc, ids, styles, LOCAL);
}

/**
 * Removing a property for a breakpoint or state only takes it out of the override when the
 * layer doesn't otherwise have it; when it does (inline, or Tablet's under Phone), the
 * override says `unset`, or the base value would still apply there.
 */
function writeOverride(ids: string[], key: OverrideKey, styles: Record<string, string | null>) {
  doc.transact(() => {
    for (const id of ids) {
      const below = effectiveStyle(id, previousTarget(key));
      const out: Record<string, string | null> = {};
      for (const [p, v] of Object.entries(styles)) out[p] = v === null && below.has(p) && below.get(p) !== "unset" ? "unset" : v;
      setOverrides(doc, [id], key, out, LOCAL);
    }
  }, LOCAL);
}

/** What an override sits on: the base, or for Phone the base with Tablet's overrides. */
const previousTarget = (key: OverrideKey): StyleTarget => {
  const i = BREAKPOINTS.findIndex((b) => b.key === key);
  return i > 0 ? BREAKPOINTS[i - 1].key : "base";
};

/** A value that means "not set" for reading a layer's position (unset, auto, initial). */
export const isUnset = (v: string | undefined) => !v || v === "unset" || v === "auto" || v === "initial";

/**
 * A layer's styles as the current target sees them: the base with the overrides that apply
 * on top. At Phone, Tablet's overrides apply too (a phone is narrower than a tablet).
 */
export function effectiveStyle(id: string, t: StyleTarget = useEditor.getState().styleTarget): Map<string, string> {
  const n = getNode(doc, id);
  const out = new Map<string, string>(n ? [...(styleOf(n)?.entries() ?? [])] : []);
  if (t === "base" || !n) return out;
  const layers: OverrideKey[] = isBreakpoint(t)
    ? BREAKPOINTS.slice(0, BREAKPOINTS.findIndex((b) => b.key === t) + 1).map((b) => b.key)
    : [t as OverrideKey];
  for (const k of layers) for (const [p, v] of overrideOf(doc, id, k)) out.set(p, v);
  return out;
}

/** A layer's styles as canvas gestures see them: at the breakpoint being edited, else the base (states don't move layers). */
export const geometryStyle = (id: string) => {
  const t = useEditor.getState().styleTarget;
  return effectiveStyle(id, isBreakpoint(t) ? t : "base");
};

/** The width a frame is drawn at for the current target (undefined: its own width). */
export function previewWidth(frameId: string): number | undefined {
  const { styleTarget, breakpointFrame } = useEditor.getState();
  if (!isBreakpoint(styleTarget) || breakpointFrame !== frameId || !getNode(doc, frameId)) return undefined;
  const bp = breakpointOf(styleTarget)!;
  const own = frameInfo(doc, frameId).width;
  // A frame that's already this size shows as it is (a 390px frame is a phone).
  const i = BREAKPOINTS.findIndex((b) => b.key === bp.key);
  const narrower = BREAKPOINTS[i + 1]?.max ?? 0;
  if (own !== undefined && own <= bp.max && own > narrower) return undefined;
  return bp.preview;
}

/** Edit a breakpoint or state (or the base again). */
export function setStyleTarget(t: StyleTarget) {
  const st = useEditor.getState();
  const frame = st.selection.map((id) => frameOf(doc, id)).find(Boolean) ?? st.breakpointFrame;
  st.set({ styleTarget: t, breakpointFrame: isBreakpoint(t) ? (frame ?? null) : null });
}

// The breakpoint preview follows the selection to other frames.
useEditor.subscribe((s, prev) => {
  if (s.selection === prev.selection || !isBreakpoint(s.styleTarget)) return;
  const frame = s.selection.map((id) => frameOf(doc, id)).find(Boolean);
  if (frame && frame !== s.breakpointFrame) s.set({ breakpointFrame: frame });
});
