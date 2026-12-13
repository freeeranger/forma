import { Link2, Link2Off } from "lucide-react";
import { elementFor } from "../../../canvas/renderer";
import { isContainer } from "../../../canvas/selection";
import { AddMenu, IconButton, Note, NumberField, RemoveButton, Row, Section, SelectField } from "../controls";
import { apply, applyEach, MIXED, num, parentLayout, round, styleVal, stylesOf, type Val } from "../model";

import { same } from "./shared";
import { OverflowField } from "./frame";

// ---------- size ----------

type Mode = "fixed" | "hug" | "fill" | "auto";

const flexGrow = (st: Map<string, string>) => {
  const g = st.get("flex-grow") ?? st.get("flex")?.split(/\s+/)[0];
  return g === "auto" ? 1 : (num(g) ?? 0);
};

function sizeMode(id: string, axis: "w" | "h"): Mode {
  const st = stylesOf(id);
  const v = st.get(axis === "w" ? "width" : "height");
  const parent = parentLayout(id);
  const grows = flexGrow(st) > 0;
  const stretch = st.get("align-self") === "stretch";
  if (v && /^\d*\.?\d+px$/.test(v)) return "fixed";
  if (
    v === "100%" ||
    (axis === "w"
      ? (parent === "row" && grows) || (parent === "column" && stretch)
      : (parent === "column" && grows) || (parent === "row" && stretch))
  )
    return "fill";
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
      return { ...clear, [prop]: `${axis === "w" ? (el?.offsetWidth ?? 100) : (el?.offsetHeight ?? 100)}px` };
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
          onChange={(v, f) =>
            applyEach(
              ids,
              (id) =>
                v === null
                  ? setMode(id, axis, "auto")
                  : { ...setMode(id, axis, "fixed"), [prop]: v, ...(locked && axis === "h" ? { width: null } : {}) },
              f,
            )
          }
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
            <AddMenu
              label="Add min or max size"
              options={LIMITS.filter((l) => !limits.includes(l))}
              onPick={(p) =>
                applyEach(ids, (id) => {
                  const el = elementFor(id);
                  return { [p]: `${p.endsWith("width") ? (el?.offsetWidth ?? 0) : (el?.offsetHeight ?? 0)}px` };
                })
              }
            />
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
