import { useState } from "react";
import { Scan } from "lucide-react";
import {
  AddButton, AddMenu, Checkbox, ColorField, IconButton, NumberField, RemoveButton, Row, Section, SelectField, TextField,
} from "./controls";
import { apply, computedVal, isColorToken, MIXED, round, splitTop, styleVal, type Val } from "./model";
import { getNode, styleOf } from "@design/core";
import { doc } from "../../doc";

// ---------- appearance: opacity + radius ----------

const CORNERS = [
  ["border-top-left-radius", "Top left"],
  ["border-top-right-radius", "Top right"],
  ["border-bottom-right-radius", "Bottom right"],
  ["border-bottom-left-radius", "Bottom left"],
] as const;

export function AppearanceSection({ ids }: { ids: string[] }) {
  const radius = styleVal(ids, "border-radius");
  const hasCorners = CORNERS.some(([p]) => styleVal(ids, p) !== undefined);
  const [perCorner, setPerCorner] = useState(false);
  const corners = perCorner || hasCorners || (radius !== undefined && radius !== MIXED && splitTop(radius, " ").length > 1);

  return (
    <Section title="Appearance">
      <Row>
        <NumberField
          label="%"
          title="Opacity"
          value={styleVal(ids, "opacity")}
          placeholder="100"
          min={0}
          max={100}
          unit=""
          toDisplay={(v) => (/^[\d.]+$/.test(v) ? String(round(parseFloat(v) * 100)) : v.replace(/%$/, ""))}
          fromNumber={(n) => String(round(n / 100, 2))}
          onChange={(v, f) => apply(ids, { opacity: v === "1" ? null : v }, f)}
        />
        <div className="field-with-action">
          {!corners ? (
            <NumberField
              label={<span className="radius-glyph" aria-hidden />}
              title="Corner radius"
              value={radius}
              placeholder="0"
              min={0}
              onChange={(v, f) => apply(ids, { "border-radius": v }, f)}
            />
          ) : (
            <span className="muted field-note">Per corner</span>
          )}
          <IconButton label="Independent corners" active={corners} onClick={() => {
            if (corners) {
              // Collapse to the top-left value.
              const tl = computedVal(ids, "border-top-left-radius");
              apply(ids, { "border-radius": tl === MIXED || tl === "0px" ? null : tl });
              setPerCorner(false);
            } else setPerCorner(true);
          }}>
            <Scan size={14} />
          </IconButton>
        </div>
      </Row>
      {corners && (
        <Row cols={4}>
          {CORNERS.map(([p, name]) => (
            <NumberField
              key={p}
              label={<span className={`corner-glyph ${p.split("-").slice(1, 3).join("-")}`} aria-hidden />}
              title={`${name} radius`}
              value={styleVal(ids, p)}
              placeholder={computedVal(ids, p).replace(/px$/, "")}
              min={0}
              onChange={(v, f) => apply(ids, { [p]: v }, f)}
            />
          ))}
        </Row>
      )}
    </Section>
  );
}

// ---------- fill ----------

const isPlainColor = (v: string) => splitTop(v, " ").length === 1 && isColorToken(v);

export function FillSection({ ids }: { ids: string[] }) {
  const bg = styleVal(ids, "background");
  const bgc = styleVal(ids, "background-color");
  const computed = computedVal(ids, "background-color");
  const remove = () => apply(ids, { background: null, "background-color": null });

  if (bg === undefined && bgc === undefined) {
    return (
      <Section title="Fill" actions={<AddButton label="Add fill" onClick={() => apply(ids, { "background-color": "#ffffff" })} />}>
        {computed !== MIXED && computed !== "rgba(0, 0, 0, 0)" && <p className="prop-note">Inherited or from CSS: {computed}</p>}
      </Section>
    );
  }
  // A gradient or image background: edit it as text.
  const complex = bg !== undefined && (bg === MIXED || !isPlainColor(bg));
  return (
    <Section title="Fill" actions={<RemoveButton label="Remove fill" onClick={remove} />}>
      {complex && (
        <Row cols={1}>
          <TextField value={bg} mono title="background" onCommit={(v) => apply(ids, { background: v })} />
        </Row>
      )}
      {(!complex || bgc !== undefined) && (
        <Row cols={1}>
          <ColorField
            label="Fill"
            value={complex ? bgc : bg ?? bgc}
            computed={computed}
            onChange={(v, f) => apply(ids, complex || bg === undefined ? { "background-color": v } : { background: v }, f)}
          />
        </Row>
      )}
    </Section>
  );
}

// ---------- stroke ----------

const BORDER_STYLES = ["solid", "dashed", "dotted", "double", "none", "hidden", "groove", "ridge", "inset", "outset"];
const BORDER_PARTS = [
  "border-top", "border-right", "border-bottom", "border-left", "border-width", "border-style", "border-color",
  "border-top-width", "border-right-width", "border-bottom-width", "border-left-width",
  "border-top-color", "border-right-color", "border-bottom-color", "border-left-color",
  "border-top-style", "border-right-style", "border-bottom-style", "border-left-style",
];

function parseBorder(v: string) {
  let width = "1px", style = "solid", color = "currentColor";
  for (const part of splitTop(v, " ")) {
    if (BORDER_STYLES.includes(part)) style = part;
    else if (/^-?\d*\.?\d+(px|em|rem)?$/.test(part) || /^(thin|medium|thick)$/.test(part)) width = part;
    else color = part;
  }
  return { width, style, color };
}

export function StrokeSection({ ids }: { ids: string[] }) {
  const border = styleVal(ids, "border");
  const parts = BORDER_PARTS.filter((p) => styleVal(ids, p) !== undefined);
  const removeAll = () => apply(ids, Object.fromEntries(["border", ...BORDER_PARTS].map((p) => [p, null])));

  if ((border === undefined || border === "none" || border === "0") && parts.length === 0) {
    return <Section title="Stroke" actions={<AddButton label="Add stroke" onClick={() => apply(ids, { border: "1px solid #000000" })} />} />;
  }
  if (border === MIXED || border === undefined) {
    return (
      <Section title="Stroke" actions={<RemoveButton label="Remove stroke" onClick={removeAll} />}>
        <p className="prop-note">
          {border === MIXED ? "Mixed strokes." : `Set with ${parts.join(", ")}.`} Edit in CSS below, or{" "}
          <button className="link-btn" onClick={() => apply(ids, { border: "1px solid #000000", ...Object.fromEntries(BORDER_PARTS.map((p) => [p, null])) })}>
            reset to one stroke
          </button>
          .
        </p>
      </Section>
    );
  }
  const b = parseBorder(border);
  const set = (u: Partial<typeof b>, final = true) => {
    const n = { ...b, ...u };
    apply(ids, { border: `${n.width} ${n.style} ${n.color}` }, final);
  };
  return (
    <Section title="Stroke" actions={<RemoveButton label="Remove stroke" onClick={removeAll} />}>
      <Row cols={1}>
        <ColorField label="Stroke" value={b.color} computed={computedVal(ids, "border-top-color")} onChange={(v, f) => set({ color: v ?? "currentColor" }, f)} />
      </Row>
      <Row>
        <NumberField label="W" title="Stroke width" value={b.width} min={0} onChange={(v, f) => set({ width: v ?? "1px" }, f)} />
        <SelectField title="Stroke style" value={b.style} options={BORDER_STYLES.slice(0, 4).map((s) => ({ value: s, label: s[0].toUpperCase() + s.slice(1) }))} onChange={(s) => set({ style: s })} />
      </Row>
      {parts.length > 0 && <p className="prop-note">Also set: {parts.join(", ")} (see CSS).</p>}
    </Section>
  );
}

// ---------- effects ----------

type Shadow = { inset: boolean; x: string; y: string; blur: string; spread: string; color: string };

function parseShadows(v: string): Shadow[] | null {
  if (v === "none") return [];
  const out: Shadow[] = [];
  for (const one of splitTop(v, ",")) {
    const s: Shadow = { inset: false, x: "0px", y: "0px", blur: "0px", spread: "0px", color: "rgba(0, 0, 0, 0.25)" };
    const lengths: string[] = [];
    for (const part of splitTop(one, " ")) {
      if (part === "inset") s.inset = true;
      else if (/^-?\d*\.?\d+(px|em|rem)?$/.test(part)) lengths.push(part);
      else if (isColorToken(part)) s.color = part;
      else return null;
    }
    if (lengths.length < 2 || lengths.length > 4) return null;
    [s.x, s.y, s.blur = "0px", s.spread = "0px"] = lengths;
    out.push(s);
  }
  return out;
}

const shadowCss = (list: Shadow[]) =>
  list.length === 0 ? null : list.map((s) => `${s.inset ? "inset " : ""}${s.x} ${s.y} ${s.blur} ${s.spread} ${s.color}`).join(", ");

const blurOf = (v: Val) => (v === undefined || v === MIXED ? null : /^blur\(([^)]*)\)$/.exec(v.trim())?.[1] ?? null);

export function EffectsSection({ ids }: { ids: string[] }) {
  const raw = styleVal(ids, "box-shadow");
  const shadows = raw === undefined ? [] : raw === MIXED ? null : parseShadows(raw);
  const filter = styleVal(ids, "filter");
  const backdrop = styleVal(ids, "backdrop-filter");
  const layerBlur = blurOf(filter);
  const bgBlur = blurOf(backdrop);

  const setShadows = (list: Shadow[], final = true) => apply(ids, { "box-shadow": shadowCss(list) }, final);
  const add = (kind: string) => {
    if (kind === "drop" || kind === "inner") {
      const base = shadows ?? [];
      setShadows([...base, { inset: kind === "inner", x: "0px", y: "4px", blur: "12px", spread: "0px", color: "rgba(0, 0, 0, 0.15)" }]);
    } else if (kind === "blur") apply(ids, { filter: "blur(4px)" });
    else if (kind === "bg-blur") apply(ids, { "backdrop-filter": "blur(12px)", "-webkit-backdrop-filter": null });
  };

  const options = [
    { value: "drop", label: "Drop shadow" },
    { value: "inner", label: "Inner shadow" },
    ...(filter === undefined ? [{ value: "blur", label: "Layer blur" }] : []),
    ...(backdrop === undefined ? [{ value: "bg-blur", label: "Background blur" }] : []),
  ];

  return (
    <Section title="Effects" actions={<AddMenu label="Add effect" options={options} onPick={add} />}>
      {shadows === null && raw !== undefined && (
        <div className="effect">
          <div className="effect-head">
            <span>Shadow</span>
            <RemoveButton label="Remove shadows" onClick={() => apply(ids, { "box-shadow": null })} />
          </div>
          <TextField value={raw} mono title="box-shadow" onCommit={(v) => apply(ids, { "box-shadow": v })} />
        </div>
      )}
      {shadows?.map((s, i) => {
        const update = (u: Partial<Shadow>, final = true) => setShadows(shadows.map((o, j) => (j === i ? { ...o, ...u } : o)), final);
        return (
          <div className="effect" key={i}>
            <div className="effect-head">
              <span>{s.inset ? "Inner shadow" : "Drop shadow"}</span>
              <RemoveButton label="Remove shadow" onClick={() => setShadows(shadows.filter((_, j) => j !== i))} />
            </div>
            <Row cols={4}>
              <NumberField label="X" value={s.x} onChange={(v, f) => update({ x: v ?? "0px" }, f)} />
              <NumberField label="Y" value={s.y} onChange={(v, f) => update({ y: v ?? "0px" }, f)} />
              <NumberField label="B" title="Blur" value={s.blur} min={0} onChange={(v, f) => update({ blur: v ?? "0px" }, f)} />
              <NumberField label="S" title="Spread" value={s.spread} onChange={(v, f) => update({ spread: v ?? "0px" }, f)} />
            </Row>
            <Row cols={1}>
              <ColorField label="Shadow" value={s.color} onChange={(v, f) => update({ color: v ?? "rgba(0, 0, 0, 0.25)" }, f)} />
            </Row>
            <Checkbox checked={s.inset} label="Inner" onChange={(on) => update({ inset: on })} />
          </div>
        );
      })}
      {filter !== undefined && (
        <div className="effect">
          <div className="effect-head">
            <span>{layerBlur !== null ? "Layer blur" : "Filter"}</span>
            <RemoveButton label="Remove filter" onClick={() => apply(ids, { filter: null })} />
          </div>
          {layerBlur !== null ? (
            <NumberField label="B" title="Blur radius" value={layerBlur} min={0} onChange={(v, f) => apply(ids, { filter: v ? `blur(${v})` : null }, f)} />
          ) : (
            <TextField value={filter} mono title="filter" onCommit={(v) => apply(ids, { filter: v })} />
          )}
        </div>
      )}
      {backdrop !== undefined && (
        <div className="effect">
          <div className="effect-head">
            <span>{bgBlur !== null ? "Background blur" : "Backdrop filter"}</span>
            <RemoveButton label="Remove background blur" onClick={() => apply(ids, { "backdrop-filter": null })} />
          </div>
          {bgBlur !== null ? (
            <NumberField label="B" title="Blur radius" value={bgBlur} min={0} onChange={(v, f) => apply(ids, { "backdrop-filter": v ? `blur(${v})` : null }, f)} />
          ) : (
            <TextField value={backdrop} mono title="backdrop-filter" onCommit={(v) => apply(ids, { "backdrop-filter": v })} />
          )}
        </div>
      )}
    </Section>
  );
}

/** All inline style properties across the selection, in order of first appearance. */
export function styleProps(ids: string[]): string[] {
  const seen = new Set<string>();
  for (const id of ids) for (const k of styleOf(getNode(doc, id)!)?.keys() ?? []) seen.add(k);
  return [...seen];
}
