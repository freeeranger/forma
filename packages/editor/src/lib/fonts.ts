/**
 * The interface's fonts: a family and a size for its text, and for code (CSS, values, the chat's code
 * blocks). Kept in this browser like the theme (lib/appearance.ts), so every design and window on this
 * origin shares them; public/theme.js applies them before the first paint, this keeps them current.
 *
 * They're CSS variables on <html> (styles/index.css): --of-font and --of-mono name the families, with the
 * defaults behind them; --of-text-scale scales the interface's type scale (12px text is the default);
 * --of-code-size is code's size.
 */
import { create } from "zustand";

export type Fonts = {
  /** Null: the system's interface font. */
  ui: string | null;
  uiSize: number;
  /** Null: the system's monospaced font. */
  code: string | null;
  codeSize: number;
};

const KEY = "forma-fonts"; // public/theme.js reads the same key
export const DEFAULT_FONTS: Fonts = { ui: null, uiSize: 12, code: null, codeSize: 11 };
export const UI_SIZES = { min: 10, max: 16 } as const;
export const CODE_SIZES = { min: 9, max: 20 } as const;

/** What the family falls back to (styles/index.css has the same). */
export const UI_FALLBACK = "system-ui, ui-sans-serif, sans-serif";
export const CODE_FALLBACK = "ui-monospace, monospace";

const clamp = (n: unknown, { min, max }: { min: number; max: number }, d: number) =>
  typeof n === "number" && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : d;
const family = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : null);

function stored(): Fonts {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Fonts> | null;
    if (!v || typeof v !== "object") return DEFAULT_FONTS;
    return {
      ui: family(v.ui),
      uiSize: clamp(v.uiSize, UI_SIZES, DEFAULT_FONTS.uiSize),
      code: family(v.code),
      codeSize: clamp(v.codeSize, CODE_SIZES, DEFAULT_FONTS.codeSize),
    };
  } catch {
    return DEFAULT_FONTS;
  }
}

export const useFonts = create<Fonts>(stored);

/** How much larger the interface's text is than the default (1 = 12px). Side panels widen by as much. */
export const textScale = (f: Pick<Fonts, "uiSize"> = useFonts.getState()) => f.uiSize / DEFAULT_FONTS.uiSize;

/** A family for CSS, quoted, then the fallbacks. */
export const stack = (name: string, fallback: string) => `"${name.replace(/["\\]/g, "\\$&")}", ${fallback}`;

function apply() {
  const f = useFonts.getState();
  const s = document.documentElement.style;
  const set = (prop: string, value: string | null) => (value === null ? s.removeProperty(prop) : s.setProperty(prop, value));
  set("--of-font", f.ui && stack(f.ui, UI_FALLBACK));
  set("--of-mono", f.code && stack(f.code, CODE_FALLBACK));
  set("--of-text-scale", f.uiSize === DEFAULT_FONTS.uiSize ? null : String(f.uiSize / DEFAULT_FONTS.uiSize));
  set("--of-code-size", f.codeSize === DEFAULT_FONTS.codeSize ? null : `${f.codeSize}px`);
}

export function setFonts(change: Partial<Fonts>) {
  const next = { ...useFonts.getState(), ...change };
  useFonts.setState(next);
  try {
    const changed = Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== DEFAULT_FONTS[k as keyof Fonts]));
    if (Object.keys(changed).length) localStorage.setItem(KEY, JSON.stringify(changed));
    else localStorage.removeItem(KEY);
  } catch {
    // storage blocked: the fonts still change for this page
  }
  apply();
}

/** Once, at startup: and when another window changes them. */
export function installFonts() {
  apply();
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY && e.key !== null) return;
    useFonts.setState(stored());
    apply();
  });
}

// ---------- the fonts on this computer ----------

type LocalFont = { family: string };
type WithLocalFonts = { queryLocalFonts?: () => Promise<LocalFont[]> };

export type FontList = {
  families: string[];
  /** The browser can't list them (no Local Font Access): `families` are the common ones found here. */
  partial: boolean;
};

/** Families many systems have: what's offered where the browser can't list the installed fonts. */
const COMMON = [
  "Arial",
  "Avenir",
  "Avenir Next",
  "Baskerville",
  "Cantarell",
  "Calibri",
  "Cambria",
  "Cascadia Code",
  "Cascadia Mono",
  "Consolas",
  "Courier New",
  "DejaVu Sans",
  "DejaVu Sans Mono",
  "DejaVu Serif",
  "Fira Code",
  "Fira Mono",
  "Fira Sans",
  "Geist",
  "Geist Mono",
  "Georgia",
  "Gill Sans",
  "Helvetica",
  "Helvetica Neue",
  "IBM Plex Mono",
  "IBM Plex Sans",
  "Inter",
  "JetBrains Mono",
  "Liberation Mono",
  "Liberation Sans",
  "Liberation Serif",
  "Lucida Grande",
  "Menlo",
  "Monaco",
  "Noto Sans",
  "Noto Sans Mono",
  "Noto Serif",
  "Open Sans",
  "Optima",
  "Palatino",
  "Roboto",
  "Roboto Mono",
  "SF Mono",
  "SF Pro",
  "SF Pro Display",
  "SF Pro Text",
  "Segoe UI",
  "Segoe UI Variable",
  "Source Code Pro",
  "Source Sans 3",
  "Tahoma",
  "Times New Roman",
  "Trebuchet MS",
  "Ubuntu",
  "Ubuntu Mono",
  "Verdana",
];

let ctx: CanvasRenderingContext2D | null | undefined;
function context() {
  if (ctx === undefined) ctx = document.createElement("canvas").getContext("2d");
  return ctx;
}
const width = (font: string, text: string) => {
  const c = context()!;
  c.font = font;
  return c.measureText(text).width;
};

/** Is this family installed? Its letters differ from every generic family's when it is. */
function present(name: string): boolean {
  if (!context()) return false;
  const text = "mmmmmmmmmmlli10WQ@";
  return ["monospace", "serif", "sans-serif"].some((g) => width(`72px ${g}`, text) !== width(`72px ${stack(name, g)}`, text));
}

const monoCache = new Map<string, boolean>();
/** Are this family's letters all one width (a font for code)? */
export function isMonospaced(name: string): boolean {
  let mono = monoCache.get(name);
  if (mono === undefined) {
    mono =
      !!context() &&
      Math.abs(width(`40px ${stack(name, "sans-serif")}`, "iiiiiiii") - width(`40px ${stack(name, "sans-serif")}`, "MMMMMMMM")) < 1;
    monoCache.set(name, mono);
  }
  return mono;
}

/** Fonts of symbols, not letters: their names are shown in the interface's font, or they'd be unreadable. */
export const isSymbolFont = (name: string) =>
  /dingbat|symbol|wingding|webding|emoji|icons?\b|awesome|marlett|mt extra|^d050000l$/i.test(name);

let listing: Promise<FontList> | null = null;

/**
 * The font families on this computer, sorted. The desktop app (and Chromium browsers, once you allow it)
 * lists them all; elsewhere it's the common families that turn out to be installed.
 */
export function installedFonts(): Promise<FontList> {
  listing ??= (async () => {
    const query = (window as unknown as WithLocalFonts).queryLocalFonts;
    if (query) {
      try {
        const fonts = await query();
        const families = [...new Set(fonts.map((f) => f.family.trim()).filter(Boolean))];
        // Hidden system faces (".SF NS", "#Emoji") aren't for picking.
        const shown = families.filter((f) => !/^[.#]/.test(f)).sort((a, b) => a.localeCompare(b));
        if (shown.length) return { families: shown, partial: false };
      } catch {
        // not allowed: fall back to the common ones
      }
    }
    return { families: COMMON.filter(present).sort((a, b) => a.localeCompare(b)), partial: true };
  })();
  const pending = listing;
  // A refusal (the browser asked, and you said no) may change next time: ask again then.
  void pending.then((l) => {
    if (l.partial && listing === pending) listing = null;
  });
  return pending;
}
