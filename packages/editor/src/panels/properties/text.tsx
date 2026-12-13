/** Typography section of the properties panel (font, size, spacing, color, alignment, decoration, case). */
import { Pilcrow, WrapText } from "lucide-react";
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, Italic, Strikethrough, Underline } from "lucide-react";
import { addFrameCss, frameOf } from "@design/core";
import { doc, LOCAL } from "../../state/doc";
import { ColorField, IconButton, NumberField, Row, Section, Segmented, SelectField, TextField } from "./controls";
import { apply, computedVal, MIXED, round, splitTop, styleVal } from "./model";

/** Google Fonts that cover weights 400–700, offered as quick picks. Picking one adds its @import. */
const FONTS: Record<string, "sans-serif" | "serif" | "monospace"> = {
  "DM Sans": "sans-serif",
  Manrope: "sans-serif",
  "IBM Plex Sans": "sans-serif",
  "Work Sans": "sans-serif",
  Outfit: "sans-serif",
  Sora: "sans-serif",
  "Bricolage Grotesque": "sans-serif",
  Syne: "sans-serif",
  Archivo: "sans-serif",
  Figtree: "sans-serif",
  Rubik: "sans-serif",
  Nunito: "sans-serif",
  Poppins: "sans-serif",
  Montserrat: "sans-serif",
  "Space Grotesk": "sans-serif",
  "Libre Franklin": "sans-serif",
  "Instrument Sans": "sans-serif",
  Fraunces: "serif",
  "Playfair Display": "serif",
  Lora: "serif",
  "Source Serif 4": "serif",
  "Crimson Pro": "serif",
  "JetBrains Mono": "monospace",
};

const WEIGHTS = [
  ["100", "Thin"],
  ["200", "Extra light"],
  ["300", "Light"],
  ["400", "Regular"],
  ["500", "Medium"],
  ["600", "Semibold"],
  ["700", "Bold"],
  ["800", "Extra bold"],
  ["900", "Black"],
].map(([value, label]) => ({ value, label: `${label} ${value}` }));

const firstFamily = (v: string) => (splitTop(v, ",")[0] ?? "").replace(/^["']|["']$/g, "").trim();

function setFamily(ids: string[], name: string | null) {
  if (!name) return apply(ids, { "font-family": null });
  const known = Object.keys(FONTS).find((f) => f.toLowerCase() === name.toLowerCase());
  doc.transact(() => {
    if (known) {
      const url = `https://fonts.googleapis.com/css2?family=${known.replace(/ /g, "+")}:wght@400;500;600;700&display=swap`;
      const frames = new Set(ids.map((id) => frameOf(doc, id)).filter((f): f is string => !!f));
      for (const f of frames) addFrameCss(doc, f, `@import url("${url}");`, LOCAL);
    }
    const family = known ?? name;
    const generic = known ? FONTS[known] : "sans-serif";
    apply(ids, { "font-family": /[\s\d]/.test(family) ? `"${family}", ${generic}` : `${family}, ${generic}` });
  }, LOCAL);
}

export function TypographySection({ ids }: { ids: string[] }) {
  const family = styleVal(ids, "font-family");
  const computedFamily = computedVal(ids, "font-family");
  const weight = styleVal(ids, "font-weight");
  const align = styleVal(ids, "text-align") ?? computedVal(ids, "text-align");
  const decoration = styleVal(ids, "text-decoration") ?? styleVal(ids, "text-decoration-line");
  const italic = (styleVal(ids, "font-style") ?? computedVal(ids, "font-style")) === "italic";
  const lineHeight = styleVal(ids, "line-height");
  const unitless = !!lineHeight && lineHeight !== MIXED && /^\d*\.?\d+$/.test(lineHeight);
  const toggleDecoration = (d: "underline" | "line-through") =>
    apply(ids, { "text-decoration": decoration === d ? null : d, "text-decoration-line": null });

  return (
    <Section title="Typography">
      <Row cols={1}>
        <TextField
          value={family === undefined || family === MIXED ? family : firstFamily(family)}
          placeholder={computedFamily === MIXED ? "Mixed" : firstFamily(computedFamily)}
          list="design-font-list"
          title="Font family"
          onCommit={(v) => setFamily(ids, v)}
        />
        <datalist id="design-font-list">
          {Object.keys(FONTS).map((f) => (
            <option key={f} value={f} />
          ))}
        </datalist>
      </Row>
      <Row>
        <SelectField
          title="Font weight"
          value={weight ?? computedVal(ids, "font-weight")}
          options={WEIGHTS}
          onChange={(v) => apply(ids, { "font-weight": v })}
        />
        <NumberField
          label="Aa"
          title="Font size"
          value={styleVal(ids, "font-size")}
          placeholder={computedVal(ids, "font-size").replace(/px$/, "")}
          min={1}
          onChange={(v, f) => apply(ids, { "font-size": v }, f)}
        />
      </Row>
      <Row>
        <NumberField
          label="LH"
          title="Line height (a number ≤ 4 is a multiple of the font size)"
          value={lineHeight}
          placeholder={computedVal(ids, "line-height").replace(/px$/, "")}
          unit=""
          step={unitless ? 0.05 : 1}
          min={0}
          toDisplay={(v) => v.replace(/px$/, "")}
          fromNumber={(n) => (n <= 4 ? String(round(n)) : `${round(n)}px`)}
          onChange={(v, f) => apply(ids, { "line-height": v }, f)}
        />
        <NumberField
          label="LS"
          title="Letter spacing"
          value={styleVal(ids, "letter-spacing")}
          placeholder={computedVal(ids, "letter-spacing").replace(/px$/, "").replace("normal", "0")}
          step={0.1}
          onChange={(v, f) => apply(ids, { "letter-spacing": v }, f)}
        />
      </Row>
      <Row cols={1}>
        <ColorField
          label="Text color"
          value={styleVal(ids, "color")}
          computed={computedVal(ids, "color")}
          onChange={(v, f) => apply(ids, { color: v }, f)}
        />
      </Row>
      <Row>
        <Segmented
          label="Text align"
          value={align === "start" ? "left" : align === "end" ? "right" : align}
          options={[
            { value: "left", label: "Align left", icon: <AlignLeft size={14} /> },
            { value: "center", label: "Align center", icon: <AlignCenter size={14} /> },
            { value: "right", label: "Align right", icon: <AlignRight size={14} /> },
            { value: "justify", label: "Justify", icon: <AlignJustify size={14} /> },
          ]}
          onChange={(v) => apply(ids, { "text-align": v === "left" ? null : v })}
        />
        <div className="flex justify-end gap-0.5">
          <IconButton label="Italic" active={italic} onClick={() => apply(ids, { "font-style": italic ? null : "italic" })}>
            <Italic />
          </IconButton>
          <IconButton label="Underline" active={decoration === "underline"} onClick={() => toggleDecoration("underline")}>
            <Underline />
          </IconButton>
          <IconButton label="Strikethrough" active={decoration === "line-through"} onClick={() => toggleDecoration("line-through")}>
            <Strikethrough />
          </IconButton>
        </div>
      </Row>
      <Row cols={1}>
        <SelectField
          label="Case"
          value={styleVal(ids, "text-transform") ?? "none"}
          options={[
            { value: "none", label: "As typed" },
            { value: "uppercase", label: "UPPERCASE" },
            { value: "lowercase", label: "lowercase" },
            { value: "capitalize", label: "Title Case" },
          ]}
          onChange={(v) => apply(ids, { "text-transform": v === "none" ? null : v })}
        />
      </Row>
      <Row>
        <NumberField
          label={<Pilcrow />}
          title="Paragraph spacing: space between paragraphs (Shift+Enter starts a new one while editing)"
          value={styleVal(ids, "--paragraph-spacing")}
          placeholder="0"
          min={0}
          onChange={(v, f) => apply(ids, { "--paragraph-spacing": v === "0px" ? null : v }, f)}
        />
        <NumberField
          label={<WrapText />}
          title="Max lines: longer text ends with … (empty: no limit)"
          unit=""
          min={1}
          value={styleVal(ids, "-webkit-line-clamp")}
          placeholder="No limit"
          onChange={(v, f) => {
            const n = Math.round(Number(v));
            apply(
              ids,
              v === null || !n
                ? { display: null, "-webkit-box-orient": null, "-webkit-line-clamp": null, "line-clamp": null, overflow: null }
                : {
                    display: "-webkit-box",
                    "-webkit-box-orient": "vertical",
                    "-webkit-line-clamp": String(Math.max(1, n)),
                    "line-clamp": String(Math.max(1, n)),
                    overflow: "hidden",
                  },
              f,
            );
          }}
        />
      </Row>
    </Section>
  );
}
