import { Eye, EyeOff } from "@/ui/icons";
import { isRelative, resolveRelative } from "../../../lib/math";
import { GUIDE_COLORS, guidesOf, newGuide, setGuides, toggleGuides, type LayoutGuide } from "../../../canvas/guides";
import { useEditor } from "../../../state/store";
import { Columns2, Rows2 } from "@/ui/icons";
import { attrsOf, frameInfo, getNode, parseTokenModes, setAttributes, tokensCss, updateFrame } from "@design/core";
import { doc, LOCAL, undoManager } from "../../../state/doc";
import { elementFor } from "../../../canvas/renderer";
import { AddMenu, Checkbox, ColorField, IconButton, NumberField, RemoveButton, Row, Section, SelectField } from "../controls";
import { apply, MIXED, num, stylesOf } from "../model";

import { same, str } from "./shared";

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
  const x = st.get("overflow-x") ?? ox,
    y = st.get("overflow-y") ?? oy;
  const scrolls = (v: string) => v === "auto" || v === "scroll";
  if (scrolls(x) && scrolls(y)) return "both";
  if (scrolls(y)) return "y";
  if (scrolls(x)) return "x";
  return x === "hidden" || x === "clip" ? "hidden" : "visible";
}

export function OverflowField({ ids, frame }: { ids: string[]; frame?: boolean }) {
  const v = same(ids.map(overflowOf));
  const css: Record<string, string | null> = {
    visible: frame ? "visible" : null,
    hidden: "hidden",
    y: "hidden auto",
    x: "auto hidden",
    both: "auto",
  };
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
    doc.transact(
      () =>
        ids.forEach((id) => {
          updateFrame(doc, id, u, LOCAL);
        }),
      LOCAL,
    );
    if (final) undoManager.stopCapturing();
  };
  /** A field's value for each frame ("+16" on frames that differ: each from its own). */
  const each = (key: "x" | "y" | "width" | "height", v: string | null, final: boolean) => {
    if (!isRelative(v)) return update({ [key]: toNum(v) }, final);
    doc.transact(() => {
      ids.forEach((id, i) => {
        const f = infos[i];
        const base = key === "height" ? (f.height ?? sizes[i]?.offsetHeight ?? 0) : key === "width" ? (f.width ?? 0) : f[key];
        updateFrame(doc, id, { [key]: Math.max(key === "x" || key === "y" ? -Infinity : 1, resolveRelative(v, base)!) }, LOCAL);
      });
    }, LOCAL);
    if (final) undoManager.stopCapturing();
  };
  const hug = same(infos.map((f) => f.height === undefined));
  const toNum = (v: string | null) => (v === null ? null : (num(v) ?? null));
  const modes = parseTokenModes(tokensCss(doc)).modes;
  const theme = same(ids.map((id) => attrsOf(getNode(doc, id)!)?.get("data-theme")));

  return (
    <Section title="Frame">
      <Row>
        <NumberField
          label="X"
          value={str(same(infos.map((f) => f.x)))}
          onChange={(v, f) => (isRelative(v) || toNum(v) !== null) && each("x", v, f)}
          unit=""
        />
        <NumberField
          label="Y"
          value={str(same(infos.map((f) => f.y)))}
          onChange={(v, f) => (isRelative(v) || toNum(v) !== null) && each("y", v, f)}
          unit=""
        />
      </Row>
      <Row>
        <NumberField label="W" value={str(same(infos.map((f) => f.width)))} min={1} onChange={(v, f) => each("width", v, f)} unit="" />
        <NumberField
          label="H"
          value={str(same(infos.map((f) => f.height)))}
          placeholder={hug === true ? String(same(sizes.map((el) => el?.offsetHeight ?? 0))) : undefined}
          min={1}
          onChange={(v, f) => each("height", v, f)}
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
            value={theme === MIXED ? "" : (theme ?? "default")}
            options={[{ value: "default", label: "Default" }, ...modes.map((m) => ({ value: m, label: m }))]}
            onChange={(v) => {
              doc.transact(
                () =>
                  ids.forEach((id) => {
                    setAttributes(doc, id, { "data-theme": v === "default" ? null : v }, LOCAL);
                  }),
                LOCAL,
              );
              undoManager.stopCapturing();
            }}
          />
        </Row>
      )}
    </Section>
  );
}

// ---------- free layers ----------

/** Where free layers (on the canvas itself, outside frames) are: canvas X and Y. Their size is the Size section's. */
export function CanvasPositionSection({ ids }: { ids: string[] }) {
  const infos = ids.map((id) => frameInfo(doc, id));
  const toNum = (v: string | null) => (v === null ? null : (num(v) ?? null));
  const each = (key: "x" | "y", v: string | null, final: boolean) => {
    if (!isRelative(v) && toNum(v) === null) return;
    doc.transact(() => {
      ids.forEach((id, i) => {
        const value = isRelative(v) ? resolveRelative(v, infos[i][key])! : toNum(v)!;
        updateFrame(doc, id, { [key]: value }, LOCAL);
      });
    }, LOCAL);
    if (final) undoManager.stopCapturing();
  };
  return (
    <Section title="Position">
      <Row>
        <NumberField label="X" value={str(same(infos.map((f) => f.x)))} onChange={(v, f) => each("x", v, f)} unit="" />
        <NumberField label="Y" value={str(same(infos.map((f) => f.y)))} onChange={(v, f) => each("y", v, f)} unit="" />
      </Row>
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
    setGuides(
      id,
      guides.map((g, j) => (j === i ? ({ ...g, ...patch } as LayoutGuide) : g)),
      final,
    );
  const n = (v: string | null, min: number) => Math.max(min, num(v ?? "") ?? min);
  return (
    <Section
      title="Layout guides"
      actions={
        <>
          {guides.length > 0 && (
            <IconButton
              label={visible ? "Hide layout guides (Shift+G)" : "Show layout guides (Shift+G)"}
              active={!visible}
              onClick={toggleGuides}
            >
              {visible ? <Eye /> : <EyeOff />}
            </IconButton>
          )}
          <AddMenu
            label="Add layout guide"
            options={GUIDE_KINDS}
            onPick={(t) => setGuides(id, [...guides, newGuide(t as LayoutGuide["type"])])}
          />
        </>
      }
    >
      {guides.map((g, i) => (
        <div key={i} className="layout-guide flex flex-col gap-1.5">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1">
            <ColorField
              label={`${GUIDE_KINDS.find((k) => k.value === g.type)!.label} color`}
              value={g.color}
              onChange={(v, f) => update(i, { color: v ?? GUIDE_COLORS[g.type] }, f)}
            />
            <RemoveButton
              label={`Remove ${g.type} guide`}
              onClick={() =>
                setGuides(
                  id,
                  guides.filter((_, j) => j !== i),
                )
              }
            />
          </div>
          {g.type === "grid" ? (
            <Row>
              <NumberField
                label="Size"
                title="Grid size"
                value={String(g.size)}
                min={1}
                unit=""
                onChange={(v, f) => update(i, { size: n(v, 1) }, f)}
              />
            </Row>
          ) : (
            <Row cols={3}>
              <NumberField
                label={g.type === "columns" ? <Columns2 /> : <Rows2 />}
                title={g.type === "columns" ? "Columns" : "Rows"}
                value={String(g.count)}
                min={1}
                unit=""
                onChange={(v, f) => update(i, { count: Math.round(n(v, 1)) }, f)}
              />
              <NumberField
                label="G"
                title="Gutter: space between them"
                value={String(g.gutter)}
                min={0}
                unit=""
                onChange={(v, f) => update(i, { gutter: n(v, 0) }, f)}
              />
              <NumberField
                label="M"
                title="Margin: space at the edges"
                value={String(g.margin)}
                min={0}
                unit=""
                onChange={(v, f) => update(i, { margin: n(v, 0) }, f)}
              />
            </Row>
          )}
        </div>
      ))}
    </Section>
  );
}
