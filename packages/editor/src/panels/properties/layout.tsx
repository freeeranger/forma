/**
 * Layout sections of the properties panel: frame, position (constraints, rotation), auto layout
 * (flex or grid, with padding per side), the layer's place in its parent's layout (grid cell,
 * alignment) and size (fixed / hug / fill, min and max, aspect ratio).
 */
import { useState, type ReactNode } from "react";
import { Eye, EyeOff } from "lucide-react";
import { GUIDE_COLORS, guidesOf, newGuide, setGuides, toggleGuides, type LayoutGuide } from "../../canvas/guides";
import { useEditor } from "../../state";
import {
  AlignHorizontalSpaceBetween, ArrowDown, ArrowRight, Columns2, Grid3x3, Link2, Link2Off, MoveHorizontal, MoveVertical, RotateCw, Rows2, Scan, SquareDashed, WrapText,
} from "lucide-react";
import { attrsOf, frameInfo, getNode, parentOf, parseTokenModes, setAttributes, setStyles, tokensCss, updateFrame } from "@design/core";
import { doc, LOCAL, undoManager } from "../../doc";
import { elementFor } from "../../canvas/renderer";
import { isContainer } from "../../canvas/selection";
import { constraintsOf, placeStyles, restyleFor, measure, type Constraints, type HConstraint, type VConstraint } from "../../canvas/constraints";
import { addAutoLayout } from "../../commands";
import { writeGeometry } from "../../styleTarget";
import {
  AddMenu, AddButton, Checkbox, ColorField, IconButton, Note, NumberField, RemoveButton, Row, Section, Segmented, SelectField, TextField,
} from "./controls";
import { cn } from "@/lib/utils";
import { apply, applyEach, computedVal, MIXED, num, parentLayout, round, splitTop, styleVal, stylesOf, type Val } from "./model";

const same = <T,>(vals: T[]): T | typeof MIXED => (vals.every((v) => v === vals[0]) ? vals[0] : MIXED);
const str = (v: number | undefined | typeof MIXED) => (v === MIXED ? MIXED : v === undefined || Number.isNaN(v) ? undefined : String(v));
const cs = (id: string) => {
  const el = elementFor(id);
  return el ? getComputedStyle(el) : null;
};

// ---------- overflow ----------

const OVERFLOW = [
  { value: "visible", label: "Visible" },
  { value: "hidden", label: "Clip" },
  { value: "y", label: "Scroll vertically" },
  { value: "x", label: "Scroll horizontally" },
  { value: "both", label: "Scroll both ways" },
];

/** What happens to content past the edges: shown, clipped, or scrolled (overflow). */
function overflowOf(id: string): string {
  const st = stylesOf(id);
  const [ox, oy = ox] = (st.get("overflow") ?? "visible").split(/\s+/);
  const x = st.get("overflow-x") ?? ox, y = st.get("overflow-y") ?? oy;
  const scrolls = (v: string) => v === "auto" || v === "scroll";
  if (scrolls(x) && scrolls(y)) return "both";
  if (scrolls(y)) return "y";
  if (scrolls(x)) return "x";
  return x === "hidden" || x === "clip" ? "hidden" : "visible";
}

function OverflowField({ ids, frame }: { ids: string[]; frame?: boolean }) {
  const v = same(ids.map(overflowOf));
  const css: Record<string, string | null> = { visible: frame ? "visible" : null, hidden: "hidden", y: "hidden auto", x: "auto hidden", both: "auto" };
  return (
    <SelectField
      label="Overflow"
      title="Content past the edges: shown, clipped, or scrolled (it scrolls in preview)"
      value={v}
      options={OVERFLOW}
      onChange={(o) => apply(ids, { overflow: css[o], "overflow-x": null, "overflow-y": null })}
    />
  );
}

// ---------- frames ----------

export function FrameSection({ ids }: { ids: string[] }) {
  const infos = ids.map((id) => frameInfo(doc, id));
  const sizes = ids.map((id) => elementFor(id));
  const update = (u: Parameters<typeof updateFrame>[2], final = true) => {
    doc.transact(() => ids.forEach((id) => updateFrame(doc, id, u, LOCAL)), LOCAL);
    if (final) undoManager.stopCapturing();
  };
  const hug = same(infos.map((f) => f.height === undefined));
  const toNum = (v: string | null) => (v === null ? null : num(v) ?? null);
  const modes = parseTokenModes(tokensCss(doc)).modes;
  const theme = same(ids.map((id) => attrsOf(getNode(doc, id)!)?.get("data-theme")));

  return (
    <Section title="Frame">
      <Row>
        <NumberField label="X" value={str(same(infos.map((f) => f.x)))} onChange={(v, f) => toNum(v) !== null && update({ x: toNum(v)! }, f)} unit="" />
        <NumberField label="Y" value={str(same(infos.map((f) => f.y)))} onChange={(v, f) => toNum(v) !== null && update({ y: toNum(v)! }, f)} unit="" />
      </Row>
      <Row>
        <NumberField label="W" value={str(same(infos.map((f) => f.width)))} min={1} onChange={(v, f) => update({ width: toNum(v) }, f)} unit="" />
        <NumberField
          label="H"
          value={str(same(infos.map((f) => f.height)))}
          placeholder={hug === true ? String(same(sizes.map((el) => el?.offsetHeight ?? 0))) : undefined}
          min={1}
          onChange={(v, f) => update({ height: toNum(v) }, f)}
          unit=""
        />
      </Row>
      <Row cols={1}>
        <Checkbox
          checked={hug}
          label="Hug content height"
          onChange={(on) => update({ height: on ? null : Math.max(1, ...sizes.map((el) => el?.offsetHeight ?? 100)) })}
        />
      </Row>
      <Row cols={1}>
        <OverflowField ids={ids} frame />
      </Row>
      {modes.length > 0 && (
        <Row>
          <SelectField
            label="Theme"
            title="Token mode: the frame uses this mode's variable values (Variables panel)"
            value={theme === MIXED ? "" : theme ?? "default"}
            options={[{ value: "default", label: "Default" }, ...modes.map((m) => ({ value: m, label: m }))]}
            onChange={(v) => {
              doc.transact(() => ids.forEach((id) => setAttributes(doc, id, { "data-theme": v === "default" ? null : v }, LOCAL)), LOCAL);
              undoManager.stopCapturing();
            }}
          />
        </Row>
      )}
    </Section>
  );
}

// ---------- position ----------

const H_OPTIONS: { value: HConstraint; label: string }[] = [
  { value: "left", label: "Left" },
  { value: "right", label: "Right" },
  { value: "left-right", label: "Left & right" },
  { value: "center", label: "Center" },
  { value: "scale", label: "Scale" },
];
const V_OPTIONS: { value: VConstraint; label: string }[] = [
  { value: "top", label: "Top" },
  { value: "bottom", label: "Bottom" },
  { value: "top-bottom", label: "Top & bottom" },
  { value: "center", label: "Center" },
  { value: "scale", label: "Scale" },
];

/**
 * The constraints square: click a side to pin the layer to it, Shift+click the opposite
 * side too to stretch, click a center line to keep it centered.
 */
function ConstraintBox({ c, onChange }: { c: Constraints | typeof MIXED; onChange: (next: Partial<Constraints>) => void }) {
  const h = c === MIXED ? null : c.h;
  const v = c === MIXED ? null : c.v;
  const pick = (axis: "h" | "v", side: string, shift: boolean) => {
    if (axis === "h") {
      const other = side === "left" ? "right" : "left";
      const both = shift && (h === other || h === "left-right");
      onChange({ h: (side === "center" ? "center" : both ? "left-right" : side) as HConstraint });
    } else {
      const other = side === "top" ? "bottom" : "top";
      const both = shift && (v === other || v === "top-bottom");
      onChange({ v: (side === "center" ? "center" : both ? "top-bottom" : side) as VConstraint });
    }
  };
  const on = {
    left: h === "left" || h === "left-right",
    right: h === "right" || h === "left-right",
    top: v === "top" || v === "top-bottom",
    bottom: v === "bottom" || v === "top-bottom",
    hc: h === "center",
    vc: v === "center",
  };
  const bar = "absolute grid place-items-center outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring rounded-xs group/bar";
  const line = (active: boolean) => cn("rounded-full transition-colors", active ? "bg-primary" : "bg-muted-foreground/35 group-hover/bar:bg-muted-foreground");
  return (
    <div className="constraint-box relative size-16 flex-none rounded-md bg-muted group-disabled/props:opacity-60" role="group" aria-label="Constraints">
      <div className="absolute inset-4 rounded-xs border border-muted-foreground/40 bg-background" aria-hidden />
      <button type="button" className={cn(bar, "inset-x-5 top-0 h-4")} aria-label="Pin to top" aria-pressed={on.top} onClick={(e) => pick("v", "top", e.shiftKey)}>
        <span className={cn(line(on.top), "h-2 w-0.5")} />
      </button>
      <button type="button" className={cn(bar, "inset-x-5 bottom-0 h-4")} aria-label="Pin to bottom" aria-pressed={on.bottom} onClick={(e) => pick("v", "bottom", e.shiftKey)}>
        <span className={cn(line(on.bottom), "h-2 w-0.5")} />
      </button>
      <button type="button" className={cn(bar, "inset-y-5 left-0 w-4")} aria-label="Pin to left" aria-pressed={on.left} onClick={(e) => pick("h", "left", e.shiftKey)}>
        <span className={cn(line(on.left), "h-0.5 w-2")} />
      </button>
      <button type="button" className={cn(bar, "inset-y-5 right-0 w-4")} aria-label="Pin to right" aria-pressed={on.right} onClick={(e) => pick("h", "right", e.shiftKey)}>
        <span className={cn(line(on.right), "h-0.5 w-2")} />
      </button>
      {/* The center cross is drawn whole; its upper arm and left arm are the buttons (whole arms would overlap). */}
      <span className={cn(line(on.hc), "pointer-events-none absolute inset-y-5 left-1/2 w-0.5 -translate-x-1/2")} aria-hidden />
      <span className={cn(line(on.vc), "pointer-events-none absolute inset-x-5 top-1/2 h-0.5 -translate-y-1/2")} aria-hidden />
      <button type="button" className={cn(bar, "top-5 left-1/2 h-[11px] w-3 -translate-x-1/2 hover:bg-muted-foreground/20")} aria-label="Center horizontally" aria-pressed={on.hc} onClick={() => pick("h", "center", false)} />
      <button type="button" className={cn(bar, "top-1/2 left-5 h-3 w-[11px] -translate-y-1/2 hover:bg-muted-foreground/20")} aria-label="Center vertically" aria-pressed={on.vc} onClick={() => pick("v", "center", false)} />
    </div>
  );
}

export function PositionSection({ ids }: { ids: string[] }) {
  const positions = ids.map((id) => cs(id)?.position ?? "static");
  const absolute = same(positions.map((p) => p === "absolute" || p === "fixed"));
  const sticky = same(positions.map((p) => p === "sticky"));
  const constraints = same(ids.map((id) => JSON.stringify(constraintsOf(id))));
  const c: Constraints | typeof MIXED = constraints === MIXED ? MIXED : JSON.parse(constraints);
  const boxes = ids.map(measure);

  const makeAbsolute = () => {
    doc.transact(() => {
      for (const id of ids) {
        const el = elementFor(id);
        const parent = parentOf(getNode(doc, id)!);
        const pEl = parent ? elementFor(parent) : null;
        if (!el || !pEl) continue;
        if (getComputedStyle(pEl).position === "static") setStyles(doc, [parent!], { position: "relative" }, LOCAL);
        // Keep it exactly where it is now.
        const pr = pEl.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        const scale = r.width / (el.offsetWidth || 1) || 1;
        const pcs = getComputedStyle(pEl);
        writeGeometry([id], {
          position: "absolute",
          left: `${Math.round((r.left - pr.left) / scale - (parseFloat(pcs.borderLeftWidth) || 0))}px`,
          top: `${Math.round((r.top - pr.top) / scale - (parseFloat(pcs.borderTopWidth) || 0))}px`,
          width: `${el.offsetWidth}px`,
          height: `${el.offsetHeight}px`,
          right: null,
          bottom: null,
          margin: null,
        });
      }
    }, LOCAL);
    undoManager.stopCapturing();
  };

  /** Move to an x or y (from the parent's left/top edge), keeping each layer's constraints. */
  const moveTo = (axis: "x" | "y", v: string | null, final: boolean) => {
    const n = num(v ?? "");
    if (n === undefined) return;
    applyEach(ids, (id) => {
      const m = measure(id);
      if (!m) return {};
      return placeStyles(constraintsOf(id), { ...m.box, [axis]: n }, m.parent, false);
    }, final);
  };
  const setConstraints = (next: Partial<Constraints>) =>
    applyEach(ids, (id) => restyleFor(id, { ...constraintsOf(id), ...next }) ?? {});

  const rotation = styleVal(ids, "rotate");
  return (
    <Section title="Position">
      <Row cols={1}>
        <Segmented
          label="Positioning"
          value={absolute === MIXED || sticky === MIXED ? MIXED : absolute ? "absolute" : sticky ? "sticky" : "flow"}
          options={[
            { value: "flow", label: "In layout" },
            { value: "absolute", label: "Absolute" },
            { value: "sticky", label: "Sticky" },
          ]}
          onChange={(v) =>
            v === "absolute"
              ? makeAbsolute()
              : v === "sticky"
                ? apply(ids, { position: "sticky", top: "0px", left: null, right: null, bottom: null, inset: null, "z-index": "1" })
                : apply(ids, { position: null, left: null, top: null, right: null, bottom: null, inset: null })
          }
        />
      </Row>
      {sticky === true && (
        <Row>
          <NumberField label="Top" title="Sticks this far from the top of the scrolling area (in preview, as you scroll)" value={styleVal(ids, "top")} placeholder="0" onChange={(v, f) => apply(ids, { top: v ?? "0px" }, f)} />
          <NumberField label="Z" title="Stacking order (z-index): above the content it scrolls over" unit="" value={styleVal(ids, "z-index")} placeholder="auto" onChange={(v, f) => apply(ids, { "z-index": v }, f)} />
        </Row>
      )}
      {absolute === true && (
        <>
          <Row>
            <NumberField label="X" title="Distance from the parent's left edge" value={str(same(boxes.map((b) => b?.box.x)))} onChange={(v, f) => moveTo("x", v, f)} />
            <NumberField label="Y" title="Distance from the parent's top edge" value={str(same(boxes.map((b) => b?.box.y)))} onChange={(v, f) => moveTo("y", v, f)} />
          </Row>
          <div className="flex items-center gap-2">
            <ConstraintBox c={c} onChange={setConstraints} />
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <SelectField label={<MoveHorizontal />} title="Horizontal constraint: what the layer keeps when its parent gets wider" value={c === MIXED ? MIXED : c.h} options={H_OPTIONS} onChange={(h) => setConstraints({ h: h as HConstraint })} />
              <SelectField label={<MoveVertical />} title="Vertical constraint: what the layer keeps when its parent gets taller" value={c === MIXED ? MIXED : c.v} options={V_OPTIONS} onChange={(v) => setConstraints({ v: v as VConstraint })} />
            </div>
          </div>
        </>
      )}
      <Row>
        <NumberField
          label={<RotateCw />}
          title="Rotation"
          unit="deg"
          value={rotation}
          placeholder="0"
          toDisplay={(v) => String(round(parseFloat(v) || 0))}
          fromNumber={(n) => (n % 360 === 0 ? "0deg" : `${round(n)}deg`)}
          onChange={(v, f) => apply(ids, { rotate: v === "0deg" ? null : v }, f)}
        />
      </Row>
    </Section>
  );
}

// ---------- padding ----------

function paddingOf(id: string) {
  const s = cs(id);
  if (!s) return [0, 0, 0, 0];
  return [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].map((v) => round(parseFloat(v) || 0));
}

function paddingShorthand([t, r, b, l]: number[]) {
  if (t === r && r === b && b === l) return `${t}px`;
  if (t === b && r === l) return `${t}px ${r}px`;
  return `${t}px ${r}px ${b}px ${l}px`;
}

const PAD_SIDES = ["Top", "Right", "Bottom", "Left"] as const;

/** Horizontal and vertical padding, or all four sides. */
function PaddingRows({ ids }: { ids: string[] }) {
  const [perSideOpen, setPerSide] = useState(false);
  const pads = ids.map(paddingOf);
  const sides = [0, 1, 2, 3].map((i) => same(pads.map((p) => p[i])));
  const uneven = pads.some(([t, r, b, l]) => t !== b || r !== l);
  const padH = same(pads.map((p) => (p[1] === p[3] ? p[1] : NaN)));
  const padV = same(pads.map((p) => (p[0] === p[2] ? p[0] : NaN)));
  const set = (fn: (p: number[], n: number) => number[]) => (v: string | null, final: boolean) => {
    const n = num(v ?? "0") ?? 0;
    applyEach(ids, (id) => ({ padding: paddingShorthand(fn(paddingOf(id), n)) }), final);
  };
  const toggle = (
    <IconButton label={uneven ? "Same padding on opposite sides" : "Padding per side"} active={uneven} onClick={() => {
      // Even out: opposite sides take the larger of the two. Per side: nothing to write, just show them.
      if (uneven) applyEach(ids, (id) => {
        const [t, r, b, l] = paddingOf(id);
        return { padding: paddingShorthand([Math.max(t, b), Math.max(r, l), Math.max(t, b), Math.max(r, l)]) };
      });
      else setPerSide((s) => !s);
    }}>
      <SquareDashed />
    </IconButton>
  );
  const perSide = uneven || perSideOpen;
  return perSide ? (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-1.5">
      <div className="grid grid-cols-2 gap-1.5">
        {PAD_SIDES.map((side, i) => (
          <NumberField key={side} label={side[0]} title={`${side} padding`} value={str(sides[i])} min={0} onChange={set((p, n) => p.map((x, j) => (j === i ? n : x)))} />
        ))}
      </div>
      {toggle}
    </div>
  ) : (
    <Row className="grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
      <NumberField label={<Scan size={12} />} title="Horizontal padding" value={str(padH)} min={0} onChange={set(([t, , b], n) => [t, n, b, n])} />
      <NumberField label={<Scan size={12} className="rotate-90" />} title="Vertical padding" value={str(padV)} min={0} onChange={set(([, r, , l], n) => [n, r, n, l])} />
      {toggle}
    </Row>
  );
}
// ---------- auto layout ----------

const ALIGN = ["flex-start", "center", "flex-end"] as const;
const normAlign = (v: string) => (v === "start" || v === "normal" || v === "stretch" || v === "left" ? "flex-start" : v === "end" || v === "right" ? "flex-end" : v);

/** Grid tracks as a list ("repeat(3, 1fr) 200px" → 1fr 1fr 1fr 200px); null when they can't be listed (auto-fill). */
export function parseTracks(v: string | undefined): string[] | null {
  if (!v || v === "none") return [];
  const out: string[] = [];
  for (const t of splitTop(v, " ")) {
    const m = /^repeat\(\s*(\d+)\s*,\s*(.+)\)$/i.exec(t);
    if (m) {
      const inner = splitTop(m[2], " ");
      for (let i = 0; i < Math.min(64, Number(m[1])); i++) out.push(...inner);
    } else if (/^repeat\(/i.test(t) || t.startsWith("[")) return null;
    else out.push(t);
  }
  return out;
}

export function tracksCss(tracks: string[]): string | null {
  if (!tracks.length) return null;
  if (tracks.length > 1 && tracks.every((t) => t === tracks[0])) return `repeat(${tracks.length}, ${tracks[0]})`;
  return tracks.join(" ");
}

/** Change the number of tracks: new ones copy the last one (or 1fr); a single track takes the whole width. */
const resize = (tracks: string[], n: number) =>
  n === 1 ? ["1fr"] : n <= tracks.length ? tracks.slice(0, n) : [...tracks, ...Array(n - tracks.length).fill(tracks.at(-1) ?? "1fr")];

const computedCount = (ids: string[], prop: "gridTemplateColumns" | "gridTemplateRows") =>
  same(ids.map((id) => {
    const v = cs(id)?.[prop] ?? "none";
    return v === "none" ? 0 : splitTop(v, " ").length;
  }));

const ITEMS_ALIGN = [
  { value: "stretch", label: "Stretch" },
  { value: "start", label: "Start" },
  { value: "center", label: "Center" },
  { value: "end", label: "End" },
];

function GridSection({ ids, remove, kind }: { ids: string[]; remove: ReactNode; kind: ReactNode }) {
  const colsVal = styleVal(ids, "grid-template-columns");
  const rowsVal = styleVal(ids, "grid-template-rows");
  const cols = colsVal === MIXED ? null : parseTracks(colsVal);
  const rows = rowsVal === MIXED ? null : parseTracks(rowsVal);
  const colCount = computedCount(ids, "gridTemplateColumns");
  const rowCount = computedCount(ids, "gridTemplateRows");
  const setCount = (prop: "grid-template-columns" | "grid-template-rows", tracks: string[] | null, v: string | null, final: boolean) => {
    const n = Math.max(0, Math.min(64, Math.round(num(v ?? "") ?? 0)));
    apply(ids, { [prop]: n === 0 ? null : tracksCss(resize(tracks ?? [], n)) }, final);
  };
  const gapPlaceholder = (p: string) => String(round(parseFloat(computedVal(ids, p)) || 0));
  return (
    <Section title="Auto layout" actions={remove}>
      {kind}
      <Row>
        <NumberField label={<Columns2 size={12} />} title="Columns" unit="" min={1} value={cols ? str(cols.length || undefined) : undefined} placeholder={str(colCount)} onChange={(v, f) => setCount("grid-template-columns", cols, v, f)} />
        <NumberField label={<Rows2 size={12} />} title="Rows (empty: as many as the content needs)" unit="" min={0} value={rows ? str(rows.length || undefined) : undefined} placeholder={`${str(rowCount) ?? ""} auto`} onChange={(v, f) => setCount("grid-template-rows", rows, v, f)} />
      </Row>
      <TrackList label="Column" ids={ids} prop="grid-template-columns" value={colsVal} tracks={cols} />
      {(rows?.length ?? 1) > 0 && <TrackList label="Row" ids={ids} prop="grid-template-rows" value={rowsVal} tracks={rows} />}
      <Row>
        <NumberField label={<MoveHorizontal />} title="Gap between columns" value={styleVal(ids, "column-gap") ?? styleVal(ids, "gap")} placeholder={gapPlaceholder("column-gap")} min={0} onChange={(v, f) => apply(ids, { "column-gap": v }, f)} />
        <NumberField label={<MoveVertical />} title="Gap between rows" value={styleVal(ids, "row-gap") ?? styleVal(ids, "gap")} placeholder={gapPlaceholder("row-gap")} min={0} onChange={(v, f) => apply(ids, { "row-gap": v }, f)} />
      </Row>
      <Row>
        <SelectField label="X" title="Align items in their cells horizontally" value={styleVal(ids, "justify-items") ?? "stretch"} options={ITEMS_ALIGN} onChange={(v) => apply(ids, { "justify-items": v === "stretch" ? null : v })} />
        <SelectField label="Y" title="Align items in their cells vertically" value={styleVal(ids, "align-items") ?? "stretch"} options={ITEMS_ALIGN} onChange={(v) => apply(ids, { "align-items": v === "stretch" ? null : v })} />
      </Row>
      <PaddingRows ids={ids} />
    </Section>
  );
}

/** Each track's size (1fr, 200px, auto, minmax(…)), editable one by one. */
function TrackList({ label, ids, prop, value, tracks }: { label: string; ids: string[]; prop: string; value: Val; tracks: string[] | null }) {
  if (tracks === null || tracks.length > 12) {
    return (
      <Row cols={1}>
        <TextField label={`${label}s`} value={value} mono lang="css-value" placeholder="repeat(3, 1fr)" onCommit={(v) => apply(ids, { [prop]: v })} />
      </Row>
    );
  }
  if (!tracks.length) return null;
  return (
    <div className="grid grid-cols-4 gap-1" role="group" aria-label={`${label} sizes`}>
      {tracks.map((t, i) => (
        <TextField
          key={i}
          value={t}
          mono
          title={`${label} ${i + 1} size: 1fr, 200px, auto, minmax(120px, 1fr)…`}
          ariaLabel={`${label} ${i + 1} size`}
          onCommit={(v) => apply(ids, { [prop]: tracksCss(tracks.map((x, j) => (j === i ? v?.trim() || "1fr" : x))) })}
        />
      ))}
    </div>
  );
}

const LAYOUT_PROPS = {
  display: null, "flex-direction": null, gap: null, "row-gap": null, "column-gap": null, "align-items": null, "justify-content": null,
  "flex-wrap": null, "grid-template-columns": null, "grid-template-rows": null, "justify-items": null,
};

export function AutoLayoutSection({ ids }: { ids: string[] }) {
  const displays = ids.map((id) => cs(id)?.display ?? "block");
  const flex = displays.every((d) => d.includes("flex"));
  const grid = displays.every((d) => d.includes("grid"));

  if (!flex && !grid) {
    return (
      <Section title="Auto layout" actions={<AddButton label="Add auto layout (Shift+A)" onClick={() => addAutoLayout()} />} />
    );
  }
  const remove = <RemoveButton label="Remove auto layout" onClick={() => apply(ids, LAYOUT_PROPS)} />;
  const dir = grid ? "grid" : same(ids.map((id) => (cs(id)!.flexDirection.startsWith("row") ? "row" : "column")));

  const switchTo = (v: string) => {
    if (v === "grid") {
      applyEach(ids, (id) => {
        // As many columns as there are items in a row now (a row of 3 cards stays 3 across), up to 4.
        const s = cs(id)!;
        const kids = elementFor(id)?.children.length ?? 2;
        const n = s.flexDirection.startsWith("row") ? Math.max(1, Math.min(4, kids)) : 1;
        return { ...LAYOUT_PROPS, display: "grid", "grid-template-columns": tracksCss(Array(n).fill("1fr")), gap: styleVal([id], "gap") ?? "16px" };
      });
    } else if (grid) {
      applyEach(ids, (id) => ({ ...LAYOUT_PROPS, display: "flex", "flex-direction": v, gap: styleVal([id], "gap") ?? styleVal([id], "column-gap") ?? "8px" }));
    } else apply(ids, { "flex-direction": v });
  };
  const kind = (
    <Segmented
      label="Direction"
      value={dir}
      options={[
        { value: "row", label: "Horizontal", icon: <ArrowRight size={14} /> },
        { value: "column", label: "Vertical", icon: <ArrowDown size={14} /> },
        { value: "grid", label: "Grid", icon: <Grid3x3 size={14} /> },
      ]}
      onChange={switchTo}
    />
  );
  if (grid) return <GridSection ids={ids} remove={remove} kind={<Row cols={1}>{kind}</Row>} />;

  const wrap = same(ids.map((id) => cs(id)!.flexWrap === "wrap"));
  const justify = same(ids.map((id) => normAlign(cs(id)!.justifyContent)));
  const align = same(ids.map((id) => normAlign(cs(id)!.alignItems)));
  const between = justify === "space-between";

  // The 3×3 grid: x is the horizontal position, y the vertical, whichever is the main axis.
  const cell = (x: number, y: number) => {
    const main = dir === "row" ? x : y;
    const cross = dir === "row" ? y : x;
    const active = (between || ALIGN[main] === justify) && ALIGN[cross] === align;
    return (
      <button
        key={`${x}${y}`}
        aria-pressed={active}
        className={cn(
          "grid place-items-center rounded-sm outline-none hover:bg-background/70 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring disabled:hover:bg-transparent",
          "after:size-1 after:rounded-full after:bg-muted-foreground/45 hover:after:bg-muted-foreground",
          "aria-pressed:after:size-2 aria-pressed:after:rounded-xs aria-pressed:after:bg-primary aria-pressed:hover:after:bg-primary",
        )}
        aria-label={`Align ${["top", "middle", "bottom"][y]} ${["left", "center", "right"][x]}`}
        onClick={() => apply(ids, { "justify-content": between ? "space-between" : ALIGN[main], "align-items": ALIGN[cross] })}
      />
    );
  };

  return (
    <Section title="Auto layout" actions={remove}>
      <div className="grid grid-cols-[minmax(0,1fr)_64px] items-start gap-2">
        <div className="flex min-w-0 flex-col gap-1.5">
          {kind}
          <Row className="grid-cols-[minmax(0,1fr)_auto]">
            <NumberField label={<Columns2 size={12} />} title="Gap between items" value={styleVal(ids, "gap")} placeholder={String(round(parseFloat(computedVal(ids, "row-gap")) || 0))} min={0} onChange={(v, f) => apply(ids, { gap: v, "row-gap": null, "column-gap": null }, f)} />
            <div className="flex gap-0.5">
              <IconButton label="Wrap" active={wrap === true} onClick={() => apply(ids, { "flex-wrap": wrap === true ? null : "wrap" })}>
                <WrapText />
              </IconButton>
              <IconButton
                label="Space between"
                active={between}
                onClick={() => apply(ids, { "justify-content": between ? "flex-start" : "space-between" })}
              >
                <AlignHorizontalSpaceBetween />
              </IconButton>
            </div>
          </Row>
        </div>
        <div className="grid aspect-square grid-cols-3 gap-0.5 rounded-md bg-muted p-1 group-disabled/props:opacity-60" role="group" aria-label="Alignment">
          {[0, 1, 2].map((y) => [0, 1, 2].map((x) => cell(x, y)))}
        </div>
      </div>
      <PaddingRows ids={ids} />
    </Section>
  );
}

// ---------- the layer's place in its parent's layout ----------

/** "2 / span 3", "span 2", "auto", "1 / 3" → start (0 = auto) and span. */
export function parsePlacement(v: string | undefined): { start: number; span: number } {
  if (!v || v === "auto") return { start: 0, span: 1 };
  const [a, b] = v.split("/").map((s) => s.trim());
  const spanOf = (s: string | undefined) => Number(/^span\s+(\d+)$/.exec(s ?? "")?.[1] ?? NaN);
  const start = /^-?\d+$/.test(a) ? Number(a) : 0;
  if (Number.isFinite(spanOf(a))) return { start: 0, span: spanOf(a) };
  if (Number.isFinite(spanOf(b))) return { start, span: spanOf(b) };
  if (b && /^-?\d+$/.test(b) && start > 0) return { start, span: Math.max(1, Number(b) - start) };
  return { start, span: 1 };
}

export function placementCss({ start, span }: { start: number; span: number }): string | null {
  if (start <= 0) return span > 1 ? `span ${span}` : null;
  return span > 1 ? `${start} / span ${span}` : String(start);
}

const SELF_ALIGN = [
  { value: "auto", label: "Auto" },
  { value: "start", label: "Start" },
  { value: "center", label: "Center" },
  { value: "end", label: "End" },
  { value: "stretch", label: "Stretch" },
];

/** Grid: which cell(s) the layer takes. Flex: how it aligns across the row or column. */
export function LayoutItemSection({ ids }: { ids: string[] }) {
  const parents = same(ids.map(parentLayout));
  if (parents === MIXED || parents === "block" || parents === "none") return null;
  if (ids.some((id) => ["absolute", "fixed"].includes(cs(id)?.position ?? ""))) return null;

  if (parents === "grid") {
    const read = (prop: "grid-column" | "grid-row") => same(ids.map((id) => {
      const st = stylesOf(id);
      const v = st.get(prop) ?? (st.get(`${prop}-start`) ? `${st.get(`${prop}-start`)} / ${st.get(`${prop}-end`) ?? "auto"}` : undefined);
      return JSON.stringify(parsePlacement(v));
    }));
    const col = read("grid-column");
    const row = read("grid-row");
    const c = col === MIXED ? null : (JSON.parse(col) as { start: number; span: number });
    const r = row === MIXED ? null : (JSON.parse(row) as { start: number; span: number });
    const set = (prop: "grid-column" | "grid-row", cur: { start: number; span: number } | null, patch: Partial<{ start: number; span: number }>, final: boolean) =>
      apply(ids, { [prop]: placementCss({ ...(cur ?? { start: 0, span: 1 }), ...patch }), [`${prop}-start`]: null, [`${prop}-end`]: null }, final);
    const n = (v: string | null, min: number) => Math.max(min, Math.round(num(v ?? "") ?? min));
    return (
      <Section title="Grid cell">
        <div className="grid grid-cols-[48px_minmax(0,1fr)_minmax(0,1fr)] items-center gap-1.5">
          <span className="text-2xs text-muted-foreground">Column</span>
          <NumberField label="At" title="Column the layer starts in (empty: next free cell)" unit="" min={0} value={c ? (c.start ? String(c.start) : undefined) : MIXED} placeholder="Auto" onChange={(v, f) => set("grid-column", c, { start: v === null ? 0 : n(v, 0) }, f)} />
          <NumberField label="Span" title="Columns the layer spans" unit="" min={1} value={c ? String(c.span) : MIXED} onChange={(v, f) => set("grid-column", c, { span: n(v, 1) }, f)} />
          <span className="text-2xs text-muted-foreground">Row</span>
          <NumberField label="At" title="Row the layer starts in (empty: next free cell)" unit="" min={0} value={r ? (r.start ? String(r.start) : undefined) : MIXED} placeholder="Auto" onChange={(v, f) => set("grid-row", r, { start: v === null ? 0 : n(v, 0) }, f)} />
          <NumberField label="Span" title="Rows the layer spans" unit="" min={1} value={r ? String(r.span) : MIXED} onChange={(v, f) => set("grid-row", r, { span: n(v, 1) }, f)} />
        </div>
        <OrderField ids={ids} />
        <Row>
          <SelectField label="X" title="Align in its cell horizontally" value={styleVal(ids, "justify-self") ?? "auto"} options={SELF_ALIGN} onChange={(v) => apply(ids, { "justify-self": v === "auto" ? null : v })} />
          <SelectField label="Y" title="Align in its cell vertically" value={styleVal(ids, "align-self") ?? "auto"} options={SELF_ALIGN} onChange={(v) => apply(ids, { "align-self": v === "auto" ? null : v })} />
        </Row>
      </Section>
    );
  }

  const across = parents === "row" ? "vertically" : "horizontally";
  return (
    <Section title="Auto layout item">
      <Row cols={1}>
        <SelectField
          label="Align"
          title={`Align this layer ${across}, overriding its parent's alignment`}
          value={normSelf(styleVal(ids, "align-self"))}
          options={SELF_ALIGN}
          onChange={(v) => apply(ids, { "align-self": v === "auto" ? null : v })}
        />
      </Row>
      <OrderField ids={ids} />
    </Section>
  );
}

/** CSS order: where the layer shows among its siblings (most useful at a breakpoint, e.g. the picture first on phones). */
function OrderField({ ids }: { ids: string[] }) {
  return (
    <Row cols={1}>
      <NumberField
        label="Order"
        title="Show it earlier (negative) or later than its siblings, without moving the layer. Handy at a breakpoint; screen readers still follow the layer order."
        unit=""
        step={1}
        value={styleVal(ids, "order")}
        placeholder="0"
        onChange={(v, f) => apply(ids, { order: v === "0" ? null : v }, f)}
      />
    </Row>
  );
}
const normSelf = (v: Val) => (v === MIXED ? MIXED : v === "flex-start" ? "start" : v === "flex-end" ? "end" : v ?? "auto");

// ---------- size ----------

type Mode = "fixed" | "hug" | "fill" | "auto";

const flexGrow = (st: Map<string, string>) => {
  const g = st.get("flex-grow") ?? st.get("flex")?.split(/\s+/)[0];
  return g === "auto" ? 1 : num(g) ?? 0;
};

function sizeMode(id: string, axis: "w" | "h"): Mode {
  const st = stylesOf(id);
  const v = st.get(axis === "w" ? "width" : "height");
  const parent = parentLayout(id);
  const grows = flexGrow(st) > 0;
  const stretch = st.get("align-self") === "stretch";
  if (v && /^\d*\.?\d+px$/.test(v)) return "fixed";
  if (v === "100%" || (axis === "w" ? (parent === "row" && grows) || (parent === "column" && stretch) : (parent === "column" && grows) || (parent === "row" && stretch))) return "fill";
  if (v === "fit-content" || v === "max-content" || (axis === "h" && !v)) return "hug";
  return "auto";
}

function setMode(id: string, axis: "w" | "h", mode: Mode): Record<string, string | null> {
  const el = elementFor(id);
  const parent = parentLayout(id);
  const prop = axis === "w" ? "width" : "height";
  const mainAxis = (axis === "w" && parent === "row") || (axis === "h" && parent === "column");
  const crossAxis = (axis === "w" && parent === "column") || (axis === "h" && parent === "row");
  const st = stylesOf(id);
  const clear: Record<string, string | null> = {};
  if (mainAxis) Object.assign(clear, { flex: null, "flex-grow": null, [axis === "w" ? "min-width" : "min-height"]: null });
  if (crossAxis && st.get("align-self") === "stretch") clear["align-self"] = null;
  switch (mode) {
    case "fixed":
      return { ...clear, [prop]: `${axis === "w" ? el?.offsetWidth ?? 100 : el?.offsetHeight ?? 100}px` };
    case "hug":
      return { ...clear, [prop]: axis === "w" ? "fit-content" : null };
    case "fill":
      if (mainAxis) return { ...clear, [prop]: null, flex: "1 1 0", [axis === "w" ? "min-width" : "min-height"]: "0" };
      if (crossAxis) return { ...clear, [prop]: null, "align-self": "stretch" };
      return { ...clear, [prop]: "100%" };
    default:
      return { ...clear, [prop]: null };
  }
}

const LIMITS = [
  { value: "min-width", label: "Min width", short: "Min W" },
  { value: "max-width", label: "Max width", short: "Max W" },
  { value: "min-height", label: "Min height", short: "Min H" },
  { value: "max-height", label: "Max height", short: "Max H" },
];

/** `lengthOnly`: lines, whose height is their stroke (the Line section's weight). */
export function SizeSection({ ids, lengthOnly }: { ids: string[]; lengthOnly?: boolean }) {
  const containers = ids.every(isContainer);
  const ratio = styleVal(ids, "aspect-ratio");
  const locked = ratio !== undefined && ratio !== MIXED && ratio !== "auto";
  const field = (axis: "w" | "h") => {
    const prop = axis === "w" ? "width" : "height";
    const mode = same(ids.map((id) => sizeMode(id, axis)));
    const actual = same(ids.map((id) => String((axis === "w" ? elementFor(id)?.offsetWidth : elementFor(id)?.offsetHeight) ?? "")));
    const value: Val = mode === "fixed" ? styleVal(ids, prop) : undefined;
    return (
      <div className="grid grid-cols-[minmax(0,1fr)_84px] gap-1.5">
        <NumberField
          label={axis.toUpperCase()}
          value={value}
          placeholder={actual === MIXED ? "Mixed" : actual}
          min={0}
          onChange={(v, f) => applyEach(ids, (id) => (v === null ? setMode(id, axis, "auto") : { ...setMode(id, axis, "fixed"), [prop]: v, ...(locked && axis === "h" ? { width: null } : {}) }), f)}
        />
        <SelectField
          label=""
          title={`${axis === "w" ? "Width" : "Height"} sizing`}
          value={mode}
          options={[
            { value: "fixed", label: "Fixed" },
            { value: "hug", label: "Hug" },
            { value: "fill", label: "Fill" },
            ...(mode === "auto" ? [{ value: "auto", label: "Auto" }] : []),
          ]}
          onChange={(m) => applyEach(ids, (id) => setMode(id, axis, m as Mode))}
        />
      </div>
    );
  };
  // Locking the ratio leaves the height to it (CSS ignores aspect-ratio when both sizes are set).
  const toggleRatio = () =>
    applyEach(ids, (id) => {
      const el = elementFor(id);
      if (locked) return { "aspect-ratio": null, height: el ? `${el.offsetHeight}px` : null };
      const w = el?.offsetWidth || 1;
      const h = el?.offsetHeight || 1;
      return { "aspect-ratio": `${round(w)} / ${round(h)}`, height: null, ...(sizeMode(id, "w") === "hug" ? { width: `${w}px` } : {}) };
    });
  const limits = LIMITS.filter((l) => styleVal(ids, l.value) !== undefined);
  return (
    <Section
      title="Size"
      actions={
        <>
          {!lengthOnly && (
            <IconButton label={locked ? "Unlock aspect ratio" : "Lock aspect ratio"} active={locked} onClick={toggleRatio}>
              {locked ? <Link2 /> : <Link2Off />}
            </IconButton>
          )}
          {limits.length < LIMITS.length && (
            <AddMenu label="Add min or max size" options={LIMITS.filter((l) => !limits.includes(l))} onPick={(p) => applyEach(ids, (id) => {
              const el = elementFor(id);
              return { [p]: `${p.endsWith("width") ? el?.offsetWidth ?? 0 : el?.offsetHeight ?? 0}px` };
            })} />
          )}
        </>
      }
    >
      <Row cols={1}>{field("w")}</Row>
      {!lengthOnly && <Row cols={1}>{field("h")}</Row>}
      {locked && <Note>Height follows the width at {ratio}.</Note>}
      {limits.length > 0 && (
        <div className="grid grid-cols-2 gap-1.5">
          {limits.map((l) => (
            <div key={l.value} className="flex min-w-0 items-center gap-0.5">
              <NumberField
                label={l.short}
                title={l.label}
                value={styleVal(ids, l.value)}
                min={0}
                onChange={(v, f) => apply(ids, { [l.value]: v }, f)}
              />
              <RemoveButton label={`Remove ${l.label.toLowerCase()}`} onClick={() => apply(ids, { [l.value]: null })} />
            </div>
          ))}
        </div>
      )}
      {containers && (
        <Row cols={1}>
          <OverflowField ids={ids} />
        </Row>
      )}
    </Section>
  );
}

// ---------- layout guides ----------

const GUIDE_KINDS = [
  { value: "columns", label: "Columns" },
  { value: "rows", label: "Rows" },
  { value: "grid", label: "Grid" },
];

/** A frame's layout guides: columns, rows or a square grid, drawn on the canvas (Shift+G hides them). */
export function GuidesSection({ id }: { id: string }) {
  const guides = guidesOf(id);
  const visible = useEditor((s) => s.guidesVisible);
  const update = (i: number, patch: Partial<LayoutGuide>, final = true) =>
    setGuides(id, guides.map((g, j) => (j === i ? ({ ...g, ...patch } as LayoutGuide) : g)), final);
  const n = (v: string | null, min: number) => Math.max(min, num(v ?? "") ?? min);
  return (
    <Section
      title="Layout guides"
      actions={
        <>
          {guides.length > 0 && (
            <IconButton label={visible ? "Hide layout guides (Shift+G)" : "Show layout guides (Shift+G)"} active={!visible} onClick={toggleGuides}>
              {visible ? <Eye /> : <EyeOff />}
            </IconButton>
          )}
          <AddMenu label="Add layout guide" options={GUIDE_KINDS} onPick={(t) => setGuides(id, [...guides, newGuide(t as LayoutGuide["type"])])} />
        </>
      }
    >
      {guides.map((g, i) => (
        <div key={i} className="layout-guide flex flex-col gap-1.5">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1">
            <ColorField label={`${GUIDE_KINDS.find((k) => k.value === g.type)!.label} color`} value={g.color} onChange={(v, f) => update(i, { color: v ?? GUIDE_COLORS[g.type] }, f)} />
            <RemoveButton label={`Remove ${g.type} guide`} onClick={() => setGuides(id, guides.filter((_, j) => j !== i))} />
          </div>
          {g.type === "grid" ? (
            <Row>
              <NumberField label="Size" title="Grid size" value={String(g.size)} min={1} unit="" onChange={(v, f) => update(i, { size: n(v, 1) }, f)} />
            </Row>
          ) : (
            <Row cols={3}>
              <NumberField label={g.type === "columns" ? <Columns2 /> : <Rows2 />} title={g.type === "columns" ? "Columns" : "Rows"} value={String(g.count)} min={1} unit="" onChange={(v, f) => update(i, { count: Math.round(n(v, 1)) }, f)} />
              <NumberField label="G" title="Gutter: space between them" value={String(g.gutter)} min={0} unit="" onChange={(v, f) => update(i, { gutter: n(v, 0) }, f)} />
              <NumberField label="M" title="Margin: space at the edges" value={String(g.margin)} min={0} unit="" onChange={(v, f) => update(i, { margin: n(v, 0) }, f)} />
            </Row>
          )}
        </div>
      ))}
    </Section>
  );
}
