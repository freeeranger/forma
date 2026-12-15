/**
 * Tailwind CSS v4 export: the same clean HTML as the other code modes, with every style as
 * Tailwind classes.
 *
 * Each declaration maps to the class a person would write (`padding: 16px` → `p-4`,
 * `border-radius: var(--radius-lg)` → `rounded-lg`), using the design's own theme for names.
 * Tailwind then checks every class: it must compile to the same CSS as the declaration it came
 * from (theme variables and rem resolved), or the export falls back to Tailwind's bracket form
 * (`text-[#0f172a]`) and, failing that, an arbitrary property (`[mask-type:alpha]`). So a class
 * only ever gets a name when Tailwind agrees it means exactly that CSS.
 *
 * Shorthands are split first, so `padding: 12px 24px` reads `px-6 py-3`; pairs that match are
 * joined again (`w-12 h-12` → `size-12`, four insets → `inset-0`), and the usual trios become
 * `truncate` and `line-clamp-2`. Classes are sorted as Prettier's Tailwind plugin sorts them.
 *
 * Design tokens in Tailwind's theme namespaces (`--color-*`, `--radius-*`, `--shadow-*`, …) are
 * exported as `@theme`, so `var(--color-primary)` reads `bg-primary`; other tokens stay plain
 * variables (`gap-(--space-4)`). Breakpoints map onto Tailwind's own: Tablet (≤1023px) is
 * `max-lg:`, Phone (≤767px) `max-md:`. States are `hover:`, `active:` and `focus-visible:`.
 *
 * Tailwind's compiler is loaded on demand (loadTailwind), so it costs nothing until someone asks.
 */
import type * as Y from "yjs";
import { frameInfo, getNode, isFrame } from "./doc";
import { serialize, type Reader } from "./html";
import { splitTop } from "./css";
import { cleanReader, tokenExtras, usedTokens, type ExportedCode } from "./export";
import { breakpointOf, isOverrideAttr, overrideAttr, OVERRIDE_KEYS, type OverrideKey, splitOverrideKey, stateOf } from "./overrides";
import { PARAGRAPH_CSS, splitFrameCss } from "./render";
import { isCoveredBy, parseStyle, pxValue, type StyleEntry } from "./styles";
import { parseTokens, type Token } from "./tokens";

type DesignSystem = Awaited<ReturnType<typeof import("tailwindcss").__unstable__loadDesignSystem>>;

/** Tailwind's compiler and theme for one design's tokens. */
export type TailwindEngine = {
  ds: DesignSystem;
  /** Every theme variable (Tailwind's defaults, then the design's tokens) and its value. */
  vars: Map<string, string>;
  /** The design's tokens that are part of the theme (`@theme`) rather than plain variables. */
  themed: Set<string>;
  /** Declaration → classes, so each distinct declaration is worked out once. */
  cache: Map<string, string[] | null>;
};

const SIZE_VARIANTS = { tablet: "max-lg:", phone: "max-md:" } as const;
const STATE_VARIANTS = { hover: "hover:", active: "active:", focus: "focus-visible:" } as const;
/** Prefixes for each breakpoint and state, and both together (`max-md:hover:`). */
export const TAILWIND_VARIANTS = Object.fromEntries(
  OVERRIDE_KEYS.map((k) => {
    const { breakpoint, state } = splitOverrideKey(k);
    return [k, (breakpoint ? SIZE_VARIANTS[breakpoint] : "") + (state ? STATE_VARIANTS[state] : "")];
  }),
) as Record<OverrideKey, string>;

/** Tailwind theme namespaces a design token can join. `--font-size-*` would read as a font family. */
const NAMESPACE = /^--(color|font|text|font-weight|tracking|leading|radius|shadow|inset-shadow|drop-shadow|blur|ease|aspect)-[\w-]+$/;

/** The design's tokens that belong in `@theme`. */
export function themedTokens(tokensCss: string): Token[] {
  return parseTokens(tokensCss).filter((t) => NAMESPACE.test(t.name) && !t.name.startsWith("--font-size-"));
}

const themeBlock = (tokens: Token[]) => (tokens.length ? `@theme {\n${tokens.map((t) => `  ${t.name}: ${t.value};`).join("\n")}\n}` : "");

const engines = new Map<string, Promise<TailwindEngine>>();

/** Load Tailwind for a design's tokens (cached per tokens.css). */
export function loadTailwind(tokensCss: string): Promise<TailwindEngine> {
  let engine = engines.get(tokensCss);
  if (!engine) {
    engine = (async () => {
      const [{ __unstable__loadDesignSystem }, { TAILWIND_THEME }] = await Promise.all([import("tailwindcss"), import("./tailwind-theme")]);
      const themed = themedTokens(tokensCss);
      const ds = await __unstable__loadDesignSystem(`${TAILWIND_THEME}\n${themeBlock(themed)}\n@tailwind utilities;\n`);
      const vars = new Map<string, string>();
      for (const m of TAILWIND_THEME.matchAll(/^\s*(--[\w-]+(?:\\\.[\w-]+)?)\s*:\s*([^;]+);/gm)) vars.set(m[1], m[2].trim());
      for (const t of themed) vars.set(t.name, t.value);
      return { ds, vars, themed: new Set(themed.map((t) => t.name)), cache: new Map() };
    })();
    engines.set(tokensCss, engine);
    engine.catch(() => engines.delete(tokensCss));
    // A few designs' worth: tokens change as people edit them.
    if (engines.size > 4) engines.delete(engines.keys().next().value!);
  }
  return engine;
}

// ---------- checking a class against the CSS it stands for ----------

const fmt = (n: number) => String(Math.round(n * 10000) / 10000);

/** A declaration value with theme variables resolved, rem in px and simple products worked out. */
function normalizeValue(vars: Map<string, string>, value: string): string {
  let v = value;
  for (let i = 0; i < 6 && /var\(--/.test(v); i++) {
    const next = v.replace(/var\(\s*(--[\w-]+)\s*\)/g, (all, name: string) => vars.get(name) ?? all);
    if (next === v) break;
    v = next;
  }
  v = v
    .replace(/(-?[\d.]+)rem\b/g, (_, n: string) => `${fmt(Number(n) * 16)}px`)
    .replace(
      /calc\(\s*(-?[\d.]+)(px)?\s*\*\s*(-?[\d.]+)(px)?\s*\)/g,
      (_, a: string, au = "", b: string, bu = "") => `${fmt(Number(a) * Number(b))}${au || bu}`,
    )
    .replace(/#([0-9a-f])([0-9a-f])([0-9a-f])\b/gi, "#$1$1$2$2$3$3")
    .replace(/\s+/g, " ")
    .replace(/\s*,\s*/g, ",")
    .replace(/\s*\/\s*/g, "/")
    .trim()
    .toLowerCase();
  if (v === "white") v = "#ffffff";
  if (v === "black") v = "#000000";
  return v.replace(/(^|[\s(,])-?0px\b/g, "$10");
}

/** The declarations a class compiles to (Tailwind's own `--tw-*` bookkeeping left out), or null. */
function declarations(tw: TailwindEngine, cls: string): Map<string, string> | null {
  const css = tw.ds.candidatesToCss([cls])[0];
  if (!css) return null;
  const body = /\{([^{}]*)\}/.exec(css)?.[1] ?? "";
  const out = new Map<string, string>();
  for (const decl of body.split(";")) {
    const i = decl.indexOf(":");
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim();
    if (prop.startsWith("--tw-")) continue;
    let value = normalizeValue(tw.vars, decl.slice(i + 1));
    if (prop === "opacity" && value.endsWith("%")) value = fmt(Number(value.slice(0, -1)) / 100);
    out.set(prop, value);
  }
  return out;
}

/** Does `cls` mean exactly `prop: value` (plus, at most, the declarations in `extra`)? */
function means(tw: TailwindEngine, cls: string, expected: Map<string, string>, extra: string[] = [], trust = false): boolean {
  const got = declarations(tw, cls);
  if (!got) return false;
  if (trust) return true;
  for (const [p, v] of expected) if (got.get(p) !== v) return false;
  for (const p of got.keys()) if (!expected.has(p) && !extra.includes(p)) return false;
  return true;
}

// ---------- declarations → classes ----------

/**
 * A value as Tailwind writes it inside brackets: spaces become `_`, real underscores `\_`.
 * url(…) is left as it is, where Tailwind keeps underscores.
 */
function bracket(value: string, pretty = true): string {
  let out = "";
  let quote = "";
  let math = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    const end = !quote && /^url\(/i.test(value.slice(i, i + 4)) ? value.indexOf(")", i) : -1;
    if (end > 0) {
      out += value.slice(i, end + 1);
      i = end;
    } else if (/\s/.test(c)) {
      while (/\s/.test(value[i + 1] ?? "")) i++;
      // Spaces after a comma or around brackets mean nothing outside a string, and Tailwind puts
      // the ones around operators in calc() back itself: `w-[calc(100%-32px)]`.
      const next = value[i + 1] ?? "";
      const operator = pretty && math > 0 && (/[-+*/]$/.test(out) || /^[-+*/]\s/.test(value.slice(i + 1, i + 3)));
      if (quote || (!/[,(]$/.test(out) && !/^[,)]/.test(next) && !operator)) out += "_";
    } else {
      if (quote ? c === quote : c === '"' || c === "'") quote = quote ? "" : c;
      if (!quote && c === "(") math += math > 0 || /(?:calc|min|max|clamp)$/i.test(out) ? 1 : 0;
      if (!quote && c === ")" && math > 0) math--;
      out += c === "_" ? "\\_" : c;
    }
  }
  return out;
}

/** The plain spelling (spaces as `_`), which every class is checked against. */
const arbitraryProperty = (prop: string, value: string, pretty = false) => `[${prop}:${bracket(value, pretty)}]`;

const SPACING: Record<string, string> = {
  padding: "p",
  "padding-top": "pt",
  "padding-right": "pr",
  "padding-bottom": "pb",
  "padding-left": "pl",
  "padding-block": "py",
  "padding-inline": "px",
  margin: "m",
  "margin-top": "mt",
  "margin-right": "mr",
  "margin-bottom": "mb",
  "margin-left": "ml",
  "margin-block": "my",
  "margin-inline": "mx",
  gap: "gap",
  "row-gap": "gap-y",
  "column-gap": "gap-x",
  top: "top",
  right: "right",
  bottom: "bottom",
  left: "left",
  inset: "inset",
  "inset-block": "inset-y",
  "inset-inline": "inset-x",
  width: "w",
  height: "h",
  "min-width": "min-w",
  "max-width": "max-w",
  "min-height": "min-h",
  "max-height": "max-h",
  "flex-basis": "basis",
};
const NEGATIVE = new Set(["m", "mt", "mr", "mb", "ml", "my", "mx", "top", "right", "bottom", "left", "inset", "inset-y", "inset-x"]);

const COLOR: Record<string, string> = {
  color: "text",
  "background-color": "bg",
  "border-color": "border",
  "border-top-color": "border-t",
  "border-right-color": "border-r",
  "border-bottom-color": "border-b",
  "border-left-color": "border-l",
  "outline-color": "outline",
  "text-decoration-color": "decoration",
  "caret-color": "caret",
  "accent-color": "accent",
  fill: "fill",
  stroke: "stroke",
};

const RADIUS: Record<string, string> = {
  "border-radius": "rounded",
  "border-top-left-radius": "rounded-tl",
  "border-top-right-radius": "rounded-tr",
  "border-bottom-right-radius": "rounded-br",
  "border-bottom-left-radius": "rounded-bl",
};

/** Keyword values that are a class of their own. `$` stands for the value. */
const KEYWORDS: Record<string, Record<string, string> | string> = {
  display: {
    none: "hidden",
    flex: "flex",
    "inline-flex": "inline-flex",
    block: "block",
    "inline-block": "inline-block",
    inline: "inline",
    grid: "grid",
    "inline-grid": "inline-grid",
    contents: "contents",
    table: "table",
    "flow-root": "flow-root",
  },
  position: "$",
  "flex-direction": { row: "flex-row", column: "flex-col", "row-reverse": "flex-row-reverse", "column-reverse": "flex-col-reverse" },
  "flex-wrap": { wrap: "flex-wrap", nowrap: "flex-nowrap", "wrap-reverse": "flex-wrap-reverse" },
  "align-items": {
    "flex-start": "items-start",
    start: "items-start",
    "flex-end": "items-end",
    end: "items-end",
    center: "items-center",
    baseline: "items-baseline",
    stretch: "items-stretch",
  },
  "justify-content": {
    "flex-start": "justify-start",
    start: "justify-start",
    "flex-end": "justify-end",
    end: "justify-end",
    center: "justify-center",
    "space-between": "justify-between",
    "space-around": "justify-around",
    "space-evenly": "justify-evenly",
    stretch: "justify-stretch",
    normal: "justify-normal",
  },
  "align-self": {
    auto: "self-auto",
    "flex-start": "self-start",
    start: "self-start",
    "flex-end": "self-end",
    end: "self-end",
    center: "self-center",
    stretch: "self-stretch",
    baseline: "self-baseline",
  },
  "align-content": {
    "flex-start": "content-start",
    start: "content-start",
    "flex-end": "content-end",
    end: "content-end",
    center: "content-center",
    "space-between": "content-between",
    "space-around": "content-around",
    "space-evenly": "content-evenly",
    stretch: "content-stretch",
    normal: "content-normal",
  },
  "justify-items": "justify-items-$",
  "justify-self": "justify-self-$",
  "place-items": "place-items-$",
  "place-content": "place-content-$",
  flex: {
    "1": "flex-1",
    "1 1 0%": "flex-1",
    auto: "flex-auto",
    "1 1 auto": "flex-auto",
    none: "flex-none",
    "0 0 auto": "flex-none",
    initial: "flex-initial",
    "0 1 auto": "flex-initial",
  },
  "flex-grow": { "1": "grow", "0": "grow-0" },
  "flex-shrink": { "1": "shrink", "0": "shrink-0" },
  overflow: "overflow-$",
  "overflow-x": "overflow-x-$",
  "overflow-y": "overflow-y-$",
  "text-align": "text-$",
  "text-transform": { uppercase: "uppercase", lowercase: "lowercase", capitalize: "capitalize", none: "normal-case" },
  "text-decoration-line": { underline: "underline", "line-through": "line-through", overline: "overline", none: "no-underline" },
  "text-decoration": { underline: "underline", "line-through": "line-through", overline: "overline", none: "no-underline" },
  "font-style": { italic: "italic", normal: "not-italic" },
  "white-space": "whitespace-$",
  "text-overflow": "text-$",
  "text-wrap": "text-$",
  "word-break": { "break-all": "break-all", "keep-all": "break-keep", normal: "break-normal" },
  "overflow-wrap": { "break-word": "wrap-break-word", anywhere: "wrap-anywhere", normal: "wrap-normal" },
  "vertical-align": "align-$",
  "object-fit": "object-$",
  "object-position": "object-$",
  "background-size": "bg-$",
  "background-repeat": "bg-$",
  "background-position": "bg-$",
  "background-clip": {
    "border-box": "bg-clip-border",
    "padding-box": "bg-clip-padding",
    "content-box": "bg-clip-content",
    text: "bg-clip-text",
  },
  cursor: "cursor-$",
  "box-sizing": { "border-box": "box-border", "content-box": "box-content" },
  visibility: { hidden: "invisible", visible: "visible", collapse: "collapse" },
  "pointer-events": "pointer-events-$",
  "user-select": "select-$",
  "mix-blend-mode": "mix-blend-$",
  "background-blend-mode": "bg-blend-$",
  isolation: { isolate: "isolate", auto: "isolation-auto" },
  "list-style-type": "list-$",
  "list-style-position": "list-$",
  "table-layout": "table-$",
  "border-collapse": "border-$",
  resize: { none: "resize-none", both: "resize", vertical: "resize-y", horizontal: "resize-x" },
  "scroll-behavior": "scroll-$",
  "will-change": "will-change-$",
  float: "float-$",
  clear: "clear-$",
  appearance: { none: "appearance-none", auto: "appearance-auto" },
  "text-decoration-style": "decoration-$",
  "font-variant-numeric": {
    "tabular-nums": "tabular-nums",
    "lining-nums": "lining-nums",
    "oldstyle-nums": "oldstyle-nums",
    normal: "normal-nums",
  },
};

/** Tailwind's theme names for one namespace (`--radius-lg` → lg), by normalized value. */
function themeNames(tw: TailwindEngine, ns: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const name of tw.vars.keys()) {
    if (!name.startsWith(`--${ns}-`)) continue;
    const key = name.slice(ns.length + 3);
    if (key.includes("--")) continue; // --text-sm--line-height and the like
    out.set(normalizeValue(tw.vars, `var(${name})`), key);
  }
  return out;
}

const themeVar = (value: string) => /^var\(\s*(--[\w-]+)\s*\)$/.exec(value)?.[1];

type Option = { cls: string; extra?: string[]; trust?: boolean };

/** Classes to try for one declaration, best first. */
function options(tw: TailwindEngine, prop: string, value: string, el: Set<string>): Option[] {
  const v = value.trim();
  const lower = v.toLowerCase();
  const out: Option[] = [];
  const add = (cls: string, extra?: string[]) => out.push({ cls, extra });
  /** Draws the same, though Tailwind writes the CSS differently: only checked to compile. */
  const same = (cls: string) => out.push({ cls, trust: true });
  const token = themeVar(v);
  const inTheme = (ns: string) => (token?.startsWith(`--${ns}-`) && tw.vars.has(token) ? token.slice(ns.length + 3) : undefined);

  const space = SPACING[prop];
  if (space) {
    const px = pxValue(v);
    if (px !== undefined && px % 2 === 0) {
      const n = Math.abs(px) / 4;
      add(px < 0 && NEGATIVE.has(space) ? `-${space}-${fmt(n)}` : `${space}-${fmt(n)}`);
    }
    const named: Record<string, string> = {
      "100%": "full",
      auto: "auto",
      none: "none",
      "fit-content": "fit",
      "min-content": "min",
      "max-content": "max",
      "100vw": "screen",
      "100vh": "screen",
      "100dvh": "dvh",
      "100svh": "svh",
      "100lvh": "lvh",
    };
    if (named[lower]) add(`${space}-${named[lower]}`);
    if (token) add(`${space}-(${token})`);
    add(`${space}-[${bracket(v)}]`);
  }

  const color = COLOR[prop];
  if (color) {
    const name = inTheme("color");
    if (name) add(`${color}-${name}`);
    const named: Record<string, string> = {
      "#fff": "white",
      "#ffffff": "white",
      white: "white",
      "#000": "black",
      "#000000": "black",
      black: "black",
      transparent: "transparent",
      currentcolor: "current",
      inherit: "inherit",
    };
    if (named[lower]) add(`${color}-${named[lower]}`);
    if (token) add(`${color}-(${token})`);
    add(`${color}-[${bracket(v)}]`);
  }

  const radius = RADIUS[prop];
  if (radius) {
    const name = inTheme("radius");
    if (name) add(`${radius}-${name}`);
    const px = pxValue(v);
    if (px === 0) add(`${radius}-none`);
    else {
      const named = themeNames(tw, "radius").get(normalizeValue(tw.vars, v));
      if (named) add(`${radius}-${named}`);
    }
    // A radius this big is a pill whatever the size: Tailwind's `full`.
    if (px !== undefined && px >= 999) same(`${radius}-full`);
    if (token) add(`${radius}-(${token})`);
    add(`${radius}-[${bracket(v)}]`);
  }

  switch (prop) {
    case "font-size": {
      // A named size also sets a line height, so it's only the same when the layer sets its own
      // (leading-* then wins through --tw-leading).
      const extra = el.has("line-height") ? ["line-height"] : undefined;
      if (extra) {
        const name = inTheme("text") ?? themeNames(tw, "text").get(normalizeValue(tw.vars, v));
        if (name) add(`text-${name}`, extra);
      }
      if (token) add(`text-(length:${token})`);
      add(`text-[${bracket(v)}]`);
      break;
    }
    case "line-height": {
      const name = inTheme("leading") ?? themeNames(tw, "leading").get(normalizeValue(tw.vars, v));
      if (name) add(`leading-${name}`);
      if (v === "1") add("leading-none");
      const px = pxValue(v);
      if (px !== undefined && /px\s*$/.test(v) && px % 2 === 0) add(`leading-${fmt(px / 4)}`);
      if (token) add(`leading-(${token})`);
      add(`leading-[${bracket(v)}]`);
      break;
    }
    case "font-weight": {
      const name = inTheme("font-weight") ?? themeNames(tw, "font-weight").get(normalizeValue(tw.vars, v));
      if (name) add(`font-${name}`);
      if (token) add(`font-(weight:${token})`);
      add(`font-[${bracket(v)}]`);
      break;
    }
    case "font-family": {
      const name = inTheme("font");
      if (name) add(`font-${name}`);
      if (token) add(`font-(family-name:${token})`);
      add(`font-[${bracket(v)}]`);
      break;
    }
    case "letter-spacing": {
      const name = inTheme("tracking") ?? themeNames(tw, "tracking").get(normalizeValue(tw.vars, v));
      if (name) add(`tracking-${name}`);
      if (token) add(`tracking-(${token})`);
      add(`tracking-[${bracket(v)}]`);
      break;
    }
    case "box-shadow": {
      // Tailwind's shadows go through its own variables (so ring and shadow color compose), so
      // they're never the same text; they draw the same.
      if (lower === "none") same("shadow-none");
      const name = inTheme("shadow");
      if (name) same(`shadow-${name}`);
      else if (lower !== "none" && !token) same(`shadow-[${bracket(v)}]`);
      break;
    }
    case "opacity": {
      const n = /%$/.test(v) ? Number(v.slice(0, -1)) / 100 : Number(v);
      if (v && Number.isFinite(n) && Number.isInteger(Math.round(n * 10000) / 100)) add(`opacity-${fmt(n * 100)}`);
      add(`opacity-[${bracket(v)}]`);
      break;
    }
    case "z-index":
      if (/^-?\d+$/.test(v)) add(v.startsWith("-") ? `-z-${v.slice(1)}` : `z-${v}`);
      if (v === "auto") add("z-auto");
      break;
    case "order":
      if (/^-?\d+$/.test(v)) add(v.startsWith("-") ? `-order-${v.slice(1)}` : `order-${v}`);
      break;
    case "aspect-ratio": {
      const name = inTheme("aspect") ?? themeNames(tw, "aspect").get(normalizeValue(tw.vars, v));
      if (name) add(`aspect-${name}`);
      if (lower === "1" || lower === "1 / 1") add("aspect-square");
      if (lower === "auto") add("aspect-auto");
      add(`aspect-[${bracket(v.replace(/\s*\/\s*/g, "/"))}]`);
      break;
    }
    case "background-image":
      if (lower === "none") add("bg-none");
      add(`bg-[${bracket(v)}]`);
      break;
    case "grid-template-columns":
    case "grid-template-rows": {
      const u = prop === "grid-template-columns" ? "grid-cols" : "grid-rows";
      const n = /^repeat\(\s*(\d+)\s*,\s*minmax\(\s*0(?:px)?\s*,\s*1fr\s*\)\s*\)$/i.exec(v)?.[1];
      if (n) add(`${u}-${n}`);
      if (lower === "none" || lower === "subgrid") add(`${u}-${lower}`);
      add(`${u}-[${bracket(v)}]`);
      break;
    }
    case "grid-column":
    case "grid-row": {
      const u = prop === "grid-column" ? "col" : "row";
      const n = /^span\s+(\d+)\s*\/\s*span\s+\1$/i.exec(v)?.[1];
      if (n) add(`${u}-span-${n}`);
      if (lower === "1 / -1") add(`${u}-span-full`);
      add(`${u}-[${bracket(v)}]`);
      break;
    }
    case "grid-column-start":
    case "grid-column-end":
    case "grid-row-start":
    case "grid-row-end": {
      const u = `${prop.startsWith("grid-column") ? "col" : "row"}-${prop.endsWith("start") ? "start" : "end"}`;
      if (/^-?\d+$/.test(v) || lower === "auto") add(`${u}-${lower}`);
      break;
    }
    case "grid-auto-flow":
      add(`grid-flow-${lower.replace(/\s+/g, "-")}`);
      break;
    case "outline-offset":
    case "outline-width": {
      const px = pxValue(v);
      const u = prop === "outline-offset" ? "outline-offset" : "outline";
      if (px !== undefined && Number.isInteger(px)) add(px < 0 ? `-${u}-${-px}` : `${u}-${px}`, ["outline-style"]);
      break;
    }
    case "outline-style":
      add(`outline-${lower}`);
      break;
    case "border-style":
      add(`border-${lower}`);
      break;
    case "border-width":
    case "border-top-width":
    case "border-right-width":
    case "border-bottom-width":
    case "border-left-width": {
      const side = /^border-(top|right|bottom|left)-width$/.exec(prop)?.[1];
      const u = side ? `border-${side[0]}` : "border";
      const px = pxValue(v);
      // Tailwind's border widths also set the style (solid unless border-dashed and so on say
      // otherwise), as the shorthand the layer was drawn with does.
      const style = side ? `border-${side}-style` : "border-style";
      if (px === 1) add(u, [style]);
      else if (px !== undefined && Number.isInteger(px) && px >= 0) add(`${u}-${px}`, [style]);
      add(`${u}-[${bracket(v)}]`, [style]);
      break;
    }
    case "transform":
      if (lower === "none") add("transform-none");
      break;
    case "text-underline-offset": {
      const px = pxValue(v);
      if (px !== undefined && Number.isInteger(px)) add(`underline-offset-${px}`);
      add(`underline-offset-[${bracket(v)}]`);
      break;
    }
    case "text-decoration-thickness": {
      const px = pxValue(v);
      if (px !== undefined && Number.isInteger(px)) add(`decoration-${px}`);
      add(`decoration-[${bracket(v)}]`);
      break;
    }
    case "stroke-width":
      if (/^\d+$/.test(v)) add(`stroke-${v}`);
      add(`stroke-[${bracket(v)}]`);
      break;
    case "object-position":
      add(`object-[${bracket(v)}]`);
      break;
    case "transform-origin":
      add(`origin-[${bracket(v)}]`);
      break;
    case "filter":
    case "backdrop-filter":
      if (lower === "none") add(prop === "filter" ? "filter-none" : "backdrop-filter-none");
      break;
    case "rotate":
    case "scale":
    case "translate":
      add(`${prop}-[${bracket(v)}]`);
      break;
  }

  // Shorthands Tailwind writes as their one longhand that matters: they draw the same.
  const SAME: Record<string, Record<string, string>> = {
    "text-decoration": { none: "no-underline", underline: "underline", "line-through": "line-through", overline: "overline" },
    "list-style": { none: "list-none", disc: "list-disc", decimal: "list-decimal" },
    flex: { "1 1 0": "flex-1", "1 1 0px": "flex-1", "1 1 0%": "flex-1" },
  };
  const equivalent = SAME[prop]?.[lower];
  if (equivalent) same(equivalent);

  const keyword = KEYWORDS[prop];
  if (keyword && /^[a-z-]+( [a-z-]+)?$|^[\d. %a-z]+$/.test(lower)) {
    const cls = typeof keyword === "string" ? keyword.replace("$", lower.replace(/\s+/g, "-")) : keyword[lower];
    if (cls) add(cls);
  }
  return out;
}

const BORDER_STYLES = new Set(["none", "hidden", "dotted", "dashed", "solid", "double", "groove", "ridge", "inset", "outset"]);
const isLength = (s: string) => /^(thin|medium|thick|0|-?[\d.]+[a-z%]*|calc\(.*\))$/i.test(s);

/**
 * Shorthands as their longhands, so each gets its own class: `padding: 12px 24px` →
 * padding-block and padding-inline, `border: 1px solid #ddd` → width, style and color.
 */
function longhands(prop: string, value: string): StyleEntry[] {
  const v = value.trim();
  if (prop === "padding" || prop === "margin" || prop === "inset") {
    const parts = splitTop(v, " ");
    if (parts.length >= 2 && parts.length <= 4) {
      const [t, r = t, b = t, l = r] = parts;
      const side = (s: string) => (prop === "inset" ? s : `${prop}-${s}`);
      const out: StyleEntry[] = [];
      if (t === b) out.push([`${prop}-block`, t]);
      else out.push([side("top"), t], [side("bottom"), b]);
      if (l === r) out.push([`${prop}-inline`, r]);
      else out.push([side("right"), r], [side("left"), l]);
      return out;
    }
  }
  if (prop === "gap") {
    const [row, col] = splitTop(v, " ");
    if (col)
      return [
        ["row-gap", row],
        ["column-gap", col],
      ];
  }
  if (prop === "border-radius" && !v.includes("/")) {
    const parts = splitTop(v, " ");
    if (parts.length >= 2 && parts.length <= 4) {
      const [tl, tr = tl, br = tl, bl = tr] = parts;
      return [
        ["border-top-left-radius", tl],
        ["border-top-right-radius", tr],
        ["border-bottom-right-radius", br],
        ["border-bottom-left-radius", bl],
      ];
    }
  }
  if (prop === "background" && splitTop(v, ",").length === 1 && splitTop(v, " ").length === 1) {
    return [[/^(url|[\w-]*gradient)\(/i.test(v) ? "background-image" : "background-color", v]];
  }
  if (prop === "outline") {
    const parts = splitTop(v, " ");
    if (v === "none" || v === "0") return [["outline-style", "none"]];
    const style = parts.find((p) => BORDER_STYLES.has(p.toLowerCase()));
    const width = parts.find((p) => p !== style && isLength(p));
    const color = parts.find((p) => p !== style && p !== width);
    if (parts.length <= 3 && style && parts.every((p) => p === style || p === width || p === color)) {
      // Tailwind's outline widths are solid unless a style says otherwise.
      const solid = style.toLowerCase() === "solid" && width;
      return [
        ...(solid ? [] : ([["outline-style", style]] as StyleEntry[])),
        ...(width ? ([["outline-width", width]] as StyleEntry[]) : []),
        ...(color ? ([["outline-color", color]] as StyleEntry[]) : []),
      ];
    }
  }
  const border = /^border(?:-(top|right|bottom|left))?$/.exec(prop);
  if (border) {
    const side = border[1] ? `-${border[1]}` : "";
    if (v === "none" || v === "0") return [[`border${side}-width`, "0"]];
    const parts = splitTop(v, " ");
    const style = parts.find((p) => BORDER_STYLES.has(p.toLowerCase()));
    const width = parts.find((p) => p !== style && isLength(p));
    const color = parts.find((p) => p !== style && p !== width);
    if (parts.length <= 3 && parts.every((p) => p === style || p === width || p === color)) {
      const out: StyleEntry[] = [[`border${side}-width`, width ?? "medium"]];
      // Preflight makes borders solid already; any other style needs saying.
      if (style && style.toLowerCase() !== "solid") out.push([`border${side}-style`, style]);
      if (!style) out.push([`border${side}-style`, "none"]);
      if (color) out.push([`border${side}-color`, color]);
      return out;
    }
  }
  if (prop === "font-weight") {
    const n = ({ normal: "400", bold: "700" } as Record<string, string>)[v.toLowerCase()];
    if (n) return [[prop, n]];
  }
  if (prop === "font") return fontLonghands(v) ?? [[prop, v]];
  if (prop === "overflow") {
    const [x, y] = splitTop(v, " ");
    if (y)
      return [
        ["overflow-x", x],
        ["overflow-y", y],
      ];
  }
  return [[prop, v]];
}

/**
 * `font: italic 600 14px/1.4 Inter, sans-serif` as its longhands. The shorthand resets weight
 * and line height when it leaves them out, so those are always said.
 */
function fontLonghands(v: string): StyleEntry[] | null {
  const parts = splitTop(v, " ");
  const at = parts.findIndex((p) =>
    /^(\.?\d[\d.]*[a-z%]+|0|(xx?-)?(small|large)|medium|smaller|larger|xxx-large|var\(--[\w-]+\))(\/.+)?$/i.test(p),
  );
  if (at < 0 || at === parts.length - 1) return null;
  let style: string | undefined;
  let weight = "400";
  for (const p of parts.slice(0, at)) {
    const k = p.toLowerCase();
    if (k === "italic" || k === "oblique") style = k;
    else if (/^\d{3}$/.test(k) || k === "bold" || k === "bolder" || k === "lighter") weight = k === "bold" ? "700" : k;
    else if (k !== "normal") return null; // small-caps, condensed and the like: leave it whole
  }
  const [size, lineHeight = "normal"] = parts[at].split("/");
  return [
    ...(style ? ([["font-style", style]] as StyleEntry[]) : []),
    ["font-weight", weight],
    ["font-size", size],
    ["line-height", lineHeight],
    ["font-family", parts.slice(at + 1).join(" ")],
  ];
}

/** A box shorthand as every side's own longhand, for when one side is set again later. */
function sideLonghands(prop: string, value: string): StyleEntry[] | null {
  const parts = splitTop(value, " ");
  if (/!important/i.test(value)) return null;
  if (prop === "padding" || prop === "margin" || prop === "inset") {
    if (parts.length > 4) return null;
    const [t, r = t, b = t, l = r] = parts;
    const name = (side: string) => (prop === "inset" ? side : `${prop}-${side}`);
    return [
      [name("top"), t],
      [name("right"), r],
      [name("bottom"), b],
      [name("left"), l],
    ];
  }
  if (prop === "gap" && parts.length <= 2)
    return [
      ["row-gap", parts[0]],
      ["column-gap", parts[1] ?? parts[0]],
    ];
  if (prop === "overflow" && parts.length <= 2)
    return [
      ["overflow-x", parts[0]],
      ["overflow-y", parts[1] ?? parts[0]],
    ];
  if (prop === "border-radius" && parts.length === 1)
    return ["top-left", "top-right", "bottom-right", "bottom-left"].map((c) => [`border-${c}-radius`, parts[0]]);
  return null;
}

/**
 * The declarations as longhands where we know how, each once, as the cascade leaves them: a
 * later declaration replaces what it covers. A shorthand we keep whole that a later longhand
 * partly overrides can't be classes (Tailwind orders classes its own way), so the pair stays an
 * inline style, in order.
 */
function resolve(style: StyleEntry[]): { entries: StyleEntry[]; inline: StyleEntry[] } {
  const out: StyleEntry[] = [];
  const drop = (prop: string) => {
    for (let i = out.length - 1; i >= 0; i--) if (out[i][0] === prop || isCoveredBy(out[i][0], prop)) out.splice(i, 1);
  };
  for (const [p, v] of style) {
    drop(p);
    for (const [lp, lv] of longhands(p, v)) {
      // `padding: 16px; padding-top: 8px`: the padding becomes its sides, and the top is replaced.
      const whole = out.findIndex(([q]) => isCoveredBy(lp, q));
      const sides = whole >= 0 ? sideLonghands(out[whole][0], out[whole][1]) : null;
      if (sides) out.splice(whole, 1, ...sides);
      drop(lp);
      out.push([lp, lv]);
    }
  }
  const pinned = new Set<number>();
  out.forEach(([p], i) => {
    for (let j = i + 1; j < out.length; j++) if (isCoveredBy(out[j][0], p)) pinned.add(i).add(j);
  });
  return { entries: out.filter((_, i) => !pinned.has(i)), inline: out.filter((_, i) => pinned.has(i)) };
}

/** The class for one declaration, checked against Tailwind; null when Tailwind can't say it. */
function classFor(tw: TailwindEngine, prop: string, value: string, el: Set<string>): string | null {
  const important = /\s*!important\s*$/i.exec(value);
  const v = important ? value.slice(0, important.index).trim() : value.trim();
  const key = `${prop}:${v}${important ? "!" : ""}|${prop === "font-size" && el.has("line-height") ? "l" : ""}`;
  const hit = tw.cache.get(key);
  if (hit !== undefined) return hit?.[0] ?? null;
  const arbitrary = arbitraryProperty(prop, v);
  const expected = declarations(tw, arbitrary);
  let found: string | null = null;
  if (expected) {
    for (const o of options(tw, prop, v, el)) {
      if (means(tw, o.cls, expected, o.extra, o.trust)) {
        found = o.cls;
        break;
      }
    }
    const pretty = arbitraryProperty(prop, v, true);
    found ??= means(tw, pretty, expected) ? pretty : arbitrary;
    if (important) found += "!";
  }
  tw.cache.set(key, found ? [found] : null);
  return found;
}

/** Pairs and sets that say the same as one class, so `w-12 h-12` reads `size-12`. */
const JOINS: [string[], string][] = [
  [["top", "right", "bottom", "left"], "inset"],
  [["inset-x", "inset-y"], "inset"],
  [["top", "bottom"], "inset-y"],
  [["left", "right"], "inset-x"],
  [["pt", "pb"], "py"],
  [["pl", "pr"], "px"],
  [["px", "py"], "p"],
  [["mt", "mb"], "my"],
  [["ml", "mr"], "mx"],
  [["mx", "my"], "m"],
  [["gap-x", "gap-y"], "gap"],
  [["w", "h"], "size"],
  [["rounded-tl", "rounded-tr"], "rounded-t"],
  [["rounded-bl", "rounded-br"], "rounded-b"],
  [["rounded-t", "rounded-b"], "rounded"],
];

function join(classes: string[], tw?: TailwindEngine): string[] {
  let list = [...classes];
  for (const [parts, whole] of JOINS) {
    const values = parts.map((p) => {
      const re = new RegExp(`^(-?)${p.replace(/[-]/g, "\\-")}-(.+)$`);
      return list.map((c) => re.exec(c)).find(Boolean);
    });
    if (values.some((m) => !m)) continue;
    const [first] = values as RegExpExecArray[];
    if (!values.every((m) => m![1] === first[1] && m![2] === first[2])) continue;
    // Only when nothing else sets the same thing (rounded-t-lg with rounded-tl-… left over, say).
    const joined = `${first[1]}${whole}-${first[2]}`;
    if (
      tw &&
      !sameAs(
        tw,
        joined,
        values.map((m) => m![0]),
      )
    )
      continue;
    const used = new Set(values.map((m) => m![0]));
    list = list.filter((c) => !used.has(c));
    list.push(joined);
  }
  // A named size with its line height: `text-sm leading-5` → `text-sm/5`.
  const size = tw && list.find((c) => /^text-[\w.-]+$/.test(c) && tw.vars.has(`--${c}`));
  const leading = list.find((c) => /^leading-(?!\[)[\w.-]+$/.test(c) || /^leading-\[[^\]]+\]$/.test(c));
  if (tw && size && leading) {
    const joined = `${size}/${leading.slice("leading-".length).replace(/^\[(.*)\]$/, "[$1]")}`;
    if (sameAs(tw, joined, [size, leading])) list = [...list.filter((c) => c !== size && c !== leading), joined];
  }
  return list;
}

/** Does one class compile to what several did, together? */
function sameAs(tw: TailwindEngine, one: string, parts: string[]): boolean {
  const got = declarations(tw, one);
  if (!got) return false;
  const want = new Map<string, string>();
  for (const p of parts) for (const [k, v] of declarations(tw, p) ?? []) want.set(k, v);
  // Logical sides (padding-inline) and physical ones (padding-left/right) both appear; compare values.
  return [...got.values()].sort().join(";") === [...new Set(want.values())].sort().join(";") || equalMaps(got, want);
}

const equalMaps = (a: Map<string, string>, b: Map<string, string>) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);

/** `truncate` and `line-clamp-N` for the declarations that make them. */
function trios(style: StyleEntry[]): { classes: string[]; style: StyleEntry[] } {
  const get = (p: string) =>
    style
      .find(([k]) => k === p)?.[1]
      .trim()
      .toLowerCase();
  const drop = (props: string[]) => style.filter(([k]) => !props.includes(k));
  const clamp = get("-webkit-line-clamp");
  if (
    clamp &&
    /^\d+$/.test(clamp) &&
    get("display") === "-webkit-box" &&
    get("-webkit-box-orient") === "vertical" &&
    get("overflow") === "hidden"
  ) {
    return {
      classes: [`line-clamp-${clamp}`],
      style: drop(["-webkit-line-clamp", "display", "-webkit-box-orient", "overflow", "line-clamp"]),
    };
  }
  if (get("overflow") === "hidden" && get("text-overflow") === "ellipsis" && get("white-space") === "nowrap") {
    return { classes: ["truncate"], style: drop(["overflow", "text-overflow", "white-space"]) };
  }
  return { classes: [], style };
}

/** Tailwind's preflight resets more than the editor does; put back what a design relies on. */
function preflight(tag: string, style: StyleEntry[]): string[] {
  const has = (re: RegExp) => style.some(([p]) => re.test(p));
  const out: string[] = [];
  if (tag === "button" && !has(/^cursor$/)) out.push("cursor-pointer");
  if (tag === "ul" || tag === "ol") {
    if (!has(/^list-style/)) out.push(tag === "ul" ? "list-disc" : "list-decimal");
    if (!has(/^padding/)) out.push("ps-10");
    if (!has(/^margin/)) out.push("my-[1em]");
  }
  return out;
}

/** Classes for one set of declarations (the base, or one breakpoint or state). */
function classesOf(tw: TailwindEngine, style: StyleEntry[], prefix: string, el: Set<string>) {
  const { classes, style: left } = trios(style);
  const { entries, inline } = resolve(left);
  const out = [...classes];
  const rest: StyleEntry[] = [...inline];
  const has = new Set([...el, ...entries.map(([p]) => p)]);
  for (const [p, v] of entries) {
    const cls = classFor(tw, p, v, has);
    if (cls) out.push(cls);
    else rest.push([p, v]);
  }
  return { classes: join(out, tw).map((c) => prefix + c), rest };
}

/**
 * Classes for one element. What Tailwind can't say at all (a value it can't parse) stays in
 * `rest` (an inline style) and `restOverrides` (a plain rule).
 */
export function tailwindClasses(
  tw: TailwindEngine,
  tag: string,
  style: StyleEntry[],
  overrides: [OverrideKey, StyleEntry[]][] = [],
): { classes: string[]; rest: StyleEntry[]; restOverrides: [OverrideKey, StyleEntry[]][] } {
  const el = new Set(style.map(([p]) => p));
  const base = classesOf(tw, style, "", el);
  const classes = [...preflight(tag, style), ...base.classes];
  const restOverrides: [OverrideKey, StyleEntry[]][] = [];
  for (const [key, entries] of overrides) {
    const o = classesOf(tw, entries, TAILWIND_VARIANTS[key], new Set([...el, ...entries.map(([p]) => p)]));
    classes.push(...o.classes);
    if (o.rest.length) restOverrides.push([key, o.rest]);
  }
  // Prettier's Tailwind plugin order: unknown classes first, then Tailwind's own order.
  const sorted = tw.ds
    .getClassOrder([...new Set(classes)])
    .sort(([, a], [, b]) => (a === null ? (b === null ? 0 : -1) : b === null ? 1 : a < b ? -1 : a > b ? 1 : 0))
    .map(([c]) => c);
  return { classes: sorted, rest: base.rest, restOverrides };
}

/** Code for one layer (or frame) with Tailwind classes; css holds the theme and what classes can't. */
export function exportTailwind(doc: Y.Doc, id: string, tokensCss: string, tw: TailwindEngine): ExportedCode {
  const n = getNode(doc, id);
  if (n?.get("type") !== "element") throw new Error(`Unknown layer id "${id}".`);
  const frameCss = isFrame(n) ? frameInfo(doc, id).css.trim() : "";
  const base = cleanReader(doc);
  const values: string[] = [];
  const leftover: string[] = [];
  const used = new Set<string>();
  let count = 0;
  const read: Reader = (nid) => {
    const v = base(nid);
    if (!v || v.type === "text") return v;
    const overrides = OVERRIDE_KEYS.flatMap((k): [OverrideKey, StyleEntry[]][] => {
      const raw = v.attrs.find(([a]) => a === overrideAttr(k))?.[1];
      return raw ? [[k, parseStyle(raw)]] : [];
    });
    for (const [, x] of [...v.style, ...overrides.flatMap(([, e]) => e)]) values.push(x);
    const { classes, rest, restOverrides } = tailwindClasses(tw, v.tag, v.style, overrides);
    const existing = v.attrs.find(([k]) => k === "class")?.[1];
    for (const c of classes) used.add(c);
    const all = [...classes, ...(existing ? [existing] : [])];
    if (restOverrides.length) {
      // Only for values Tailwind can't parse: a class of our own, with a plain rule.
      const cls = `layer-${++count}`;
      all.push(cls);
      for (const [key, entries] of restOverrides) {
        const { breakpoint, state } = splitOverrideKey(key);
        const rule = `.${cls}${state ? stateOf(state)!.pseudo : ""} {\n${entries.map(([p, x]) => `  ${p}: ${x};`).join("\n")}\n}`;
        leftover.push(breakpoint ? `@media (max-width: ${breakpointOf(breakpoint)!.max}px) {\n${rule.replace(/^/gm, "  ")}\n}` : rule);
      }
    }
    const attrs = v.attrs.filter(([k]) => k !== "class" && !isOverrideAttr(k));
    return { ...v, attrs: all.length ? [["class", all.join(" ")], ...attrs] : attrs, style: rest };
  };
  const html = serialize(read, id, { ids: false });
  const { global, scoped } = splitFrameCss(frameCss);
  // What the classes compile to says which theme tokens they need: `rounded-lg` for a 20px
  // corner needs the design's --radius-lg, though the layer said 20px.
  const classCss = tw.ds.candidatesToCss([...used]).join("\n");
  const tokens = usedTokens(tokensCss, values.join("\n"), classCss, frameCss);
  const themed = tokens.filter((t) => tw.themed.has(t.name));
  const plain = tokens.filter((t) => !tw.themed.has(t.name));
  const extras = tokenExtras(tokensCss, new Set(tokens.map((t) => t.name)), html);
  const css = [
    extras.fonts,
    global,
    themeBlock(themed),
    plain.length ? `:root {\n${plain.map((t) => `  ${t.name}: ${t.value};`).join("\n")}\n}` : "",
    extras.modes,
    scoped,
    ...leftover,
    html.includes("data-p") ? PARAGRAPH_CSS : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  return { html, css };
}
