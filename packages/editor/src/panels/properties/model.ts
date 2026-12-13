/** Reading and writing styles for the properties panel (one or many layers). */
import { getNode, isFrame, parentOf } from "@design/core";
import { doc, undoManager } from "../../doc";
import { elementFor } from "../../canvas/renderer";
import { effectiveStyle, writeStyles } from "../../styleTarget";

export const MIXED = "\u0000mixed";
export type Val = string | undefined;

/** A layer's styles for the target being edited (inline styles, plus the breakpoint's or state's overrides). */
export const stylesOf = (id: string) => effectiveStyle(id);

/** The value of a property across layers, for the target being edited; MIXED when they differ. */
export function styleVal(ids: string[], prop: string): Val {
  const vals = ids.map((id) => stylesOf(id).get(prop));
  return vals.every((v) => v === vals[0]) ? vals[0] : MIXED;
}

/** The rendered (computed) value across layers; MIXED when they differ. */
export function computedVal(ids: string[], prop: string): string {
  const vals = ids.map((id) => {
    const el = elementFor(id);
    return el ? getComputedStyle(el).getPropertyValue(prop) : "";
  });
  return vals.every((v) => v === vals[0]) ? vals[0] : MIXED;
}

/** Change styles of the target being edited (styleTarget.ts). */
export function apply(ids: string[], styles: Record<string, string | null>, final = true) {
  writeStyles(ids, styles);
  if (final) undoManager.stopCapturing();
}

/** Per-layer writes (when each layer needs its own values). */
export function applyEach(ids: string[], fn: (id: string) => Record<string, string | null>, final = true) {
  doc.transact(() => ids.forEach((id) => writeStyles([id], fn(id))));
  if (final) undoManager.stopCapturing();
}

export type ParentLayout = "row" | "column" | "grid" | "block" | "none";

export function parentLayout(id: string): ParentLayout {
  const n = getNode(doc, id);
  if (!n || isFrame(n)) return "none";
  const p = parentOf(n);
  const el = p ? elementFor(p) : null;
  if (!el) return "block";
  const cs = getComputedStyle(el);
  if (cs.display.includes("flex")) return cs.flexDirection.startsWith("row") ? "row" : "column";
  if (cs.display.includes("grid")) return "grid";
  return "block";
}

export const isPx = (v: Val) => !!v && v !== MIXED && /^-?\d*\.?\d+(px)?$/.test(v.trim());
export const num = (v: string | undefined) => {
  const n = parseFloat(v ?? "");
  return Number.isFinite(n) ? n : undefined;
};
export const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** Split a CSS value on top-level separators (spaces or commas outside parentheses). */
export function splitTop(value: string, sep: "," | " "): string[] {
  const out: string[] = [];
  let depth = 0;
  let buf = "";
  for (const ch of value) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (depth === 0 && (sep === " " ? /\s/.test(ch) : ch === sep)) {
      if (buf.trim()) out.push(buf.trim());
      buf = "";
    } else buf += ch;
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

export const isColorToken = (t: string) =>
  /^(#|rgb|hsl|hwb|lab|lch|oklab|oklch|color\(|var\()/i.test(t) ||
  /^(transparent|currentcolor|black|white|red|green|blue|gray|grey|orange|yellow|purple|pink)$/i.test(t);

/** rgb(a) / hex → #rrggbb or #rrggbbaa, for the color picker. */
export function toHex(color: string): string | null {
  const c = color.trim();
  if (/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(c)) {
    if (c.length <= 5) return "#" + [...c.slice(1)].map((x) => x + x).join("");
    return c.toLowerCase();
  }
  const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(c);
  if (!m) return null;
  const h = (n: number) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, "0");
  let a = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
  a = Math.max(0, Math.min(1, a));
  return `#${h(+m[1])}${h(+m[2])}${h(+m[3])}${a < 1 ? h(a * 255) : ""}`;
}

/** Color tokens from tokens.css, for quick picks. */
export function colorTokens(css: string): { name: string; value: string }[] {
  const out: { name: string; value: string }[] = [];
  for (const m of css.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    const value = m[2].trim();
    if (isColorToken(value) && !value.startsWith("var(")) out.push({ name: m[1], value });
  }
  return out;
}
