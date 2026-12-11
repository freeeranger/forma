/** Layout sections of the properties panel: frame, position, auto layout (flex/grid) and size. */
import {
  AlignHorizontalSpaceBetween, ArrowDown, ArrowRight, Columns2, Scan, WrapText,
} from "lucide-react";
import { attrsOf, frameInfo, getNode, parentOf, parseTokenModes, setAttributes, setStyles, styleOf, tokensCss, updateFrame } from "@design/core";
import { doc, LOCAL, undoManager } from "../../doc";
import { elementFor } from "../../canvas/renderer";
import { isContainer } from "../../canvas/selection";
import { addAutoLayout } from "../../commands";
import {
  AddButton, Checkbox, IconButton, NumberField, RemoveButton, Row, Section, Segmented, SelectField, TextField,
} from "./controls";
import { cn } from "@/lib/utils";
import { apply, applyEach, computedVal, MIXED, num, parentLayout, round, styleVal, type Val } from "./model";

const same = <T,>(vals: T[]): T | typeof MIXED => (vals.every((v) => v === vals[0]) ? vals[0] : MIXED);

// ---------- frames ----------

export function FrameSection({ ids }: { ids: string[] }) {
  const infos = ids.map((id) => frameInfo(doc, id));
  const sizes = ids.map((id) => elementFor(id));
  const update = (u: Parameters<typeof updateFrame>[2], final = true) => {
    doc.transact(() => ids.forEach((id) => updateFrame(doc, id, u, LOCAL)), LOCAL);
    if (final) undoManager.stopCapturing();
  };
  const str = (v: number | undefined | typeof MIXED) => (v === MIXED ? MIXED : v === undefined ? undefined : String(v));
  const hug = same(infos.map((f) => f.height === undefined));
  const clip = same(ids.map((id) => styleOf(getNode(doc, id)!)?.get("overflow") === "hidden"));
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
        <Checkbox checked={clip} label="Clip content" onChange={(on) => apply(ids, { overflow: on ? "hidden" : "visible" })} />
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

export function PositionSection({ ids }: { ids: string[] }) {
  const positions = ids.map((id) => {
    const el = elementFor(id);
    return el ? getComputedStyle(el).position : "static";
  });
  const absolute = same(positions.map((p) => p === "absolute" || p === "fixed"));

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
        setStyles(doc, [id], {
          position: "absolute",
          left: `${Math.round((r.left - pr.left) / scale - (parseFloat(pcs.borderLeftWidth) || 0))}px`,
          top: `${Math.round((r.top - pr.top) / scale - (parseFloat(pcs.borderTopWidth) || 0))}px`,
          width: `${el.offsetWidth}px`,
          height: `${el.offsetHeight}px`,
          right: null,
          bottom: null,
          margin: null,
        }, LOCAL);
      }
    }, LOCAL);
    undoManager.stopCapturing();
  };

  return (
    <Section title="Position">
      <Row cols={1}>
        <Segmented
          label="Positioning"
          value={absolute === MIXED ? MIXED : absolute ? "absolute" : "flow"}
          options={[
            { value: "flow", label: "In layout" },
            { value: "absolute", label: "Absolute" },
          ]}
          onChange={(v) =>
            v === "absolute"
              ? makeAbsolute()
              : apply(ids, { position: null, left: null, top: null, right: null, bottom: null, inset: null })
          }
        />
      </Row>
      {absolute === true && (
        <Row>
          <NumberField label="X" value={styleVal(ids, "left")} placeholder={computedVal(ids, "left")} onChange={(v, f) => apply(ids, { left: v, right: null }, f)} />
          <NumberField label="Y" value={styleVal(ids, "top")} placeholder={computedVal(ids, "top")} onChange={(v, f) => apply(ids, { top: v, bottom: null }, f)} />
        </Row>
      )}
    </Section>
  );
}

// ---------- auto layout ----------

const ALIGN = ["flex-start", "center", "flex-end"] as const;
const normAlign = (v: string) => (v === "start" || v === "normal" || v === "stretch" || v === "left" ? "flex-start" : v === "end" || v === "right" ? "flex-end" : v);

function paddingOf(id: string) {
  const el = elementFor(id);
  if (!el) return [0, 0, 0, 0];
  const cs = getComputedStyle(el);
  return [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].map((v) => round(parseFloat(v) || 0));
}

function paddingShorthand([t, r, b, l]: number[]) {
  if (t === r && r === b && b === l) return `${t}px`;
  if (t === b && r === l) return `${t}px ${r}px`;
  return `${t}px ${r}px ${b}px ${l}px`;
}

export function AutoLayoutSection({ ids }: { ids: string[] }) {
  const displays = ids.map((id) => {
    const el = elementFor(id);
    return el ? getComputedStyle(el).display : "block";
  });
  const flex = displays.every((d) => d.includes("flex"));
  const grid = displays.every((d) => d.includes("grid"));

  if (!flex && !grid) {
    return (
      <Section title="Auto layout" actions={<AddButton label="Add auto layout (Shift+A)" onClick={() => addAutoLayout()} />} />
    );
  }
  const remove = <RemoveButton label="Remove auto layout" onClick={() => apply(ids, { display: null, "flex-direction": null, gap: null, "align-items": null, "justify-content": null, "flex-wrap": null, "grid-template-columns": null })} />;

  if (grid) {
    return (
      <Section title="Grid layout" actions={remove}>
        <Row cols={1}>
          <TextField label="Columns" value={styleVal(ids, "grid-template-columns")} placeholder="repeat(3, 1fr)" mono onCommit={(v) => apply(ids, { "grid-template-columns": v })} />
        </Row>
        <Row>
          <NumberField label={<Columns2 size={12} />} title="Gap" value={styleVal(ids, "gap")} placeholder={computedVal(ids, "row-gap")} min={0} onChange={(v, f) => apply(ids, { gap: v }, f)} />
        </Row>
      </Section>
    );
  }

  const dir = same(ids.map((id) => (getComputedStyle(elementFor(id)!).flexDirection.startsWith("row") ? "row" : "column")));
  const wrap = same(ids.map((id) => getComputedStyle(elementFor(id)!).flexWrap === "wrap"));
  const justify = same(ids.map((id) => normAlign(getComputedStyle(elementFor(id)!).justifyContent)));
  const align = same(ids.map((id) => normAlign(getComputedStyle(elementFor(id)!).alignItems)));
  const pads = ids.map(paddingOf);
  const padH = same(pads.map((p) => (p[1] === p[3] ? p[1] : NaN)));
  const padV = same(pads.map((p) => (p[0] === p[2] ? p[0] : NaN)));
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

  const setPad = (side: "h" | "v", v: string | null, final: boolean) => {
    const n = num(v ?? "0") ?? 0;
    applyEach(ids, (id) => {
      const [t, r, b, l] = paddingOf(id);
      return { padding: paddingShorthand(side === "h" ? [t, n, b, n] : [n, r, n, l]) };
    }, final);
  };
  const str = (v: number | typeof MIXED) => (v === MIXED || Number.isNaN(v) ? MIXED : String(v));

  return (
    <Section title="Auto layout" actions={remove}>
      <div className="grid grid-cols-[minmax(0,1fr)_64px] items-start gap-2">
        <div className="flex min-w-0 flex-col gap-1.5">
          <Row className="grid-cols-[minmax(0,1fr)_auto]">
            <Segmented
              label="Direction"
              value={dir}
              options={[
                { value: "row", label: "Horizontal", icon: <ArrowRight size={14} /> },
                { value: "column", label: "Vertical", icon: <ArrowDown size={14} /> },
              ]}
              onChange={(v) => apply(ids, { "flex-direction": v })}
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
          <Row>
            <NumberField label={<Columns2 size={12} />} title="Gap between items" value={styleVal(ids, "gap")} placeholder={String(round(parseFloat(computedVal(ids, "row-gap")) || 0))} min={0} onChange={(v, f) => apply(ids, { gap: v, "row-gap": null, "column-gap": null }, f)} />
          </Row>
          <Row>
            <NumberField label={<Scan size={12} />} title="Horizontal padding" value={str(padH)} min={0} onChange={(v, f) => setPad("h", v, f)} />
            <NumberField label={<Scan size={12} className="rotate-90" />} title="Vertical padding" value={str(padV)} min={0} onChange={(v, f) => setPad("v", v, f)} />
          </Row>
        </div>
        <div className="grid aspect-square grid-cols-3 gap-0.5 rounded-md bg-muted p-1 group-disabled/props:opacity-60" role="group" aria-label="Alignment">
          {[0, 1, 2].map((y) => [0, 1, 2].map((x) => cell(x, y)))}
        </div>
      </div>
    </Section>
  );
}

// ---------- size ----------

type Mode = "fixed" | "hug" | "fill" | "auto";

const flexGrow = (st: Map<string, string>) => {
  const g = st.get("flex-grow") ?? st.get("flex")?.split(/\s+/)[0];
  return g === "auto" ? 1 : num(g) ?? 0;
};

function sizeMode(id: string, axis: "w" | "h"): Mode {
  const st = new Map(styleOf(getNode(doc, id)!)?.entries() ?? []);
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
  const st = styleOf(getNode(doc, id)!)!;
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

export function SizeSection({ ids }: { ids: string[] }) {
  const containers = ids.every(isContainer);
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
          onChange={(v, f) => applyEach(ids, (id) => (v === null ? setMode(id, axis, "auto") : { ...setMode(id, axis, "fixed"), [prop]: v }), f)}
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
  const clip = same(ids.map((id) => styleOf(getNode(doc, id)!)?.get("overflow") === "hidden"));
  return (
    <Section title="Size">
      <Row cols={1}>{field("w")}</Row>
      <Row cols={1}>{field("h")}</Row>
      {containers && (
        <Row cols={1}>
          <Checkbox checked={clip} label="Clip content" onChange={(on) => apply(ids, { overflow: on ? "hidden" : null })} />
        </Row>
      )}
    </Section>
  );
}
