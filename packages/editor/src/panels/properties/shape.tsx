/** Line and Vector sections: paint and shape of lines (core/shapes.ts), vectors, polygons and stars (core/vector.ts). */
import { ArrowLeft, ArrowRight, Hexagon, Minus, PenTool, Star as StarIcon } from "lucide-react";
import { attrsOf, getNode, regenerateShape, setAttributes, updateLine, type Heads } from "@design/core";
import { doc, LOCAL, undoManager } from "../../state/doc";
import { captureFrame, commit, pathOf, startVectorEdit, unkey } from "../../canvas/vector";
import { useEditor } from "../../state/store";
import { Button } from "@/ui/button";
import { Kbd } from "@/ui/kbd";
import { AddButton, ColorField, NumberField, RemoveButton, Row, Section, Segmented, SelectField } from "./controls";
import { apply, computedVal, MIXED, num, round, styleVal } from "./model";
import { layerTopics, useChanges } from "../../state/changes";

const headsOf = (id: string) => (attrsOf(getNode(doc, id)!)?.get("data-heads") as Heads | undefined) ?? "none";
const has = (h: Heads, end: "start" | "end") => h === "both" || h === end;
const combine = (start: boolean, end: boolean): Heads => (start && end ? "both" : start ? "start" : end ? "end" : "none");

const DASHES = [
  { value: "solid", label: "Solid" },
  { value: "dashed", label: "Dashed" },
  { value: "dotted", label: "Dotted" },
];
const dashFor = (kind: string, sw: number) =>
  kind === "dashed" ? `${sw * 3}px ${sw * 2}px` : kind === "dotted" ? `0px ${sw * 2}px` : null;
const kindOf = (v: string | undefined) => (!v || v === "none" ? "solid" : /^0(px)?\s/.test(v) ? "dotted" : "dashed");

export function LineSection({ ids }: { ids: string[] }) {
  const heads = ids.map(headsOf);
  const start = heads.every((h) => has(h, "start")) ? true : heads.some((h) => has(h, "start")) ? MIXED : false;
  const end = heads.every((h) => has(h, "end")) ? true : heads.some((h) => has(h, "end")) ? MIXED : false;
  const width = styleVal(ids, "stroke-width");
  const sw = num(width === MIXED ? undefined : width) ?? 2;
  const dash = styleVal(ids, "stroke-dasharray");
  const kind = dash === MIXED ? MIXED : kindOf(dash);

  const setHeads = (at: "start" | "end", on: boolean) => {
    doc.transact(() => {
      for (const id of ids) {
        const h = headsOf(id);
        updateLine(doc, id, { heads: combine(at === "start" ? on : has(h, "start"), at === "end" ? on : has(h, "end")) }, LOCAL);
      }
    }, LOCAL);
    undoManager.stopCapturing();
  };
  const setWidth = (v: string | null, final: boolean) => {
    const n = Math.max(0.5, num(v ?? "") ?? 2);
    doc.transact(() => {
      for (const id of ids) {
        updateLine(doc, id, { strokeWidth: n }, LOCAL);
        // Dashes scale with the weight.
        const d = styleVal([id], "stroke-dasharray");
        if (d && d !== MIXED) apply([id], { "stroke-dasharray": dashFor(kindOf(d), n) }, false);
      }
    }, LOCAL);
    if (final) undoManager.stopCapturing();
  };

  return (
    <Section title="Line">
      <Row cols={1}>
        <ColorField
          label="Line color"
          value={styleVal(ids, "stroke")}
          computed={computedVal(ids, "stroke")}
          onChange={(v, f) => apply(ids, { stroke: v ?? "#1e1e1e" }, f)}
        />
      </Row>
      <Row>
        <NumberField label={<Minus />} title="Line weight" value={width} min={0.5} onChange={setWidth} />
        <SelectField
          title="Dashes"
          value={kind}
          options={DASHES}
          onChange={(k) =>
            apply(ids, {
              "stroke-dasharray": dashFor(k, sw),
              "stroke-linecap": k === "dotted" ? "round" : (styleVal(ids, "stroke-linecap") ?? "round"),
            })
          }
        />
      </Row>
      <Row>
        <Segmented
          label="Start"
          value={start === MIXED ? null : start ? "arrow" : "none"}
          options={[
            { value: "none", label: "No arrow at the start", icon: <Minus size={14} /> },
            { value: "arrow", label: "Arrow at the start", icon: <ArrowLeft size={14} /> },
          ]}
          onChange={(v) => setHeads("start", v === "arrow")}
        />
        <Segmented
          label="End"
          value={end === MIXED ? null : end ? "arrow" : "none"}
          options={[
            { value: "none", label: "No arrow at the end", icon: <Minus size={14} /> },
            { value: "arrow", label: "Arrow at the end", icon: <ArrowRight size={14} /> },
          ]}
          onChange={(v) => setHeads("end", v === "arrow")}
        />
      </Row>
      <Row cols={1}>
        <SelectField
          label="Caps"
          title="Line ends"
          value={styleVal(ids, "stroke-linecap") ?? "butt"}
          options={[
            { value: "round", label: "Round" },
            { value: "square", label: "Square" },
            { value: "butt", label: "Flat" },
          ]}
          onChange={(v) => apply(ids, { "stroke-linecap": v === "butt" ? null : v })}
        />
      </Row>
    </Section>
  );
}

// ---------- vectors, polygons, stars ----------

const shapeOf = (id: string) => attrsOf(getNode(doc, id)!)?.get("data-shape");
const attrOf = (id: string, k: string) => attrsOf(getNode(doc, id)!)?.get(k);

export function VectorSection({ ids }: { ids: string[] }) {
  const shapes = new Set(ids.map(shapeOf));
  const kind = shapes.size === 1 ? [...shapes][0] : undefined;
  const sameAttr = (k: string) => {
    const v = ids.map((id) => attrOf(id, k));
    return v.every((x) => x === v[0]) ? v[0] : MIXED;
  };
  const setShapeAttr = (k: string, v: string, final = true) => {
    doc.transact(() => {
      for (const id of ids) {
        setAttributes(doc, id, { [k]: v }, LOCAL);
        regenerateShape(doc, id, LOCAL);
      }
    }, LOCAL);
    if (final) undoManager.stopCapturing();
  };
  const fill = styleVal(ids, "fill");
  const width = styleVal(ids, "stroke-width");
  const sw = num(width === MIXED ? undefined : width) ?? 0;
  const dash = styleVal(ids, "stroke-dasharray");
  const kindOfDash = dash === MIXED ? MIXED : kindOf(dash);
  // A boolean's fill rule comes from its operation, and its points are its shapes'.
  const bool = ids.some((id) => shapeOf(id) === "boolean");
  return (
    <Section title={bool ? "Fill & stroke" : kind === "polygon" ? "Polygon" : kind === "star" ? "Star" : "Vector"}>
      {kind === "polygon" && (
        <Row>
          <NumberField
            label={<Hexagon />}
            title="Sides"
            unit=""
            min={3}
            max={60}
            value={sameAttr("data-sides")}
            onChange={(v, f) => v && setShapeAttr("data-sides", String(Math.round(Math.max(3, Math.min(60, num(v) ?? 3)))), f)}
          />
        </Row>
      )}
      {kind === "star" && (
        <Row>
          <NumberField
            label={<StarIcon />}
            title="Points"
            unit=""
            min={3}
            max={60}
            value={sameAttr("data-points")}
            onChange={(v, f) => v && setShapeAttr("data-points", String(Math.round(Math.max(3, Math.min(60, num(v) ?? 5)))), f)}
          />
          <NumberField
            label="%"
            title="Inner radius"
            unit=""
            min={5}
            max={100}
            value={(() => {
              const r = sameAttr("data-ratio");
              return r === MIXED ? MIXED : String(round(Number(r ?? 0.38) * 100));
            })()}
            onChange={(v, f) => v && setShapeAttr("data-ratio", String(Math.max(0.05, Math.min(1, (num(v) ?? 38) / 100))), f)}
          />
        </Row>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1">
        {fill === "none" ? (
          <span className="pl-1 text-xs text-muted-foreground">No fill</span>
        ) : (
          <ColorField
            label="Fill"
            value={fill}
            computed={computedVal(ids, "fill")}
            onChange={(v, f) => apply(ids, { fill: v ?? "none" }, f)}
          />
        )}
        {fill === "none" ? (
          <AddButton label="Add fill" onClick={() => apply(ids, { fill: "#d9d9d9" })} />
        ) : (
          <RemoveButton label="Remove fill" onClick={() => apply(ids, { fill: "none" })} />
        )}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1">
        <ColorField
          label="Stroke"
          value={styleVal(ids, "stroke")}
          computed={computedVal(ids, "stroke")}
          onChange={(v, f) => apply(ids, { stroke: v ?? "#1e1e1e", ...(sw === 0 ? { "stroke-width": "1px" } : {}) }, f)}
        />
        {!bool && (
          <SelectField
            className="w-24"
            title="Fill rule: how overlapping parts of the path fill"
            value={styleVal(ids, "fill-rule") ?? "nonzero"}
            options={[
              { value: "nonzero", label: "Nonzero" },
              { value: "evenodd", label: "Even-odd" },
            ]}
            onChange={(v) => apply(ids, { "fill-rule": v === "nonzero" ? null : v })}
          />
        )}
      </div>
      <Row>
        <NumberField
          label={<Minus />}
          title="Stroke weight (0: no stroke)"
          value={width}
          min={0}
          onChange={(v, f) =>
            apply(
              ids,
              {
                "stroke-width": v ?? "0px",
                ...(dash && dash !== MIXED && v ? { "stroke-dasharray": dashFor(kindOf(dash), num(v) ?? 1) } : {}),
              },
              f,
            )
          }
        />
        <SelectField
          title="Dashes"
          value={kindOfDash}
          options={DASHES}
          onChange={(k) => apply(ids, { "stroke-dasharray": dashFor(k, sw || 1) })}
        />
      </Row>
      <Row>
        <SelectField
          label="Caps"
          title="Ends of open paths"
          value={styleVal(ids, "stroke-linecap") ?? "butt"}
          options={[
            { value: "round", label: "Round" },
            { value: "square", label: "Square" },
            { value: "butt", label: "Flat" },
          ]}
          onChange={(v) => apply(ids, { "stroke-linecap": v === "butt" ? null : v })}
        />
        <SelectField
          label="Join"
          title="Corners of the stroke"
          value={styleVal(ids, "stroke-linejoin") ?? "miter"}
          options={[
            { value: "round", label: "Round" },
            { value: "miter", label: "Miter" },
            { value: "bevel", label: "Bevel" },
          ]}
          onChange={(v) => apply(ids, { "stroke-linejoin": v === "miter" ? null : v })}
        />
      </Row>
      {ids.length === 1 && !bool && <PointFields id={ids[0]} />}
      {ids.length === 1 && !bool && (
        <Button variant="secondary" size="sm" className="edit-points w-full" onClick={() => startVectorEdit(ids[0])}>
          <PenTool data-icon="inline-start" />
          Edit points
          <Kbd className="ml-auto">Enter</Kbd>
        </Button>
      )}
    </Section>
  );
}

/** While editing points: the selected point's position in the layer (CSS px from its top left). */
function PointFields({ id }: { id: string }) {
  const ve = useEditor((s) => s.vectorEdit);
  useChanges(layerTopics([id]));
  if (!ve || ve.id !== id || ve.sel.length !== 1) return null;
  const { si, ni } = unkey(ve.sel[0]);
  const f = captureFrame(id);
  const node = pathOf(id)[si]?.nodes[ni];
  if (!f || !node) return null;
  const sx = f.ow / f.vw,
    sy = f.oh / f.vh;
  const set = (axis: "x" | "y", v: string | null, final: boolean) => {
    const n = num(v ?? "");
    if (n === undefined) return;
    const g = captureFrame(id);
    const path = pathOf(id);
    const pt = path[si]?.nodes[ni];
    if (!g || !pt) return;
    const target = axis === "x" ? n / (g.ow / g.vw) : n / (g.oh / g.vh);
    const d = target - pt[axis];
    pt[axis] += d;
    if (pt.in) pt.in = { ...pt.in, [axis]: pt.in[axis] + d };
    if (pt.out) pt.out = { ...pt.out, [axis]: pt.out[axis] + d };
    commit(g, path);
    if (final) undoManager.stopCapturing();
  };
  return (
    <Row>
      <NumberField
        label="X"
        title="Point X (from the layer's left)"
        value={String(round(node.x * sx))}
        onChange={(v, fin) => set("x", v, fin)}
      />
      <NumberField
        label="Y"
        title="Point Y (from the layer's top)"
        value={String(round(node.y * sy))}
        onChange={(v, fin) => set("y", v, fin)}
      />
    </Row>
  );
}
