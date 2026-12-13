import { NumberField, Row, Section, SelectField } from "../controls";
import { apply, MIXED, num, parentLayout, styleVal, stylesOf, type Val } from "../model";

import { cs, same } from "./shared";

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
    const read = (prop: "grid-column" | "grid-row") =>
      same(
        ids.map((id) => {
          const st = stylesOf(id);
          const v =
            st.get(prop) ?? (st.get(`${prop}-start`) ? `${st.get(`${prop}-start`)} / ${st.get(`${prop}-end`) ?? "auto"}` : undefined);
          return JSON.stringify(parsePlacement(v));
        }),
      );
    const col = read("grid-column");
    const row = read("grid-row");
    const c = col === MIXED ? null : (JSON.parse(col) as { start: number; span: number });
    const r = row === MIXED ? null : (JSON.parse(row) as { start: number; span: number });
    const set = (
      prop: "grid-column" | "grid-row",
      cur: { start: number; span: number } | null,
      patch: Partial<{ start: number; span: number }>,
      final: boolean,
    ) =>
      apply(
        ids,
        { [prop]: placementCss({ ...(cur ?? { start: 0, span: 1 }), ...patch }), [`${prop}-start`]: null, [`${prop}-end`]: null },
        final,
      );
    const n = (v: string | null, min: number) => Math.max(min, Math.round(num(v ?? "") ?? min));
    return (
      <Section title="Grid cell">
        <div className="grid grid-cols-[48px_minmax(0,1fr)_minmax(0,1fr)] items-center gap-1.5">
          <span className="text-2xs text-muted-foreground">Column</span>
          <NumberField
            label="At"
            title="Column the layer starts in (empty: next free cell)"
            unit=""
            min={0}
            value={c ? (c.start ? String(c.start) : undefined) : MIXED}
            placeholder="Auto"
            onChange={(v, f) => set("grid-column", c, { start: v === null ? 0 : n(v, 0) }, f)}
          />
          <NumberField
            label="Span"
            title="Columns the layer spans"
            unit=""
            min={1}
            value={c ? String(c.span) : MIXED}
            onChange={(v, f) => set("grid-column", c, { span: n(v, 1) }, f)}
          />
          <span className="text-2xs text-muted-foreground">Row</span>
          <NumberField
            label="At"
            title="Row the layer starts in (empty: next free cell)"
            unit=""
            min={0}
            value={r ? (r.start ? String(r.start) : undefined) : MIXED}
            placeholder="Auto"
            onChange={(v, f) => set("grid-row", r, { start: v === null ? 0 : n(v, 0) }, f)}
          />
          <NumberField
            label="Span"
            title="Rows the layer spans"
            unit=""
            min={1}
            value={r ? String(r.span) : MIXED}
            onChange={(v, f) => set("grid-row", r, { span: n(v, 1) }, f)}
          />
        </div>
        <OrderField ids={ids} />
        <Row>
          <SelectField
            label="X"
            title="Align in its cell horizontally"
            value={styleVal(ids, "justify-self") ?? "auto"}
            options={SELF_ALIGN}
            onChange={(v) => apply(ids, { "justify-self": v === "auto" ? null : v })}
          />
          <SelectField
            label="Y"
            title="Align in its cell vertically"
            value={styleVal(ids, "align-self") ?? "auto"}
            options={SELF_ALIGN}
            onChange={(v) => apply(ids, { "align-self": v === "auto" ? null : v })}
          />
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
const normSelf = (v: Val) => (v === MIXED ? MIXED : v === "flex-start" ? "start" : v === "flex-end" ? "end" : (v ?? "auto"));
