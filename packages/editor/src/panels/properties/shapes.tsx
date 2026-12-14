/**
 * Shape tool sections: a boolean group's operation, live modifiers (corner radius, offset,
 * simplify) on vectors, polygons, stars and booleans, and a mask group's type.
 */
import { Blend, CornerUpRight, Scan, Spline, SquaresExclude, SquaresIntersect, SquaresSubtract, SquaresUnite, Waves } from "lucide-react";
import { attrsOf, formatRadii, getNode, parseRadii, setAttributes, type BoolOp } from "@design/core";
import { doc, LOCAL, undoManager } from "../../state/doc";
import { flattenSelection, isMaskLayer, releaseMaskSelection, setBooleanOp } from "../../commands/shapes";
import { useEditor } from "../../state/store";
import { unkey } from "../../canvas/vector";
import { layerTopics, useChanges } from "../../state/changes";
import { Button } from "@/ui/button";
import { Kbd } from "@/ui/kbd";
import { NumberField, Row, Section, Segmented, SelectField } from "./controls";
import { MIXED, num, round } from "./model";
import { formatKeys } from "../../commands/keys";

const attrOf = (id: string, k: string) => attrsOf(getNode(doc, id)!)?.get(k);
const same = (ids: string[], k: string) => {
  const v = ids.map((id) => attrOf(id, k));
  return v.every((x) => x === v[0]) ? v[0] : MIXED;
};

/** Set (or with null, remove) an attribute on layers; `final` ends the undo step (a drag in a field isn't). */
function setAttr(ids: string[], k: string, v: string | null, final = true) {
  doc.transact(() => {
    for (const id of ids) setAttributes(doc, id, { [k]: v }, LOCAL);
  }, LOCAL);
  if (final) undoManager.stopCapturing();
}

const OPS: { value: BoolOp; label: string; icon: React.ReactNode }[] = [
  { value: "union", label: "Union", icon: <SquaresUnite className="size-4" /> },
  { value: "subtract", label: "Subtract", icon: <SquaresSubtract className="size-4" /> },
  { value: "intersect", label: "Intersect", icon: <SquaresIntersect className="size-4" /> },
  { value: "exclude", label: "Exclude", icon: <SquaresExclude className="size-4" /> },
];

/** A boolean group: which operation combines its shapes (they stay editable inside it). */
export function BooleanSection({ ids }: { ids: string[] }) {
  const op = same(ids, "data-op") ?? "union";
  return (
    <Section title="Boolean">
      <Segmented<BoolOp>
        label="Boolean operation"
        value={op === MIXED ? null : (op as BoolOp)}
        options={OPS}
        onChange={(v) => setBooleanOp(ids, v)}
      />
      <p className="px-1 text-2xs leading-snug text-muted-foreground">
        The shapes inside stay editable: double-click to go in. Resizing the group scales them.
      </p>
      <Button variant="secondary" size="sm" className="w-full" onClick={() => void flattenSelection()}>
        <Spline data-icon="inline-start" />
        Flatten to one vector
        <Kbd className="ml-auto">{formatKeys("Mod+E")}</Kbd>
      </Button>
    </Section>
  );
}

const JOINS = [
  { value: "miter", label: "Miter" },
  { value: "round", label: "Round" },
  { value: "bevel", label: "Bevel" },
];

/**
 * Live modifiers: the shape's own points stay as drawn; what's drawn is rounded, simplified and
 * offset. Flatten bakes them in.
 */
export function ModifiersSection({ ids }: { ids: string[] }) {
  useChanges(layerTopics(ids));
  const ve = useEditor((s) => s.vectorEdit);
  const radius = same(ids, "data-radius");
  const offset = same(ids, "data-offset");
  const simplify = same(ids, "data-simplify");
  const offsetOn = offset !== MIXED && !!offset && Number(offset) !== 0;
  const simp = simplify === MIXED ? MIXED : String(round(Number(simplify ?? 0)));
  const point = ve && ids.length === 1 && ve.id === ids[0] && ve.sel.length >= 1 ? ve.sel : null;
  return (
    <Section title="Shape">
      <Row>
        <NumberField
          label={<CornerUpRight />}
          title="Corner radius: rounds every corner of the shape (its points stay as they are)"
          value={radius === MIXED ? MIXED : radius ? `${radius}px` : "0px"}
          min={0}
          onChange={(v, f) => setAttr(ids, "data-radius", v && (num(v) ?? 0) > 0 ? String(round(num(v)!)) : null, f)}
        />
        <NumberField
          label={<Scan />}
          title="Offset: grow (or with a negative value, shrink) the outline"
          value={offset === MIXED ? MIXED : offset ? `${offset}px` : "0px"}
          onChange={(v, f) => setAttr(ids, "data-offset", v && (num(v) ?? 0) !== 0 ? String(round(num(v)!)) : null, f)}
        />
      </Row>
      {offsetOn && (
        <Row>
          <SelectField
            label="Offset corners"
            title="Corners of the offset outline"
            value={same(ids, "data-offset-join") ?? "miter"}
            options={JOINS}
            onChange={(v) => setAttr(ids, "data-offset-join", v === "miter" ? null : v)}
          />
        </Row>
      )}
      <div className="grid grid-cols-[auto_minmax(0,1fr)_4.5rem] items-center gap-2">
        <Waves className="size-3.5 text-muted-foreground" aria-hidden />
        <input
          type="range"
          aria-label="Simplify"
          title="Simplify: fewer points, smoother curves"
          className="simplify-range h-4 w-full min-w-0 accent-primary"
          min={0}
          max={100}
          step={1}
          value={simp === MIXED ? 0 : Number(simp)}
          onChange={(e) => setAttr(ids, "data-simplify", Number(e.target.value) > 0 ? e.target.value : null, false)}
          onPointerUp={() => undoManager.stopCapturing()}
          onKeyUp={() => undoManager.stopCapturing()}
        />
        <NumberField
          label="%"
          title="Simplify (0–100)"
          unit=""
          min={0}
          max={100}
          value={simp}
          onChange={(v, f) => setAttr(ids, "data-simplify", v && (num(v) ?? 0) > 0 ? String(Math.round(num(v)!)) : null, f)}
        />
      </div>
      {point && <PointRadius id={ids[0]} keys={point} />}
    </Section>
  );
}

/** While editing points: the radius of the selected points' corners (over the layer's radius). */
function PointRadius({ id, keys }: { id: string; keys: string[] }) {
  const radii = parseRadii(attrOf(id, "data-radii"));
  const vals = keys.map((k) => radii.get(k));
  const value = vals.every((v) => v === vals[0]) ? (vals[0] === undefined ? "" : `${vals[0]}px`) : MIXED;
  return (
    <Row cols={1}>
      <NumberField
        label={<CornerUpRight />}
        title={keys.length === 1 ? "This point's corner radius" : "The selected points' corner radius"}
        placeholder={attrOf(id, "data-radius") ? `${attrOf(id, "data-radius")}px (shape)` : "0px"}
        value={value}
        min={0}
        onChange={(v, f) => {
          const next = parseRadii(attrOf(id, "data-radii"));
          const n = v === null || v === "" ? undefined : num(v);
          for (const k of keys) {
            const { si, ni } = unkey(k);
            if (n === undefined) next.delete(`${si}:${ni}`);
            else next.set(`${si}:${ni}`, Math.max(0, n));
          }
          setAttr([id], "data-radii", formatRadii(next) || null, f);
        }}
      />
    </Row>
  );
}

const MASKS = [
  { value: "alpha", label: "Alpha" },
  { value: "vector", label: "Vector" },
  { value: "luminance", label: "Luminance" },
];

/** A mask group (or its mask): how the mask hides what's above it. */
export function MaskSection({ id }: { id: string }) {
  const group = attrsOf(getNode(doc, id)!)?.has("data-mask") ? id : (getNode(doc, id)!.get("parent") as string);
  const type = attrOf(group, "data-mask") || "alpha";
  return (
    <Section title={isMaskLayer(id) ? "Mask (this layer)" : "Mask group"}>
      <Row>
        <SelectField
          label="Mask"
          title="Alpha: the mask's shape and transparency (its picture, gradient or opacity). Vector: its outline only. Luminance: its brightness."
          value={type}
          options={MASKS}
          onChange={(v) => setAttr([group], "data-mask", v)}
        />
        <Button variant="secondary" size="sm" onClick={() => void releaseMaskSelection()}>
          <Blend data-icon="inline-start" />
          Release
        </Button>
      </Row>
      <p className="px-1 text-2xs leading-snug text-muted-foreground">
        The first layer is the mask: the layers above it show only inside it.
      </p>
    </Section>
  );
}
