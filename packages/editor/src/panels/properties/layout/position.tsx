import { MoveHorizontal, MoveVertical, RotateCw } from "@/ui/icons";
import { isRelative, resolveRelative } from "../../../lib/math";
import { getNode, parentOf, setStyles } from "@design/core";
import { doc, LOCAL, undoManager } from "../../../state/doc";
import { elementFor } from "../../../canvas/renderer";
import {
  constraintsOf,
  placeStyles,
  restyleFor,
  measure,
  type Constraints,
  type HConstraint,
  type VConstraint,
} from "../../../canvas/constraints";
import { writeGeometry } from "../../../state/styleTarget";
import { NumberField, Row, Section, Segmented, SelectField } from "../controls";
import { cn } from "@/lib/utils";
import { apply, applyEach, MIXED, num, round, styleVal } from "../model";

import { cs, same, str } from "./shared";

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
  const bar =
    "absolute grid place-items-center outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring rounded-xs group/bar";
  const line = (active: boolean) =>
    cn("rounded-full transition-colors", active ? "bg-primary" : "bg-muted-foreground/35 group-hover/bar:bg-muted-foreground");
  return (
    <div
      className="constraint-box relative size-16 flex-none rounded-md bg-muted group-disabled/props:opacity-60"
      role="group"
      aria-label="Constraints"
    >
      <div className="absolute inset-4 rounded-xs border border-muted-foreground/40 bg-background" aria-hidden />
      <button
        type="button"
        className={cn(bar, "inset-x-5 top-0 h-4")}
        aria-label="Pin to top"
        aria-pressed={on.top}
        onClick={(e) => pick("v", "top", e.shiftKey)}
      >
        <span className={cn(line(on.top), "h-2 w-0.5")} />
      </button>
      <button
        type="button"
        className={cn(bar, "inset-x-5 bottom-0 h-4")}
        aria-label="Pin to bottom"
        aria-pressed={on.bottom}
        onClick={(e) => pick("v", "bottom", e.shiftKey)}
      >
        <span className={cn(line(on.bottom), "h-2 w-0.5")} />
      </button>
      <button
        type="button"
        className={cn(bar, "inset-y-5 left-0 w-4")}
        aria-label="Pin to left"
        aria-pressed={on.left}
        onClick={(e) => pick("h", "left", e.shiftKey)}
      >
        <span className={cn(line(on.left), "h-0.5 w-2")} />
      </button>
      <button
        type="button"
        className={cn(bar, "inset-y-5 right-0 w-4")}
        aria-label="Pin to right"
        aria-pressed={on.right}
        onClick={(e) => pick("h", "right", e.shiftKey)}
      >
        <span className={cn(line(on.right), "h-0.5 w-2")} />
      </button>
      {/* The center cross is drawn whole; its upper arm and left arm are the buttons (whole arms would overlap). */}
      <span className={cn(line(on.hc), "pointer-events-none absolute inset-y-5 left-1/2 w-0.5 -translate-x-1/2")} aria-hidden />
      <span className={cn(line(on.vc), "pointer-events-none absolute inset-x-5 top-1/2 h-0.5 -translate-y-1/2")} aria-hidden />
      <button
        type="button"
        className={cn(bar, "top-5 left-1/2 h-[11px] w-3 -translate-x-1/2 hover:bg-muted-foreground/20")}
        aria-label="Center horizontally"
        aria-pressed={on.hc}
        onClick={() => pick("h", "center", false)}
      />
      <button
        type="button"
        className={cn(bar, "top-1/2 left-5 h-3 w-[11px] -translate-y-1/2 hover:bg-muted-foreground/20")}
        aria-label="Center vertically"
        aria-pressed={on.vc}
        onClick={() => pick("v", "center", false)}
      />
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
    if (n === undefined && !isRelative(v)) return;
    applyEach(
      ids,
      (id) => {
        const m = measure(id);
        if (!m) return {};
        // "+16" on layers at different places: each moves from its own.
        const at = isRelative(v) ? resolveRelative(v, m.box[axis])! : n!;
        return placeStyles(constraintsOf(id), { ...m.box, [axis]: at }, m.parent, false);
      },
      final,
    );
  };
  const setConstraints = (next: Partial<Constraints>) => applyEach(ids, (id) => restyleFor(id, { ...constraintsOf(id), ...next }) ?? {});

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
          <NumberField
            label="Top"
            title="Sticks this far from the top of the scrolling area (in preview, as you scroll)"
            value={styleVal(ids, "top")}
            placeholder="0"
            onChange={(v, f) => apply(ids, { top: v ?? "0px" }, f)}
          />
          <NumberField
            label="Z"
            title="Stacking order (z-index): above the content it scrolls over"
            unit=""
            value={styleVal(ids, "z-index")}
            placeholder="auto"
            onChange={(v, f) => apply(ids, { "z-index": v }, f)}
          />
        </Row>
      )}
      {absolute === true && (
        <>
          <Row>
            <NumberField
              label="X"
              title="Distance from the parent's left edge"
              value={str(same(boxes.map((b) => b?.box.x)))}
              onChange={(v, f) => moveTo("x", v, f)}
            />
            <NumberField
              label="Y"
              title="Distance from the parent's top edge"
              value={str(same(boxes.map((b) => b?.box.y)))}
              onChange={(v, f) => moveTo("y", v, f)}
            />
          </Row>
          <div className="flex items-center gap-2">
            <ConstraintBox c={c} onChange={setConstraints} />
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <SelectField
                label={<MoveHorizontal />}
                title="Horizontal constraint: what the layer keeps when its parent gets wider"
                value={c === MIXED ? MIXED : c.h}
                options={H_OPTIONS}
                onChange={(h) => setConstraints({ h: h as HConstraint })}
              />
              <SelectField
                label={<MoveVertical />}
                title="Vertical constraint: what the layer keeps when its parent gets taller"
                value={c === MIXED ? MIXED : c.v}
                options={V_OPTIONS}
                onChange={(v) => setConstraints({ v: v as VConstraint })}
              />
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
