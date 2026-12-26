/** The Auto layout section: flex (direction, gap, alignment, wrap) or grid (tracks, gaps, alignment), and padding. */
import { useState, type ReactNode } from "react";
import {
  AlignHorizontalSpaceBetween,
  ArrowDown,
  ArrowRight,
  Columns2,
  Grid3x3,
  MoveHorizontal,
  MoveVertical,
  Rows2,
  Scan,
  SquareDashed,
  WrapText,
} from "@/ui/icons";
import { elementFor } from "../../../canvas/renderer";
import { addAutoLayout } from "../../../commands/editing";
import { AddButton, IconButton, NumberField, RemoveButton, Row, Section, Segmented, SelectField, TextField } from "../controls";
import { cn } from "@/lib/utils";
import { apply, applyEach, computedVal, MIXED, num, round, splitTop, styleVal, type Val } from "../model";

import { cs, same, str } from "./shared";

// ---------- padding ----------

export function paddingOf(id: string) {
  const s = cs(id);
  if (!s) return [0, 0, 0, 0];
  return [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].map((v) => round(parseFloat(v) || 0));
}

export function paddingShorthand([t, r, b, l]: number[]) {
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
    <IconButton
      label={uneven ? "Same padding on opposite sides" : "Padding per side"}
      active={uneven}
      onClick={() => {
        // Even out: opposite sides take the larger of the two. Per side: nothing to write, just show them.
        if (uneven)
          applyEach(ids, (id) => {
            const [t, r, b, l] = paddingOf(id);
            return { padding: paddingShorthand([Math.max(t, b), Math.max(r, l), Math.max(t, b), Math.max(r, l)]) };
          });
        else setPerSide((s) => !s);
      }}
    >
      <SquareDashed />
    </IconButton>
  );
  const perSide = uneven || perSideOpen;
  return perSide ? (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-1.5">
      <div className="grid grid-cols-2 gap-1.5">
        {PAD_SIDES.map((side, i) => (
          <NumberField
            key={side}
            label={side[0]}
            title={`${side} padding`}
            value={str(sides[i])}
            min={0}
            onChange={set((p, n) => p.map((x, j) => (j === i ? n : x)))}
          />
        ))}
      </div>
      {toggle}
    </div>
  ) : (
    <Row className="grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
      <NumberField
        label={<Scan size={12} />}
        title="Horizontal padding"
        value={str(padH)}
        min={0}
        onChange={set(([t, , b], n) => [t, n, b, n])}
      />
      <NumberField
        label={<Scan size={12} className="rotate-90" />}
        title="Vertical padding"
        value={str(padV)}
        min={0}
        onChange={set(([, r, , l], n) => [n, r, n, l])}
      />
      {toggle}
    </Row>
  );
}
// ---------- auto layout ----------

const ALIGN = ["flex-start", "center", "flex-end"] as const;
const normAlign = (v: string) =>
  v === "start" || v === "normal" || v === "stretch" || v === "left" ? "flex-start" : v === "end" || v === "right" ? "flex-end" : v;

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
  same(
    ids.map((id) => {
      const v = cs(id)?.[prop] ?? "none";
      return v === "none" ? 0 : splitTop(v, " ").length;
    }),
  );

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
        <NumberField
          label={<Columns2 size={12} />}
          title="Columns"
          unit=""
          min={1}
          value={cols ? str(cols.length || undefined) : undefined}
          placeholder={str(colCount)}
          onChange={(v, f) => setCount("grid-template-columns", cols, v, f)}
        />
        <NumberField
          label={<Rows2 size={12} />}
          title="Rows (empty: as many as the content needs)"
          unit=""
          min={0}
          value={rows ? str(rows.length || undefined) : undefined}
          placeholder={`${str(rowCount) ?? ""} auto`}
          onChange={(v, f) => setCount("grid-template-rows", rows, v, f)}
        />
      </Row>
      <TrackList label="Column" ids={ids} prop="grid-template-columns" value={colsVal} tracks={cols} />
      {(rows?.length ?? 1) > 0 && <TrackList label="Row" ids={ids} prop="grid-template-rows" value={rowsVal} tracks={rows} />}
      <Row>
        <NumberField
          label={<MoveHorizontal />}
          title="Gap between columns"
          value={styleVal(ids, "column-gap") ?? styleVal(ids, "gap")}
          placeholder={gapPlaceholder("column-gap")}
          min={0}
          onChange={(v, f) => apply(ids, { "column-gap": v }, f)}
        />
        <NumberField
          label={<MoveVertical />}
          title="Gap between rows"
          value={styleVal(ids, "row-gap") ?? styleVal(ids, "gap")}
          placeholder={gapPlaceholder("row-gap")}
          min={0}
          onChange={(v, f) => apply(ids, { "row-gap": v }, f)}
        />
      </Row>
      <Row>
        <SelectField
          label="X"
          title="Align items in their cells horizontally"
          value={styleVal(ids, "justify-items") ?? "stretch"}
          options={ITEMS_ALIGN}
          onChange={(v) => apply(ids, { "justify-items": v === "stretch" ? null : v })}
        />
        <SelectField
          label="Y"
          title="Align items in their cells vertically"
          value={styleVal(ids, "align-items") ?? "stretch"}
          options={ITEMS_ALIGN}
          onChange={(v) => apply(ids, { "align-items": v === "stretch" ? null : v })}
        />
      </Row>
      <PaddingRows ids={ids} />
    </Section>
  );
}

/** Each track's size (1fr, 200px, auto, minmax(…)), editable one by one. */
function TrackList({
  label,
  ids,
  prop,
  value,
  tracks,
}: {
  label: string;
  ids: string[];
  prop: string;
  value: Val;
  tracks: string[] | null;
}) {
  if (tracks === null || tracks.length > 12) {
    return (
      <Row cols={1}>
        <TextField
          label={`${label}s`}
          value={value}
          mono
          lang="css-value"
          placeholder="repeat(3, 1fr)"
          onCommit={(v) => apply(ids, { [prop]: v })}
        />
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
  display: null,
  "flex-direction": null,
  gap: null,
  "row-gap": null,
  "column-gap": null,
  "align-items": null,
  "justify-content": null,
  "flex-wrap": null,
  "grid-template-columns": null,
  "grid-template-rows": null,
  "justify-items": null,
};

export function AutoLayoutSection({ ids }: { ids: string[] }) {
  const displays = ids.map((id) => cs(id)?.display ?? "block");
  const flex = displays.every((d) => d.includes("flex"));
  const grid = displays.every((d) => d.includes("grid"));

  if (!flex && !grid) {
    return <Section title="Auto layout" actions={<AddButton label="Add auto layout (Shift+A)" onClick={() => addAutoLayout()} />} />;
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
        return {
          ...LAYOUT_PROPS,
          display: "grid",
          "grid-template-columns": tracksCss(Array(n).fill("1fr")),
          gap: styleVal([id], "gap") ?? "16px",
        };
      });
    } else if (grid) {
      applyEach(ids, (id) => ({
        ...LAYOUT_PROPS,
        display: "flex",
        "flex-direction": v,
        gap: styleVal([id], "gap") ?? styleVal([id], "column-gap") ?? "8px",
      }));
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
        type="button"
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
            <NumberField
              label={<Columns2 size={12} />}
              title="Gap between items"
              value={styleVal(ids, "gap")}
              placeholder={String(round(parseFloat(computedVal(ids, "row-gap")) || 0))}
              min={0}
              onChange={(v, f) => apply(ids, { gap: v, "row-gap": null, "column-gap": null }, f)}
            />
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
        <div
          className="grid aspect-square grid-cols-3 gap-0.5 rounded-md bg-muted p-1 group-disabled/props:opacity-60"
          role="group"
          aria-label="Alignment"
        >
          {[0, 1, 2].map((y) => [0, 1, 2].map((x) => cell(x, y)))}
        </div>
      </div>
      <PaddingRows ids={ids} />
    </Section>
  );
}
