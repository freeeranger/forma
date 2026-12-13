/**
 * Figma import: turns a Figma file (REST API JSON from GET /v1/files/:key)
 * into frames of HTML with inline styles.
 *
 * It runs in two pure phases so it works anywhere (browser or server):
 * `figmaNeeds` lists what must be fetched (image fills, nodes to export as
 * SVG), the caller fetches those, and `convertFigma` builds the HTML.
 * `insertFigmaImport` then adds the result to a design.
 *
 * Mapping: auto layout → flexbox; everything else → position:absolute.
 * Fills, strokes, radii and effects → background, border/outline,
 * border-radius, box-shadow/filter. Vectors (and icon-like groups) → inline
 * SVG exported by Figma. Components → data-component / data-instance /
 * data-ref, with layer ids derived from Figma ids so instances stay linked.
 */
import type * as Y from "yjs";
import { isValidId } from "./ids";
import { createFrame, setStyles, type OpResult } from "./ops";
import { createPage, listPages } from "./pages";

// ---------- Figma REST types (only what the converter reads) ----------

export type FigmaColor = { r: number; g: number; b: number; a?: number };
export type FigmaVector = { x: number; y: number };
export type FigmaRect = { x: number; y: number; width: number; height: number };
export type FigmaTransform = [[number, number, number], [number, number, number]];

export type FigmaPaint = {
  type: "SOLID" | "GRADIENT_LINEAR" | "GRADIENT_RADIAL" | "GRADIENT_ANGULAR" | "GRADIENT_DIAMOND" | "IMAGE" | (string & {});
  visible?: boolean;
  opacity?: number;
  blendMode?: string;
  color?: FigmaColor;
  gradientHandlePositions?: FigmaVector[];
  gradientStops?: { position: number; color: FigmaColor }[];
  scaleMode?: "FILL" | "FIT" | "TILE" | "STRETCH";
  imageRef?: string;
  imageTransform?: FigmaTransform;
  scalingFactor?: number;
};

export type FigmaEffect = {
  type: "DROP_SHADOW" | "INNER_SHADOW" | "LAYER_BLUR" | "BACKGROUND_BLUR" | (string & {});
  visible?: boolean;
  radius?: number;
  color?: FigmaColor;
  offset?: FigmaVector;
  spread?: number;
};

export type FigmaTypeStyle = {
  fontFamily?: string;
  fontPostScriptName?: string | null;
  fontWeight?: number;
  fontSize?: number;
  italic?: boolean;
  textAlignHorizontal?: "LEFT" | "CENTER" | "RIGHT" | "JUSTIFIED";
  textAlignVertical?: "TOP" | "CENTER" | "BOTTOM";
  letterSpacing?: number;
  lineHeightPx?: number;
  lineHeightPercentFontSize?: number;
  lineHeightUnit?: "PIXELS" | "FONT_SIZE_%" | "INTRINSIC_%";
  textCase?: "ORIGINAL" | "UPPER" | "LOWER" | "TITLE" | "SMALL_CAPS" | "SMALL_CAPS_FORCED";
  textDecoration?: "NONE" | "UNDERLINE" | "STRIKETHROUGH";
  textAutoResize?: "NONE" | "WIDTH_AND_HEIGHT" | "HEIGHT" | "TRUNCATE";
  textTruncation?: "DISABLED" | "ENDING";
  maxLines?: number;
  hyperlink?: { type: "URL" | "NODE"; url?: string; nodeID?: string };
  fills?: FigmaPaint[];
};

export type FigmaNodeType =
  | "DOCUMENT"
  | "CANVAS"
  | "FRAME"
  | "GROUP"
  | "SECTION"
  | "COMPONENT"
  | "COMPONENT_SET"
  | "INSTANCE"
  | "RECTANGLE"
  | "ELLIPSE"
  | "TEXT"
  | "VECTOR"
  | "BOOLEAN_OPERATION"
  | "STAR"
  | "LINE"
  | "REGULAR_POLYGON"
  | "SLICE";

type Sizing = "FIXED" | "HUG" | "FILL";

export interface FigmaNode {
  id: string;
  name: string;
  type: FigmaNodeType | (string & {});
  visible?: boolean;
  children?: FigmaNode[];
  absoluteBoundingBox?: FigmaRect | null;
  /** Only with geometry=paths. */
  size?: FigmaVector;
  /** Only with geometry=paths. */
  relativeTransform?: FigmaTransform;
  /** Radians, counter-clockwise. */
  rotation?: number;
  opacity?: number;
  blendMode?: string;
  isMask?: boolean;
  fills?: FigmaPaint[];
  strokes?: FigmaPaint[];
  strokeWeight?: number;
  individualStrokeWeights?: { top: number; right: number; bottom: number; left: number };
  strokeAlign?: "INSIDE" | "OUTSIDE" | "CENTER";
  strokeDashes?: number[];
  strokeCap?: string;
  cornerRadius?: number;
  rectangleCornerRadii?: [number, number, number, number];
  arcData?: { startingAngle: number; endingAngle: number; innerRadius: number };
  clipsContent?: boolean;
  effects?: FigmaEffect[];
  layoutMode?: "NONE" | "HORIZONTAL" | "VERTICAL" | "GRID";
  layoutWrap?: "NO_WRAP" | "WRAP";
  itemSpacing?: number;
  counterAxisSpacing?: number;
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  paddingLeft?: number;
  primaryAxisAlignItems?: "MIN" | "CENTER" | "MAX" | "SPACE_BETWEEN";
  counterAxisAlignItems?: "MIN" | "CENTER" | "MAX" | "BASELINE";
  counterAxisAlignContent?: "AUTO" | "SPACE_BETWEEN";
  primaryAxisSizingMode?: "FIXED" | "AUTO";
  counterAxisSizingMode?: "FIXED" | "AUTO";
  strokesIncludedInLayout?: boolean;
  layoutSizingHorizontal?: Sizing;
  layoutSizingVertical?: Sizing;
  layoutPositioning?: "AUTO" | "ABSOLUTE";
  layoutAlign?: "INHERIT" | "STRETCH" | "MIN" | "CENTER" | "MAX";
  layoutGrow?: number;
  minWidth?: number | null;
  maxWidth?: number | null;
  minHeight?: number | null;
  maxHeight?: number | null;
  characters?: string;
  style?: FigmaTypeStyle;
  characterStyleOverrides?: number[];
  styleOverrideTable?: Record<string, FigmaTypeStyle>;
  componentId?: string;
}

export type FigmaFile = {
  name?: string;
  document: FigmaNode;
  components?: Record<string, { key?: string; name: string; componentSetId?: string }>;
};

// ---------- public API ----------

export type FigmaOptions = {
  /** Only import these nodes (a page id imports the whole page); default: every page. */
  nodeIds?: string[];
  /** Prefix for layer ids (default "fg"). Use a fresh one to import the same file twice into one design. */
  idPrefix?: string;
};

export type FigmaNeeds = { imageRefs: string[]; svgNodeIds: string[] };
export type FigmaAssets = {
  /** imageRef → src to use in the HTML. */
  images: Record<string, string>;
  /** Node id → SVG markup exported by Figma (use_absolute_bounds=true). */
  svgs: Record<string, string>;
};

export type FigmaFrame = {
  /** Figma node id the frame came from. */
  figmaId: string;
  name: string;
  /** Content of the frame root (createFrame's html). */
  html: string;
  /** Frame CSS (web font @imports). */
  css: string;
  /** Root styles createFrame doesn't set (auto layout, padding, radius, border…): apply with setStyles. */
  style: Record<string, string>;
  x: number;
  y: number;
  width: number;
  height?: number;
  background?: string;
};
export type FigmaImport = {
  name?: string;
  pages: { figmaId: string; name: string; frames: FigmaFrame[] }[];
  warnings: string[];
};

/** Phase 1: what has to be fetched before converting. */
export function figmaNeeds(file: FigmaFile, opts: FigmaOptions = {}): FigmaNeeds {
  const images = new Set<string>();
  const svgs = new Set<string>();
  const walk = (n: FigmaNode, root: boolean) => {
    if (n.visible === false || n.type === "SLICE") return;
    if (!(root && isRootContainer(n)) && asSvg(n)) {
      svgs.add(n.id);
      return;
    }
    for (const p of n.fills ?? []) if (p.type === "IMAGE" && p.imageRef && p.visible !== false) images.add(p.imageRef);
    for (const c of n.children ?? []) walk(c, false);
  };
  for (const page of selectPages(file.document, opts.nodeIds)) for (const r of page.roots) walk(r, true);
  return { imageRefs: [...images], svgNodeIds: [...svgs] };
}

/** Phase 2: build the frames. */
export function convertFigma(file: FigmaFile, assets: FigmaAssets, opts: FigmaOptions = {}): FigmaImport {
  return new Converter(file, assets, opts).run();
}

/** Figma URL (figma.com/file|design|proto/KEY/…?node-id=1-2) or bare file key. */
export function parseFigmaUrl(urlOrKey: string): { key: string; nodeId?: string } {
  const s = urlOrKey.trim();
  if (/^[A-Za-z0-9]{10,}$/.test(s)) return { key: s };
  let url: URL;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    throw new Error(`Not a Figma URL or file key: "${urlOrKey}"`);
  }
  if (!/(^|\.)figma\.com$/i.test(url.hostname)) throw new Error(`Not a Figma URL: "${urlOrKey}"`);
  const parts = url.pathname.split("/").filter(Boolean);
  const i = parts.findIndex((p) => /^(file|design|proto|board|slides|deck)$/.test(p));
  let key = i >= 0 ? parts[i + 1] : undefined;
  if (!key) throw new Error(`No file key in Figma URL: "${urlOrKey}"`);
  if (parts[i + 2] === "branch" && parts[i + 3]) key = parts[i + 3];
  const node = url.searchParams.get("node-id");
  return node ? { key, nodeId: node.replace(/-/g, ":") } : { key };
}

/** Layer id for a Figma node id: "1:2" → "fg1-2", "I1:2;3:4" → "fgI1-2_3-4" (hashed when too long). */
export function figmaLayerId(figmaId: string, prefix = "fg"): string {
  const id = prefix + figmaId.replace(/:/g, "-").replace(/;/g, "_");
  return isValidId(id) ? id : `${prefix}h${hash(figmaId, 0x811c9dc5)}${hash(figmaId, 0x01000193)}`;
}

/**
 * Add an import to a design: a new page per Figma page (named "<page> (Figma)"
 * when the name is taken), a frame per top-level node, root styles applied.
 */
export function insertFigmaImport(doc: Y.Doc, imp: FigmaImport, origin: unknown): OpResult & { pages: string[] } {
  const ids: string[] = [];
  const pages: string[] = [];
  const warnings = [...imp.warnings];
  doc.transact(() => {
    for (const p of imp.pages) {
      if (!p.frames.length) continue;
      const taken = listPages(doc).some((q) => q.name === p.name);
      const page = createPage(doc, taken ? `${p.name} (Figma)` : p.name, origin).ids[0];
      pages.push(page);
      for (const f of p.frames) {
        const r = createFrame(
          doc,
          {
            name: f.name,
            html: f.css ? `<style>${f.css}</style>${f.html}` : f.html,
            width: f.width,
            height: f.height,
            x: f.x,
            y: f.y,
            background: f.background,
            page,
          },
          origin,
        );
        if (Object.keys(f.style).length) setStyles(doc, r.ids, f.style, origin);
        ids.push(...r.ids);
        for (const w of r.warnings) if (!warnings.includes(w)) warnings.push(w);
      }
    }
  }, origin);
  return { ids, pages, warnings };
}

// ---------- tree selection ----------

const VECTORS = new Set(["VECTOR", "BOOLEAN_OPERATION", "STAR", "REGULAR_POLYGON"]);
const KNOWN = new Set([
  "DOCUMENT",
  "CANVAS",
  "FRAME",
  "GROUP",
  "SECTION",
  "COMPONENT",
  "COMPONENT_SET",
  "INSTANCE",
  "RECTANGLE",
  "ELLIPSE",
  "TEXT",
  "LINE",
  "SLICE",
  ...VECTORS,
]);
/** Top-level nodes whose children go straight into the frame root. */
const isRootContainer = (n: FigmaNode) => n.type === "FRAME" || n.type === "GROUP" || n.type === "COMPONENT_SET";
const visibleKids = (n: FigmaNode) => (n.children ?? []).filter((c) => c.visible !== false && c.type !== "SLICE");

type PagePick = { page: FigmaNode; roots: FigmaNode[] };

/** Canvases and their top-level nodes. Sections are flattened: their children become frames. */
function selectPages(document: FigmaNode, nodeIds?: string[]): PagePick[] {
  const tops = (n: FigmaNode): FigmaNode[] => visibleKids(n).flatMap((c) => (c.type === "SECTION" ? tops(c) : [c]));
  const out: PagePick[] = [];
  for (const page of document.children ?? []) {
    if (page.type !== "CANVAS" || page.visible === false) continue;
    let roots: FigmaNode[];
    if (!nodeIds?.length || nodeIds.includes(page.id)) roots = tops(page);
    else {
      roots = [];
      const find = (n: FigmaNode) => {
        for (const c of n.children ?? []) {
          if (nodeIds.includes(c.id)) roots.push(...(c.type === "SECTION" ? tops(c) : c.visible === false ? [] : [c]));
          else find(c);
        }
      };
      find(page);
    }
    if (roots.length || !nodeIds?.length) out.push({ page, roots });
  }
  return out;
}

const simpleEllipse = (n: FigmaNode) =>
  !n.arcData || (!n.arcData.innerRadius && Math.abs(n.arcData.endingAngle - n.arcData.startingAngle - 2 * Math.PI) < 1e-3);

const simpleLine = (n: FigmaNode) => {
  if (n.strokeCap && n.strokeCap !== "NONE" && n.strokeCap !== "ROUND" && n.strokeCap !== "SQUARE") return false;
  if (n.size || n.relativeTransform || n.rotation) return true;
  const b = n.absoluteBoundingBox;
  return !b || b.width < 0.01 || b.height < 0.01;
};

/** A container drawn only with shapes (at least one real vector): an icon or illustration. */
function iconLike(n: FigmaNode): boolean {
  let vector = false;
  const ok = (c: FigmaNode): boolean => {
    if (c.visible === false) return true;
    if (c.fills?.some((p) => p.type === "IMAGE" && p.visible !== false)) return false;
    if (VECTORS.has(c.type) || c.type === "LINE") {
      vector = true;
      return true;
    }
    if (c.type === "ELLIPSE" || c.type === "RECTANGLE") return true;
    if (c.type === "GROUP") return visibleKids(c).every(ok);
    return false;
  };
  const kids = visibleKids(n);
  return kids.length > 0 && kids.every(ok) && vector;
}

/** Whether a node is drawn from Figma's SVG export instead of HTML. */
function asSvg(n: FigmaNode): boolean {
  if (VECTORS.has(n.type)) return true;
  if (n.type === "LINE") return !simpleLine(n);
  if (n.type === "ELLIPSE") return !simpleEllipse(n);
  if (!KNOWN.has(n.type)) return true;
  if (n.type === "FRAME" || n.type === "GROUP" || n.type === "COMPONENT" || n.type === "INSTANCE") {
    return visibleKids(n).some((c) => c.isMask) || iconLike(n);
  }
  return false;
}

// ---------- CSS values ----------

type St = [string, string][];
type Box = { cx: number; cy: number; w: number; h: number; rot: number };
type Ctx = {
  layout: "NONE" | "HORIZONTAL" | "VERTICAL";
  /** Parent's CSS box (absolute coordinates of its center, unrotated size). */
  box: Box;
  /** Absolute rotation of the parent's coordinate space (deg, clockwise). */
  absRot: number;
  /** Parent border widths: absolute children are placed inside them. */
  border: { l: number; t: number };
  /** The direct instance we're inside: data-ref targets. */
  inst?: { root: string; ids: Set<string> };
};

const num = (n: number) => String(Math.round(n * 100) / 100);
const px = (n: number) => (Math.abs(n) < 0.005 ? "0" : `${num(n)}px`);
const pct = (f: number) => `${num(f * 100)}%`;
const deg = (d: number) => `${num(((d % 360) + 360) % 360)}deg`;
const escAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const styleAttr = (st: St) => (st.length ? ` style="${escAttr(st.map(([k, v]) => `${k}: ${v}`).join("; "))}"` : "");
const attrStr = (attrs: [string, string][]) => attrs.map(([k, v]) => (v === "" ? ` ${k}` : ` ${k}="${escAttr(v)}"`)).join("");

function hash(s: string, seed: number): string {
  let h = seed >>> 0;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(36);
}

function color(c: FigmaColor, opacity = 1): string {
  const a = Math.round((c.a ?? 1) * opacity * 1000) / 1000;
  const [r, g, b] = [c.r, c.g, c.b].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255));
  if (a >= 1) return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

const BLEND: Record<string, string> = {
  MULTIPLY: "multiply",
  SCREEN: "screen",
  OVERLAY: "overlay",
  DARKEN: "darken",
  LIGHTEN: "lighten",
  COLOR_DODGE: "color-dodge",
  COLOR_BURN: "color-burn",
  HARD_LIGHT: "hard-light",
  SOFT_LIGHT: "soft-light",
  DIFFERENCE: "difference",
  EXCLUSION: "exclusion",
  HUE: "hue",
  SATURATION: "saturation",
  COLOR: "color",
  LUMINOSITY: "luminosity",
  LINEAR_DODGE: "plus-lighter",
  LINEAR_BURN: "multiply",
};

const SYSTEM_FONTS = new Set([
  "helvetica",
  "helvetica neue",
  "arial",
  "times",
  "times new roman",
  "georgia",
  "courier",
  "courier new",
  "verdana",
  "tahoma",
  "trebuchet ms",
  "segoe ui",
  "system-ui",
  "menlo",
  "monaco",
  "consolas",
  "new york",
  "apple color emoji",
  "segoe ui emoji",
]);
const isSystemFont = (f: string) => SYSTEM_FONTS.has(f.toLowerCase()) || /^(sf |\.sf)/i.test(f);

function fontStack(family: string): string {
  const generic = /mono|code|courier|consol/i.test(family)
    ? "monospace"
    : /serif/i.test(family) && !/sans/i.test(family)
      ? "serif"
      : "sans-serif";
  return `'${family.replace(/['\\]/g, "")}', ${generic}`;
}

function lineHeight(s: FigmaTypeStyle): string | undefined {
  if (s.lineHeightUnit === "INTRINSIC_%") return "normal";
  if (s.lineHeightUnit === "FONT_SIZE_%" && s.lineHeightPercentFontSize) return num(s.lineHeightPercentFontSize / 100);
  return s.lineHeightPx ? px(s.lineHeightPx) : undefined;
}

const TEXT_CASE: Record<string, [string, string]> = {
  ORIGINAL: ["text-transform", "none"],
  UPPER: ["text-transform", "uppercase"],
  LOWER: ["text-transform", "lowercase"],
  TITLE: ["text-transform", "capitalize"],
  SMALL_CAPS: ["font-variant-caps", "small-caps"],
  SMALL_CAPS_FORCED: ["font-variant-caps", "all-small-caps"],
};
const DECORATION: Record<string, string> = { NONE: "none", UNDERLINE: "underline", STRIKETHROUGH: "line-through" };
const TEXT_ALIGN: Record<string, string> = { LEFT: "left", CENTER: "center", RIGHT: "right", JUSTIFIED: "justify" };
const JUSTIFY: Record<string, string> = { MIN: "flex-start", CENTER: "center", MAX: "flex-end", SPACE_BETWEEN: "space-between" };
const ALIGN: Record<string, string> = { MIN: "flex-start", CENTER: "center", MAX: "flex-end", BASELINE: "baseline" };

// ---------- converter ----------

class Converter {
  private warnings = new Set<string>();
  private fonts = new Map<string, Set<string>>();
  /** Component id → main node, for components that will be in the output. */
  private mains = new Map<string, FigmaNode>();
  private mainIds = new Map<string, Set<string>>();
  private prefix: string;

  constructor(
    private file: FigmaFile,
    private assets: FigmaAssets,
    private opts: FigmaOptions,
  ) {
    this.prefix = opts.idPrefix ?? "fg";
  }

  run(): FigmaImport {
    const picks = selectPages(this.file.document, this.opts.nodeIds);
    if (this.opts.nodeIds?.length && !picks.length) throw new Error(`Node ${this.opts.nodeIds.join(", ")} not found in the Figma file.`);
    const collect = (n: FigmaNode, root: boolean) => {
      if (n.visible === false) return;
      if (n.type === "COMPONENT") this.mains.set(n.id, n);
      if (!(root && isRootContainer(n)) && asSvg(n)) return;
      for (const c of n.children ?? []) collect(c, false);
    };
    for (const p of picks) for (const r of p.roots) collect(r, true);
    const pages = picks.map((p) => ({ figmaId: p.page.id, name: p.page.name, frames: p.roots.map((r) => this.frame(r)) }));
    return { name: this.file.name, pages, warnings: [...this.warnings] };
  }

  private id = (figmaId: string) => figmaLayerId(figmaId, this.prefix);
  private warn = (w: string) => this.warnings.add(w);

  private frame(n: FigmaNode): FigmaFrame {
    this.fonts = new Map();
    const b = n.absoluteBoundingBox ?? { x: 0, y: 0, width: 100, height: 100 };
    const box: Box = { cx: b.x + b.width / 2, cy: b.y + b.height / 2, w: b.width, h: b.height, rot: 0 };
    const base = {
      figmaId: n.id,
      name: n.name,
      x: Math.round(b.x),
      y: Math.round(b.y),
      width: Math.max(1, Math.round(b.width)),
      height: Math.max(1, Math.round(b.height)),
    };
    let html: string;
    let background = "transparent";
    const style: Record<string, string> = {};
    if (isRootContainer(n)) {
      const st: St = [];
      const ctx = this.containerStyle(n, box, st, false);
      html = this.children(n, { ...ctx, absRot: 0, inst: undefined });
      for (const [k, v] of st) {
        if (k === "background") background = v;
        else if (k !== "position" && k !== "overflow") style[k] = v;
      }
    } else {
      html = this.node(n, { layout: "NONE", box, absRot: 0, border: { l: 0, t: 0 } });
    }
    return { ...base, html, css: this.fontCss(), style, background };
  }

  private fontCss(): string {
    const out: string[] = [];
    for (const [family, variants] of [...this.fonts].sort(([a], [b]) => a.localeCompare(b))) {
      if (isSystemFont(family)) continue;
      const vs = [...variants].map((v) => v.split(",").map(Number)).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const spec = vs.some((v) => v[0]) ? `ital,wght@${vs.map((v) => v.join(",")).join(";")}` : `wght@${vs.map((v) => v[1]).join(";")}`;
      out.push(
        `@import url("https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replace(/%20/g, "+")}:${spec}&display=swap");`,
      );
    }
    return out.join("\n");
  }

  private useFont(s: FigmaTypeStyle, base?: FigmaTypeStyle) {
    const family = s.fontFamily ?? base?.fontFamily;
    if (!family) return;
    const weight = Math.round(s.fontWeight ?? base?.fontWeight ?? 400);
    const italic = (s.italic ?? base?.italic) ? 1 : 0;
    if (!this.fonts.has(family)) this.fonts.set(family, new Set());
    this.fonts.get(family)!.add(`${italic},${weight}`);
  }

  // ----- nodes -----

  private node(n: FigmaNode, ctx: Ctx): string {
    if (n.visible === false || n.type === "SLICE") return "";
    const attrs: [string, string][] = [["data-id", this.id(n.id)]];
    let inst = ctx.inst;
    if (inst) {
      const ref = this.refFor(n.id, inst);
      if (ref) attrs.push(["data-ref", this.id(ref)]);
    }
    if (n.type === "INSTANCE") {
      const main = n.componentId ? this.mains.get(n.componentId) : undefined;
      if (main) {
        attrs.push(["data-instance", this.id(main.id)]);
        inst ??= { root: n.id, ids: this.subtreeIds(main) };
      } else {
        const name = (n.componentId && this.file.components?.[n.componentId]?.name) || n.name;
        this.warn(`Main component "${name}" is not in this file (library component?): its instances were imported as plain layers.`);
      }
    }
    if (n.type === "COMPONENT" && !ctx.inst) attrs.push(["data-component", ""]);
    attrs.push(["data-name", n.name]);
    const c: Ctx = { ...ctx, inst };

    if (asSvg(n)) return this.svg(n, c, attrs);
    if (n.type === "TEXT") return this.text(n, c, attrs);
    if (n.type === "LINE") return this.line(n, c, attrs);

    const box = this.boxOf(n, n.type === "GROUP");
    const st: St = [];
    this.place(n, box, c, st);
    const img = this.imageOnly(n);
    if (img) {
      st.push(["object-fit", img.scaleMode === "FIT" ? "contain" : img.scaleMode === "STRETCH" ? "fill" : "cover"]);
      this.containerStyle(n, box, st, true, true);
      const op = (n.opacity ?? 1) * (img.opacity ?? 1);
      const i = st.findIndex(([k]) => k === "opacity");
      if (i >= 0) st.splice(i, 1);
      if (op < 1) st.push(["opacity", num(op)]);
      return `<img${attrStr([...attrs, ["src", this.assets.images[img.imageRef!]], ["alt", n.name]])}${styleAttr(st)}>`;
    }
    const inner = this.containerStyle(n, box, st, true);
    const kids = this.children(n, { ...inner, absRot: ctx.absRot + box.rot, inst });
    return `<div${attrStr(attrs)}${styleAttr(st)}>${kids}</div>`;
  }

  private children(n: FigmaNode, ctx: Ctx): string {
    return (n.children ?? []).map((c) => this.node(c, ctx)).join("");
  }

  /** The main-component node an instance descendant copies: "I<inst>;<a>;<b>" → "I<a>;<b>", "I<inst>;<a>" → "<a>". */
  private refFor(id: string, inst: { root: string; ids: Set<string> }): string | undefined {
    const prefix = `I${inst.root.replace(/^I/, "")};`;
    if (!id.startsWith(prefix)) return undefined;
    const rest = id.slice(prefix.length);
    const main = rest.includes(";") ? `I${rest}` : rest;
    return inst.ids.has(main) ? main : undefined;
  }

  /** Ids of a main component's descendants that are emitted as layers. */
  private subtreeIds(main: FigmaNode): Set<string> {
    let ids = this.mainIds.get(main.id);
    if (ids) return ids;
    ids = new Set();
    const walk = (n: FigmaNode, root: boolean) => {
      if (n.visible === false) return;
      if (!root) ids!.add(n.id);
      if (!asSvg(n)) for (const c of n.children ?? []) walk(c, false);
    };
    walk(main, true);
    this.mainIds.set(main.id, ids);
    return ids;
  }

  /** The node's CSS box: unrotated size, absolute center and clockwise rotation. */
  private boxOf(n: FigmaNode, flat: boolean): Box {
    const b = n.absoluteBoundingBox ?? { x: 0, y: 0, width: n.size?.x ?? 0, height: n.size?.y ?? 0 };
    const cx = b.x + b.width / 2;
    const cy = b.y + b.height / 2;
    const flatBox = { cx, cy, w: b.width, h: b.height, rot: 0 };
    if (flat) return flatBox;
    let rot = n.relativeTransform
      ? (Math.atan2(n.relativeTransform[1][0], n.relativeTransform[0][0]) * 180) / Math.PI
      : n.rotation
        ? (-n.rotation * 180) / Math.PI
        : 0;
    rot = ((((rot + 180) % 360) + 360) % 360) - 180;
    if (Math.abs(rot) < 0.01) return flatBox;
    if (n.size) return { cx, cy, w: n.size.x, h: n.size.y, rot };
    const r = (rot * Math.PI) / 180;
    const c = Math.abs(Math.cos(r));
    const s = Math.abs(Math.sin(r));
    const d = c * c - s * s;
    const w = (b.width * c - b.height * s) / d;
    const h = (b.height * c - b.width * s) / d;
    if (Math.abs(d) < 0.05 || !(w >= 0 && h >= 0)) {
      this.warn(`Couldn't recover the size of rotated layer "${n.name}"; it was imported unrotated at its bounding box.`);
      return flatBox;
    }
    return { cx, cy, w, h, rot };
  }

  private sizing(n: FigmaNode, axis: "h" | "v", ctx: Ctx): Sizing {
    const set = axis === "h" ? n.layoutSizingHorizontal : n.layoutSizingVertical;
    const flow = ctx.layout !== "NONE" && n.layoutPositioning !== "ABSOLUTE";
    if (set) return set === "FILL" && !flow ? "FIXED" : set;
    const primary = ctx.layout === "HORIZONTAL" ? "h" : ctx.layout === "VERTICAL" ? "v" : null;
    if (flow && primary === axis && n.layoutGrow === 1) return "FILL";
    if (flow && primary && primary !== axis && n.layoutAlign === "STRETCH") return "FILL";
    if (n.type === "TEXT") {
      const auto = n.style?.textAutoResize;
      if (auto === "WIDTH_AND_HEIGHT" || (auto === "HEIGHT" && axis === "v")) return "HUG";
    }
    if (n.layoutMode === "HORIZONTAL" || n.layoutMode === "VERTICAL") {
      const own = n.layoutMode === "HORIZONTAL" ? "h" : "v";
      if ((own === axis ? n.primaryAxisSizingMode : n.counterAxisSizingMode) === "AUTO") return "HUG";
    }
    return "FIXED";
  }

  /** Position and size within the parent: a flex item in auto layout, else absolute. */
  private place(n: FigmaNode, box: Box, ctx: Ctx, st: St, noHug = false) {
    const size = (axis: "h" | "v") => {
      const s = this.sizing(n, axis, ctx);
      return noHug && s === "HUG" ? "FIXED" : s;
    };
    const sh = size("h");
    const sv = size("v");
    if (ctx.layout !== "NONE" && n.layoutPositioning !== "ABSOLUTE") {
      const row = ctx.layout === "HORIZONTAL";
      const [ps, cs] = row ? [sh, sv] : [sv, sh];
      const [pDim, cDim] = row ? ["width", "height"] : ["height", "width"];
      const [pSize, cSize] = row ? [box.w, box.h] : [box.h, box.w];
      if (ps === "FIXED") st.push([pDim, px(pSize)]);
      if (cs === "FIXED") st.push([cDim, px(cSize)]);
      st.push(["flex", ps === "FILL" ? "1" : "none"]);
      if (cs === "FILL") st.push(["align-self", "stretch"]);
    } else {
      let dx = box.cx - ctx.box.cx;
      let dy = box.cy - ctx.box.cy;
      if (ctx.absRot) {
        const r = (-ctx.absRot * Math.PI) / 180;
        [dx, dy] = [dx * Math.cos(r) - dy * Math.sin(r), dx * Math.sin(r) + dy * Math.cos(r)];
      }
      st.push(["position", "absolute"]);
      st.push(["left", px(dx + ctx.box.w / 2 - box.w / 2 - ctx.border.l)]);
      st.push(["top", px(dy + ctx.box.h / 2 - box.h / 2 - ctx.border.t)]);
      if (sh !== "HUG") st.push(["width", px(box.w)]);
      else if (n.type !== "TEXT") st.push(["width", "max-content"]);
      if (sv !== "HUG") st.push(["height", px(box.h)]);
    }
    for (const [k, v] of [
      ["min-width", n.minWidth],
      ["max-width", n.maxWidth],
      ["min-height", n.minHeight],
      ["max-height", n.maxHeight],
    ] as const) {
      if (typeof v === "number") st.push([k, px(v)]);
    }
    if (box.rot) st.push(["transform", `rotate(${num(box.rot)}deg)`]);
  }

  /** Own styles of a frame-like node; returns the context for its children. */
  private containerStyle(n: FigmaNode, box: Box, st: St, positioned: boolean, leaf = false): Omit<Ctx, "absRot"> {
    const layout: Ctx["layout"] = n.layoutMode === "HORIZONTAL" || n.layoutMode === "VERTICAL" ? n.layoutMode : "NONE";
    if (n.layoutMode === "GRID") this.warn(`Grid auto layout ("${n.name}") was imported as fixed positions.`);
    const stroke = this.stroke(n);
    if (layout !== "NONE") {
      const wrap = layout === "HORIZONTAL" && n.layoutWrap === "WRAP";
      st.push(["display", "flex"]);
      if (layout === "VERTICAL") st.push(["flex-direction", "column"]);
      if (wrap) st.push(["flex-wrap", "wrap"]);
      const between = n.primaryAxisAlignItems === "SPACE_BETWEEN";
      const item = between ? 0 : (n.itemSpacing ?? 0);
      const counter = wrap ? (n.counterAxisSpacing ?? 0) : 0;
      if (wrap && counter !== item) st.push(["gap", `${px(counter)} ${px(item)}`]);
      else if (item) st.push(["gap", px(item)]);
      if (n.primaryAxisAlignItems && n.primaryAxisAlignItems !== "MIN") st.push(["justify-content", JUSTIFY[n.primaryAxisAlignItems]]);
      st.push(["align-items", ALIGN[n.counterAxisAlignItems ?? "MIN"] ?? "flex-start"]);
      if (wrap) st.push(["align-content", n.counterAxisAlignContent === "SPACE_BETWEEN" ? "space-between" : "flex-start"]);
      const inset = n.strokesIncludedInLayout ? { t: 0, r: 0, b: 0, l: 0 } : stroke.border;
      const pad = [
        (n.paddingTop ?? 0) - inset.t,
        (n.paddingRight ?? 0) - inset.r,
        (n.paddingBottom ?? 0) - inset.b,
        (n.paddingLeft ?? 0) - inset.l,
      ].map((p) => px(Math.max(0, p)));
      if (pad.some((p) => p !== "0")) {
        const [t, r, b, l] = pad;
        st.push(["padding", t === b && r === l ? (t === r ? t : `${t} ${r}`) : `${t} ${r} ${b} ${l}`]);
      }
    }
    const kids = visibleKids(n);
    const absKids = layout === "NONE" ? kids.length > 0 : kids.some((c) => c.layoutPositioning === "ABSOLUTE");
    if (absKids && !st.some(([k, v]) => k === "position" && v === "absolute")) st.push(["position", "relative"]);
    const bg = leaf ? undefined : this.background(n.fills, box);
    if (bg) st.push(["background", bg]);
    st.push(...stroke.css);
    if (n.type === "ELLIPSE") st.push(["border-radius", "50%"]);
    else {
      const radius = this.radius(n);
      if (radius) st.push(["border-radius", radius]);
    }
    if (n.clipsContent && kids.length && positioned) st.push(["overflow", "hidden"]);
    st.push(...this.effects(n, bg || stroke.css.length || leaf ? "box" : "drop"));
    if (n.opacity !== undefined && n.opacity < 1) st.push(["opacity", num(n.opacity)]);
    const blend = n.blendMode && BLEND[n.blendMode];
    if (blend) st.push(["mix-blend-mode", blend]);
    return { layout, box, border: { l: stroke.border.l, t: stroke.border.t } };
  }

  private imageOnly(n: FigmaNode): FigmaPaint | undefined {
    if (n.type !== "RECTANGLE" && n.type !== "ELLIPSE") return undefined;
    const fills = (n.fills ?? []).filter((p) => p.visible !== false);
    const p = fills[0];
    if (fills.length !== 1 || p.type !== "IMAGE" || !p.imageRef || !this.assets.images[p.imageRef]) return undefined;
    if (p.scaleMode === "TILE" || (p.scaleMode === "STRETCH" && p.imageTransform && !isIdentity(p.imageTransform))) return undefined;
    return p;
  }

  private radius(n: FigmaNode): string | undefined {
    const r = n.rectangleCornerRadii;
    if (r && !r.every((v) => v === r[0])) return r.map(px).join(" ");
    const v = r ? r[0] : n.cornerRadius;
    return v ? px(v) : undefined;
  }

  private stroke(n: FigmaNode): { css: St; border: { t: number; r: number; b: number; l: number } } {
    const none = { css: [] as St, border: { t: 0, r: 0, b: 0, l: 0 } };
    const paint = (n.strokes ?? []).filter((p) => p.visible !== false).pop();
    if (!paint) return none;
    const col = this.paintColor(paint, n.name);
    if (!col) return none;
    const w = n.individualStrokeWeights ?? {
      top: n.strokeWeight ?? 1,
      right: n.strokeWeight ?? 1,
      bottom: n.strokeWeight ?? 1,
      left: n.strokeWeight ?? 1,
    };
    const style = n.strokeDashes?.length ? "dashed" : "solid";
    const sides = [w.top, w.right, w.bottom, w.left];
    if (sides.every((s) => !s)) return none;
    if (n.strokeAlign === "OUTSIDE") return { css: [["outline", `${px(Math.max(...sides))} ${style} ${col}`]], border: none.border };
    const css: St = sides.every((s) => s === sides[0])
      ? [["border", `${px(sides[0])} ${style} ${col}`]]
      : [
          ["border-width", sides.map(px).join(" ")],
          ["border-style", style],
          ["border-color", col],
        ];
    return { css, border: { t: w.top, r: w.right, b: w.bottom, l: w.left } };
  }

  /** A single color for a paint (strokes): gradients use their first stop. */
  private paintColor(p: FigmaPaint, name: string): string | undefined {
    if (p.type === "SOLID" && p.color) return color(p.color, p.opacity ?? 1);
    const stop = p.gradientStops?.[0];
    if (stop) {
      this.warn(`Gradient strokes ("${name}") were imported as solid colors.`);
      return color(stop.color, p.opacity ?? 1);
    }
    return undefined;
  }

  private effects(n: FigmaNode, mode: "box" | "drop" | "text"): St {
    const fx = (n.effects ?? []).filter((e) => e.visible !== false);
    const st: St = [];
    const shadows: string[] = [];
    const filters: string[] = [];
    for (const e of [...fx].reverse()) {
      if (e.type !== "DROP_SHADOW" && e.type !== "INNER_SHADOW") continue;
      const col = color(e.color ?? { r: 0, g: 0, b: 0, a: 0.25 });
      const [x, y, r, s] = [px(e.offset?.x ?? 0), px(e.offset?.y ?? 0), px(e.radius ?? 0), px(e.spread ?? 0)];
      if (mode === "text") {
        if (e.type === "DROP_SHADOW") shadows.push(`${x} ${y} ${r} ${col}`);
      } else if (e.type === "INNER_SHADOW") shadows.push(`inset ${x} ${y} ${r} ${s} ${col}`);
      else if (mode === "drop") filters.push(`drop-shadow(${x} ${y} ${r} ${col})`);
      else shadows.push(`${x} ${y} ${r} ${s} ${col}`);
    }
    if (shadows.length) st.push([mode === "text" ? "text-shadow" : "box-shadow", shadows.join(", ")]);
    const blur = fx.find((e) => e.type === "LAYER_BLUR");
    if (blur?.radius) filters.push(`blur(${px(blur.radius / 2)})`);
    if (filters.length) st.push(["filter", filters.join(" ")]);
    const bgBlur = fx.find((e) => e.type === "BACKGROUND_BLUR");
    if (bgBlur?.radius) st.push(["backdrop-filter", `blur(${px(bgBlur.radius / 2)})`]);
    return st;
  }

  /** CSS `background` for a fill stack (Figma's last fill is on top; CSS's first layer is). */
  private background(fills: FigmaPaint[] | undefined, box: { w: number; h: number }): string | undefined {
    const layers: { image?: string; color?: string }[] = [];
    for (const p of (fills ?? []).filter((f) => f.visible !== false && (f.opacity ?? 1) > 0).reverse()) {
      if (p.type === "SOLID" && p.color) layers.push({ color: color(p.color, p.opacity ?? 1) });
      else if (p.type.startsWith("GRADIENT_")) {
        const g = gradient(p, box.w, box.h);
        if (g) layers.push({ image: g });
        if (p.type === "GRADIENT_DIAMOND") this.warn("Diamond gradients were approximated with radial gradients.");
      } else if (p.type === "IMAGE") {
        const src = p.imageRef ? this.assets.images[p.imageRef] : undefined;
        if (!src) {
          this.warn(`Missing image for an image fill (ref ${p.imageRef ?? "?"}); it was left out.`);
          continue;
        }
        if ((p.opacity ?? 1) < 1) this.warn("Image fill opacity is not supported on backgrounds; images were imported opaque.");
        layers.push({ image: `url("${src.replace(/["\\\n]/g, encodeURIComponent)}") ${imagePlacement(p, box)}` });
      }
    }
    if (!layers.length) return undefined;
    return layers.map((l, i) => l.image ?? (i === layers.length - 1 ? l.color! : `linear-gradient(${l.color}, ${l.color})`)).join(", ");
  }

  // ----- leaves -----

  private svg(n: FigmaNode, ctx: Ctx, attrs: [string, string][]): string {
    const box = this.boxOf(n, true);
    const st: St = [];
    this.place(n, box, ctx, st, true);
    const markup = this.assets.svgs[n.id];
    if (!markup) {
      this.warn(`Missing SVG export for vector layer "${n.name}"; a placeholder was used.`);
      const bg = this.background(n.fills, box);
      if (bg) st.push(["background", bg]);
      return `<div${attrStr(attrs)}${styleAttr(st)}></div>`;
    }
    st.push(["overflow", "visible"]);
    return inlineSvg(markup, attrs, st, this.id(n.id));
  }

  private line(n: FigmaNode, ctx: Ctx, attrs: [string, string][]): string {
    const b = n.absoluteBoundingBox ?? { x: 0, y: 0, width: 0, height: 0 };
    let { rot } = this.boxOf({ ...n, size: { x: 1, y: 1 } }, false);
    if (!rot && !n.relativeTransform && !n.rotation && b.height > b.width) rot = 90;
    const r = (rot * Math.PI) / 180;
    const len =
      n.size?.x ?? (Math.abs(Math.cos(r)) > Math.abs(Math.sin(r)) ? b.width / Math.abs(Math.cos(r)) : b.height / Math.abs(Math.sin(r)));
    const weight = n.strokeWeight ?? 1;
    const vertical = Math.abs(Math.abs(rot) - 90) < 0.01;
    const horizontal = Math.abs(rot) < 0.01 || Math.abs(Math.abs(rot) - 180) < 0.01;
    const box: Box = {
      cx: b.x + b.width / 2,
      cy: b.y + b.height / 2,
      w: vertical ? weight : len,
      h: vertical ? len : weight,
      rot: vertical || horizontal ? 0 : rot,
    };
    const st: St = [];
    this.place(n, box, ctx, st);
    const paint = (n.strokes ?? []).filter((p) => p.visible !== false).pop();
    const col = paint && this.paintColor(paint, n.name);
    if (col) st.push([vertical ? "border-left" : "border-top", `${px(weight)} ${n.strokeDashes?.length ? "dashed" : "solid"} ${col}`]);
    if (n.opacity !== undefined && n.opacity < 1) st.push(["opacity", num(n.opacity)]);
    return `<div${attrStr(attrs)}${styleAttr(st)}></div>`;
  }

  private text(n: FigmaNode, ctx: Ctx, attrs: [string, string][]): string {
    const s = n.style ?? {};
    const box = this.boxOf(n, false);
    const st: St = [];
    this.place(n, box, ctx, st);
    st.push(...this.typeCss(s));
    if (this.sizing(n, "h", ctx) === "HUG") st.push(["white-space", "nowrap"]);
    st.push(...this.textFill(s.fills ?? n.fills, box));
    const stroke = (n.strokes ?? []).filter((p) => p.visible !== false).pop();
    const strokeColor = stroke && n.strokeWeight ? this.paintColor(stroke, n.name) : undefined;
    if (strokeColor) st.push(["-webkit-text-stroke", `${px(n.strokeWeight!)} ${strokeColor}`]);
    let content = this.textRuns(n, s);
    const truncate = s.textTruncation === "ENDING" || s.textAutoResize === "TRUNCATE";
    if (truncate && (s.maxLines ?? 1) > 1) {
      st.push(
        ["display", "-webkit-box"],
        ["-webkit-line-clamp", String(s.maxLines)],
        ["-webkit-box-orient", "vertical"],
        ["overflow", "hidden"],
      );
    } else if (truncate) {
      st.push(["white-space", "nowrap"], ["overflow", "hidden"], ["text-overflow", "ellipsis"]);
    } else if (s.textAlignVertical && s.textAlignVertical !== "TOP" && this.sizing(n, "v", ctx) === "FIXED") {
      st.push(
        ["display", "flex"],
        ["flex-direction", "column"],
        ["justify-content", s.textAlignVertical === "CENTER" ? "center" : "flex-end"],
      );
      if (/<(span|a)\b/.test(content)) content = `<span>${content}</span>`;
    }
    st.push(...this.effects(n, "text"));
    if (n.opacity !== undefined && n.opacity < 1) st.push(["opacity", num(n.opacity)]);
    const blend = n.blendMode && BLEND[n.blendMode];
    if (blend) st.push(["mix-blend-mode", blend]);
    if (s.hyperlink?.type === "URL" && s.hyperlink.url) content = `<a href="${escAttr(s.hyperlink.url)}">${content}</a>`;
    return `<p${attrStr(attrs)}${styleAttr(st)}>${content}</p>`;
  }

  /** Text styles: all of `s` (or only what differs from `base`, for a styled run). */
  private typeCss(s: FigmaTypeStyle, base?: FigmaTypeStyle): St {
    const st: St = [];
    const differs = <K extends keyof FigmaTypeStyle>(k: K) => s[k] !== undefined && (!base || s[k] !== base[k]);
    this.useFont(s, base);
    if (differs("fontFamily")) st.push(["font-family", fontStack(s.fontFamily!)]);
    if (differs("fontWeight")) st.push(["font-weight", String(Math.round(s.fontWeight!))]);
    if (differs("italic") && (base || s.italic)) st.push(["font-style", s.italic ? "italic" : "normal"]);
    if (differs("fontSize")) st.push(["font-size", px(s.fontSize!)]);
    const lh = lineHeight(s);
    if (lh && (!base || lh !== lineHeight(base))) st.push(["line-height", lh]);
    if (differs("letterSpacing") && (base || s.letterSpacing)) st.push(["letter-spacing", px(s.letterSpacing!)]);
    if (!base && s.textAlignHorizontal && s.textAlignHorizontal !== "LEFT") st.push(["text-align", TEXT_ALIGN[s.textAlignHorizontal]]);
    if (differs("textCase") && (base || s.textCase !== "ORIGINAL")) {
      const tc = TEXT_CASE[s.textCase!];
      if (tc) st.push(tc);
    }
    if (differs("textDecoration") && (base || s.textDecoration !== "NONE"))
      st.push(["text-decoration", DECORATION[s.textDecoration!] ?? "none"]);
    return st;
  }

  private textFill(fills: FigmaPaint[] | undefined, box: Box): St {
    const visible = (fills ?? []).filter((p) => p.visible !== false);
    if (!visible.length) return fills ? [["color", "transparent"]] : [];
    const top = visible[visible.length - 1];
    if (visible.length === 1 && top.type === "SOLID" && top.color) return [["color", color(top.color, top.opacity ?? 1)]];
    const bg = this.background(visible, box);
    if (!bg) return [];
    return [
      ["background", bg],
      ["-webkit-background-clip", "text"],
      ["background-clip", "text"],
      ["color", "transparent"],
    ];
  }

  /** Characters as HTML, with a <span> per run of overridden style. */
  private textRuns(n: FigmaNode, base: FigmaTypeStyle): string {
    const chars = n.characters ?? "";
    const ov = n.characterStyleOverrides ?? [];
    const table = n.styleOverrideTable ?? {};
    const box = this.boxOf(n, false);
    let out = "";
    for (let i = 0; i < chars.length; ) {
      const key = ov[i] ?? 0;
      let j = i + 1;
      while (j < chars.length && (ov[j] ?? 0) === key) j++;
      const html = escText(chars.slice(i, j)).replace(/\r?\n|\u2028|\u2029/g, "<br>");
      const s = key ? table[String(key)] : undefined;
      i = j;
      if (!s) {
        out += html;
        continue;
      }
      const st = this.typeCss(s, base);
      if (s.fills && JSON.stringify(s.fills) !== JSON.stringify(base.fills ?? n.fills)) st.push(...this.textFill(s.fills, box));
      const href = s.hyperlink?.type === "URL" ? s.hyperlink.url : undefined;
      if (href) out += `<a href="${escAttr(href)}"${styleAttr(st)}>${html}</a>`;
      else out += st.length ? `<span${styleAttr(st)}>${html}</span>` : html;
    }
    return out;
  }
}

const isIdentity = (t: FigmaTransform) =>
  Math.abs(t[0][0] - 1) < 1e-6 && Math.abs(t[1][1] - 1) < 1e-6 && [t[0][1], t[0][2], t[1][0], t[1][2]].every((v) => Math.abs(v) < 1e-6);

/** Position / size / repeat part of an image background layer. */
function imagePlacement(p: FigmaPaint, box: { w: number; h: number }): string {
  if (p.scaleMode === "FIT") return "center / contain no-repeat";
  if (p.scaleMode === "TILE") return "repeat";
  if (p.scaleMode === "STRETCH") {
    const t = p.imageTransform;
    if (t && Math.abs(t[0][1]) < 1e-6 && Math.abs(t[1][0]) < 1e-6 && t[0][0] > 0 && t[1][1] > 0) {
      const w = box.w / t[0][0];
      const h = box.h / t[1][1];
      return `${px(-t[0][2] * w)} ${px(-t[1][2] * h)} / ${px(w)} ${px(h)} no-repeat`;
    }
    return "0 0 / 100% 100% no-repeat";
  }
  return "center / cover no-repeat";
}

/** CSS gradient for a Figma gradient paint on a w×h box. */
function gradient(p: FigmaPaint, w: number, h: number): string | undefined {
  const stops = p.gradientStops ?? [];
  if (!stops.length) return undefined;
  const W = w || 1;
  const H = h || 1;
  const P = (p.gradientHandlePositions ?? []).map((v) => ({ x: v.x * W, y: v.y * H }));
  const list = (pos: (t: number) => number) => stops.map((s) => `${color(s.color, p.opacity ?? 1)} ${pct(pos(s.position))}`).join(", ");

  if (p.type === "GRADIENT_LINEAR") {
    const [a, b, c] =
      P.length >= 2
        ? P
        : [
            { x: W / 2, y: 0 },
            { x: W / 2, y: H },
          ];
    const d = { x: b.x - a.x, y: b.y - a.y };
    // Isolines run along the width handle (a→c); the CSS direction is their normal.
    let u = d;
    if (c) {
      const nrm = { x: -(c.y - a.y), y: c.x - a.x };
      const dot = nrm.x * d.x + nrm.y * d.y;
      if (Math.abs(dot) > 1e-9) u = dot > 0 ? nrm : { x: -nrm.x, y: -nrm.y };
    }
    const len = Math.hypot(u.x, u.y) || 1;
    u = { x: u.x / len, y: u.y / len };
    const L = Math.abs(W * u.x) + Math.abs(H * u.y) || 1;
    const along = (q: FigmaVector) => ((q.x - W / 2) * u.x + (q.y - H / 2) * u.y) / L + 0.5;
    const s0 = along(a);
    const s1 = along(b);
    return `linear-gradient(${deg((Math.atan2(u.x, -u.y) * 180) / Math.PI)}, ${list((t) => s0 + t * (s1 - s0))})`;
  }
  const [c0, c1, c2] =
    P.length >= 3
      ? P
      : [
          { x: W / 2, y: H / 2 },
          { x: W, y: H / 2 },
          { x: W / 2, y: H },
        ];
  const at = `at ${pct(c0.x / W)} ${pct(c0.y / H)}`;
  if (p.type === "GRADIENT_ANGULAR") {
    return `conic-gradient(from ${deg((Math.atan2(c1.x - c0.x, -(c1.y - c0.y)) * 180) / Math.PI)} ${at}, ${list((t) => t)})`;
  }
  const r1 = Math.hypot(c1.x - c0.x, c1.y - c0.y);
  const r2 = Math.hypot(c2.x - c0.x, c2.y - c0.y);
  const [rx, ry] = Math.abs(c1.x - c0.x) >= Math.abs(c1.y - c0.y) ? [r1, r2] : [r2, r1];
  return `radial-gradient(${px(rx)} ${px(ry)} ${at}, ${list((t) => t)})`;
}

/** Figma's SVG export as a layer: our attributes and placement on the root, internal ids made unique. */
function inlineSvg(markup: string, attrs: [string, string][], st: St, scope: string): string {
  let svg = markup
    .replace(/<\?xml[\s\S]*?\?>/g, "")
    .replace(/<!DOCTYPE[\s\S]*?>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .trim();
  const ids = new Set([...svg.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  for (const id of ids) {
    const e = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    svg = svg
      .replace(new RegExp(`\\bid="${e}"`, "g"), `id="${scope}-${id}"`)
      .replace(new RegExp(`url\\(#${e}\\)`, "g"), `url(#${scope}-${id})`)
      .replace(new RegExp(`href="#${e}"`, "g"), `href="#${scope}-${id}"`);
  }
  const open = /<svg\b([^>]*?)\s*(\/?)>/i.exec(svg);
  if (!open) return `<div${attrStr(attrs)}${styleAttr(st)}></div>`;
  const kept: [string, string][] = [];
  let w = "";
  let h = "";
  for (const m of open[1].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    const [k, v] = [m[1], m[2] ?? m[3] ?? ""];
    if (k === "width") w = v;
    else if (k === "height") h = v;
    else if (k !== "style" && !k.startsWith("data-")) kept.push([k, v]);
  }
  if (!kept.some(([k]) => k === "viewBox") && parseFloat(w) && parseFloat(h))
    kept.push(["viewBox", `0 0 ${parseFloat(w)} ${parseFloat(h)}`]);
  const root = `<svg${attrStr([...attrs, ...kept])}${styleAttr(st)}${open[2] ? " /" : ""}>`;
  const end = svg.lastIndexOf("</svg>");
  return root + (open[2] ? "" : svg.slice(open.index + open[0].length, end < 0 ? undefined : end + 6));
}
