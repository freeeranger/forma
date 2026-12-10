/**
 * Inline style helpers. Styles are stored per property so the properties
 * panel (and AI edits like set_styles) can change one value at a time.
 */

export type StyleEntry = [property: string, value: string];

/** Parse a `style=""` attribute value into ordered [property, value] pairs. */
export function parseStyle(input: string): StyleEntry[] {
  const out: StyleEntry[] = [];
  let buf = "";
  let depth = 0;
  let quote: string | null = null;

  const push = (decl: string) => {
    const i = decl.indexOf(":");
    if (i < 0) return;
    const rawProp = decl.slice(0, i).trim();
    const value = decl.slice(i + 1).trim();
    if (!rawProp || !value) return;
    const prop = rawProp.startsWith("--") ? rawProp : rawProp.toLowerCase();
    // Later declarations win, like in CSS.
    const existing = out.findIndex(([p]) => p === prop);
    if (existing >= 0) out.splice(existing, 1);
    out.push([prop, value]);
  };

  for (const ch of input) {
    if (quote) {
      buf += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      buf += ch;
      continue;
    }
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === ";" && depth === 0) {
      push(buf);
      buf = "";
      continue;
    }
    buf += ch;
  }
  push(buf);
  return out;
}

const SIDES = ["top", "right", "bottom", "left"];

/** Shorthand → the longhands it resets. Used to keep set_styles predictable. */
export const SHORTHANDS: Record<string, string[]> = {
  padding: [...SIDES.map((s) => `padding-${s}`), "padding-inline", "padding-block"],
  margin: [...SIDES.map((s) => `margin-${s}`), "margin-inline", "margin-block"],
  border: [
    "border-width",
    "border-style",
    "border-color",
    ...SIDES.flatMap((s) => [`border-${s}`, `border-${s}-width`, `border-${s}-style`, `border-${s}-color`]),
  ],
  "border-radius": ["top-left", "top-right", "bottom-right", "bottom-left"].map((c) => `border-${c}-radius`),
  background: [
    "background-color",
    "background-image",
    "background-position",
    "background-size",
    "background-repeat",
    "background-clip",
    "background-origin",
    "background-attachment",
  ],
  font: ["font-family", "font-size", "font-weight", "font-style", "line-height", "font-variant", "font-stretch"],
  flex: ["flex-grow", "flex-shrink", "flex-basis"],
  "flex-flow": ["flex-direction", "flex-wrap"],
  inset: SIDES,
  gap: ["row-gap", "column-gap"],
  overflow: ["overflow-x", "overflow-y"],
  outline: ["outline-width", "outline-style", "outline-color"],
  "text-decoration": ["text-decoration-line", "text-decoration-color", "text-decoration-style"],
  "grid-template": ["grid-template-columns", "grid-template-rows", "grid-template-areas"],
};

function isCoveredBy(prop: string, shorthand: string): boolean {
  if (prop === shorthand) return false;
  if (SHORTHANDS[shorthand]?.includes(prop)) return true;
  // border-top covers border-top-width etc.
  return shorthand.startsWith("border-") && SHORTHANDS.border.includes(shorthand) && prop.startsWith(shorthand + "-");
}

/** Order entries so shorthands come before the longhands they'd otherwise override. */
export function orderStyle(entries: StyleEntry[]): StyleEntry[] {
  const props = entries.map(([p]) => p);
  const rank = (p: string) => props.filter((other) => isCoveredBy(p, other)).length;
  return entries
    .map((e, i) => ({ e, i, r: rank(e[0]) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.e);
}

/** Longhands present in `props` that setting `shorthand` should clear. */
export function longhandsOf(shorthand: string, props: Iterable<string>): string[] {
  return [...props].filter((p) => isCoveredBy(p, shorthand));
}

export function serializeStyle(entries: StyleEntry[]): string {
  return orderStyle(entries)
    .map(([p, v]) => `${p}: ${v.replace(/"/g, "'")}`)
    .join("; ");
}

/** "120px" → 120. Returns undefined for anything that isn't a plain px/unitless number. */
export function pxValue(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const m = /^\s*(-?\d+(?:\.\d+)?)(px)?\s*$/.exec(value);
  return m ? Number(m[1]) : undefined;
}
