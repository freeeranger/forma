/**
 * Fills: a list of CSS background layers, top one first (as in CSS and Figma), each a solid
 * color, a linear / radial / conic gradient or an image. Written back as one `background`
 * shorthand (a solid color that isn't the bottom layer is a one-color gradient, since CSS only
 * takes a plain color at the bottom). Gradients get a stop bar: drag stops, click the bar to add
 * one, pick a stop to change its color, Delete to remove it. Anything that doesn't parse is
 * edited as text.
 */
import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { HexAlphaColorPicker } from "react-colorful";
import { Image as ImageIcon, Upload } from "@/ui/icons";
import { leadingUrl, parseFunction, tokensCss } from "@forma/core";
import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { doc, undoManager } from "../../state/doc";
import { useEditor } from "../../state/store";
import { uploadImage } from "../../commands/editing";
import { remember } from "../../commands/eyedropper";
import {
  AddButton,
  ColorTools,
  IconButton,
  Note,
  NumberField,
  RemoveButton,
  Row,
  Section,
  Segmented,
  SelectField,
  TextField,
} from "./controls";
import { apply, colorTokens, computedVal, isColorToken, MIXED, round, splitTop, styleVal, toHex } from "./model";
import { useChanges, layerTopics } from "../../state/changes";

// ---------- the model ----------

export type Stop = { color: string; at: number };
export type Fill =
  | { kind: "solid"; color: string }
  | { kind: "linear"; angle: number; stops: Stop[] }
  | { kind: "radial"; shape: "circle" | "ellipse"; stops: Stop[] }
  | { kind: "conic"; angle: number; stops: Stop[] }
  | { kind: "image"; src: string; fit: "cover" | "contain" | "tile" | "fill" }
  | { kind: "raw"; css: string };

const DIRECTIONS: Record<string, number> = {
  "to top": 0,
  "to top right": 45,
  "to right top": 45,
  "to right": 90,
  "to bottom right": 135,
  "to right bottom": 135,
  "to bottom": 180,
  "to bottom left": 225,
  "to left bottom": 225,
  "to left": 270,
  "to top left": 315,
  "to left top": 315,
};

function parseStops(args: string[]): Stop[] | null {
  const raw = args.map((a) => {
    const parts = splitTop(a, " ");
    const last = parts.at(-1) ?? "";
    const pos = /^-?\d*\.?\d+%$/.test(last) ? parseFloat(last) : undefined;
    const color = (pos === undefined ? parts : parts.slice(0, -1)).join(" ");
    return { color, at: pos };
  });
  if (raw.length < 2 || raw.some((s) => !isColorToken(s.color.split(" ")[0]) && !/^[a-z]+$/i.test(s.color))) return null;
  // Stops without a position spread evenly between their neighbors, as in CSS.
  const out = raw.map((s) => ({ ...s }));
  out[0].at ??= 0;
  out[out.length - 1].at ??= 100;
  for (let i = 1; i < out.length - 1; i++) {
    if (out[i].at !== undefined) continue;
    let j = i;
    while (out[j].at === undefined) j++;
    const from = out[i - 1].at!;
    const to = out[j].at!;
    for (let k = i; k < j; k++) out[k].at = round(from + ((to - from) * (k - i + 1)) / (j - i + 1));
  }
  return out as Stop[];
}

/** The angle a linear gradient's first argument gives (a direction keyword or degrees), if it's one. */
function linearAngle(first: string): number | undefined {
  if (/^-?\d*\.?\d+deg$/.test(first)) return parseFloat(first);
  return first in DIRECTIONS ? DIRECTIONS[first] : undefined;
}

/** One background layer → a fill (parsed with css-tree: functions, arguments and url() as written). */
export function parseLayer(layer: string): Fill {
  const t = layer.trim();
  const fn = parseFunction(t);
  const kind = fn && /^(linear|radial|conic)-gradient$/.test(fn.name) ? (fn.name.split("-")[0] as "linear" | "radial" | "conic") : null;
  if (fn && kind) {
    const args = [...fn.args];
    const first = args[0]?.trim() ?? "";
    const startsWithColor = isColorToken(splitTop(first, " ")[0] ?? "");
    if (kind === "linear") {
      const angle = linearAngle(first);
      if (angle !== undefined) args.shift();
      const stops = parseStops(args);
      if (!stops) return { kind: "raw", css: t };
      // linear-gradient(c, c): a solid color in a layer that isn't the bottom one.
      if (stops.length === 2 && stops[0].color === stops[1].color && stops[0].at === 0 && stops[1].at === 100) {
        return { kind: "solid", color: stops[0].color };
      }
      return { kind: "linear", angle: angle ?? 180, stops };
    }
    if (kind === "radial") {
      let shape: "circle" | "ellipse" = "ellipse";
      if (/^(circle|ellipse)(\s+at\s+center)?$/.test(first)) {
        shape = first.startsWith("circle") ? "circle" : "ellipse";
        args.shift();
      } else if (/^at\s+center$/.test(first)) args.shift();
      else if (!startsWithColor) return { kind: "raw", css: t };
      const stops = parseStops(args);
      return stops ? { kind: "radial", shape, stops } : { kind: "raw", css: t };
    }
    let angle = 0;
    const from = /^from\s+(-?\d*\.?\d+)deg(\s+at\s+center)?$/.exec(first);
    if (from) {
      angle = parseFloat(from[1]);
      args.shift();
    } else if (/^at\s+center$/.test(first)) args.shift();
    else if (!startsWithColor) return { kind: "raw", css: t };
    const stops = parseStops(args);
    return stops ? { kind: "conic", angle, stops } : { kind: "raw", css: t };
  }
  const url = leadingUrl(t);
  if (url) {
    const words = splitTop(url.rest, " ");
    const has = (w: string) => words.includes(w);
    const fit = has("contain")
      ? "contain"
      : has("cover")
        ? "cover"
        : /100%\s+100%/.test(url.rest)
          ? "fill"
          : has("no-repeat")
            ? "cover"
            : "tile";
    return { kind: "image", src: url.url, fit };
  }
  if (splitTop(t, " ").length === 1 && isColorToken(t)) return { kind: "solid", color: t };
  return { kind: "raw", css: t };
}

const stopsCss = (stops: Stop[]) =>
  [...stops]
    .sort((a, b) => a.at - b.at)
    .map((s) => `${s.color} ${round(s.at)}%`)
    .join(", ");

export function layerCss(f: Fill, bottom: boolean): string {
  switch (f.kind) {
    case "solid":
      return bottom ? f.color : `linear-gradient(${f.color}, ${f.color})`;
    case "linear":
      return `linear-gradient(${round(f.angle)}deg, ${stopsCss(f.stops)})`;
    case "radial":
      return `radial-gradient(${f.shape === "circle" ? "circle, " : ""}${stopsCss(f.stops)})`;
    case "conic":
      return `conic-gradient(${f.angle ? `from ${round(f.angle)}deg, ` : ""}${stopsCss(f.stops)})`;
    case "image": {
      const src = `url("${f.src.replace(/"/g, "%22")}")`;
      return f.fit === "tile"
        ? `${src} repeat`
        : f.fit === "fill"
          ? `${src} center / 100% 100% no-repeat`
          : `${src} center / ${f.fit} no-repeat`;
    }
    case "raw":
      return f.css;
  }
}

/** The fills a layer's styles describe (background, or background-image over background-color). */
export function fillsOf(get: (p: string) => string | undefined): Fill[] {
  const bg = get("background");
  if (bg) {
    const layers = splitTop(bg, ",");
    // The bottom layer may be "image color" or just extra keywords; keep it simple: a trailing color is its own fill.
    const out: Fill[] = [];
    layers.forEach((l, i) => {
      if (i === layers.length - 1) {
        const parts = splitTop(l, " ");
        const color = parts.at(-1)!;
        if (parts.length > 1 && isColorToken(color) && /^(url|linear|radial|conic)/.test(parts[0])) {
          out.push(parseLayer(parts.slice(0, -1).join(" ")), { kind: "solid", color });
          return;
        }
      }
      out.push(parseLayer(l));
    });
    return out;
  }
  const out: Fill[] = [];
  const image = get("background-image");
  if (image && image !== "none") for (const l of splitTop(image, ",")) out.push(parseLayer(l));
  const color = get("background-color");
  if (color) out.push({ kind: "solid", color });
  return out;
}

export function fillsCss(fills: Fill[]): string | null {
  if (!fills.length) return null;
  return fills.map((f, i) => layerCss(f, i === fills.length - 1)).join(", ");
}

// ---------- the section ----------

const KINDS = [
  { value: "solid", label: "Solid" },
  { value: "linear", label: "Linear" },
  { value: "radial", label: "Radial" },
  { value: "conic", label: "Conic" },
  { value: "image", label: "Image" },
];

/** A fill as a CSS background for a preview chip (images shown as a picture icon instead). */
// Not the bottom layer: a bare color must come last in a background list, and the checker goes under it.
const previewCss = (f: Fill) => (f.kind === "image" ? undefined : f.kind === "raw" ? f.css : layerCss(f, false));
const CHECKER = "repeating-conic-gradient(#d8d8d8 0 25%, #fff 0 50%) 0 0 / 8px 8px";

function describe(f: Fill): string {
  switch (f.kind) {
    case "solid":
      return f.color;
    case "linear":
      return `Linear ${round(f.angle)}°`;
    case "radial":
      return "Radial";
    case "conic":
      return "Conic";
    case "image":
      return f.src.split("/").pop()?.slice(0, 40) || "Image";
    case "raw":
      return f.css;
  }
}

/** Turn a fill into another kind, keeping its colors where it can. */
function convert(f: Fill, kind: string): Fill {
  const colors =
    f.kind === "solid"
      ? [f.color, f.color.startsWith("#") ? `${toHex(f.color)?.slice(0, 7) ?? f.color}00` : "transparent"]
      : "stops" in f
        ? f.stops.map((s) => s.color)
        : ["#000000", "#ffffff"];
  const stops =
    f.kind !== "solid" && "stops" in f
      ? f.stops
      : [
          { color: colors[0], at: 0 },
          { color: colors[1] ?? colors[0], at: 100 },
        ];
  switch (kind) {
    case "solid":
      return { kind: "solid", color: colors[0] };
    case "linear":
      return { kind: "linear", angle: 180, stops };
    case "radial":
      return { kind: "radial", shape: "ellipse", stops };
    case "conic":
      return { kind: "conic", angle: 0, stops };
    default:
      return { kind: "image", src: f.kind === "image" ? f.src : "", fit: "cover" };
  }
}

export function FillSection({ ids }: { ids: string[] }) {
  useChanges([...layerTopics(ids), "tokens"]);
  const bg = styleVal(ids, "background");
  const img = styleVal(ids, "background-image");
  const bgc = styleVal(ids, "background-color");
  const computed = computedVal(ids, "background-color");

  if (bg === MIXED || img === MIXED || bgc === MIXED) {
    return (
      <Section
        title="Fill"
        actions={
          <RemoveButton
            label="Remove fill"
            onClick={() => apply(ids, { background: null, "background-color": null, "background-image": null })}
          />
        }
      >
        <Note>Mixed fills: changing them sets every selected layer.</Note>
        <Row cols={1}>
          <TextField
            value={MIXED}
            mono
            title="background"
            lang="css-value"
            onCommit={(v) => apply(ids, { background: v, "background-color": null, "background-image": null })}
          />
        </Row>
      </Section>
    );
  }

  const fills = fillsOf((p) => styleVal(ids, p) as string | undefined);
  const write = (next: Fill[], final = true) =>
    apply(ids, { background: fillsCss(next), "background-color": null, "background-image": null }, final);
  const add = () => write([fills.length ? { kind: "solid", color: "#00000033" } : { kind: "solid", color: "#d9d9d9" }, ...fills]);

  if (!fills.length) {
    return (
      <Section title="Fill" actions={<AddButton label="Add fill" onClick={add} />}>
        {computed !== MIXED && computed !== "rgba(0, 0, 0, 0)" && <Note>Inherited or from CSS: {computed}</Note>}
      </Section>
    );
  }

  return (
    <Section title="Fill" actions={<AddButton label="Add fill" onClick={add} />}>
      {fills.map((f, i) => (
        <FillRow
          key={i}
          fill={f}
          index={i}
          count={fills.length}
          computed={i === fills.length - 1 ? computed : undefined}
          onChange={(nf, final) =>
            write(
              fills.map((x, j) => (j === i ? nf : x)),
              final,
            )
          }
          onRemove={() => write(fills.filter((_, j) => j !== i))}
        />
      ))}
    </Section>
  );
}

function FillRow({
  fill,
  index,
  count,
  computed,
  onChange,
  onRemove,
}: {
  fill: Fill;
  index: number;
  count: number;
  computed?: string;
  onChange: (f: Fill, final: boolean) => void;
  onRemove: () => void;
}) {
  const editable = useEditor((s) => s.me?.role !== "view");
  const label = count > 1 ? `Fill ${index + 1}` : "Fill";
  const chip = previewCss(fill) ?? computed;
  return (
    <div className="fill-row flex min-w-0 items-center gap-1">
      <div
        className={cn(
          "field relative flex h-7 min-w-0 flex-1 items-center rounded-md border border-transparent bg-muted text-xs hover:border-border focus-within:border-ring focus-within:bg-background group-disabled/props:opacity-60",
          fill.kind === "solid" && "color-field",
        )}
      >
        <Popover
          onOpenChange={(open) => {
            if (open) return;
            undoManager.stopCapturing();
            // What the picker ended on goes in the recent colors.
            const hex = fill.kind === "solid" ? toHex(fill.color) : null;
            if (hex) remember(hex);
          }}
        >
          <PopoverTrigger
            className="ml-1.5 grid size-4 flex-none place-items-center rounded-xs shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)] outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring disabled:cursor-default dark:shadow-[inset_0_0_0_1px_rgb(255_255_255/0.16)]"
            aria-label={`${label}: edit`}
            disabled={!editable}
            style={chip ? { background: `${chip}, ${CHECKER}` } : { background: CHECKER }}
          >
            {fill.kind === "image" && <ImageIcon className="size-3 text-muted-foreground" />}
          </PopoverTrigger>
          <PopoverContent align="end" sideOffset={6} className="fill-popover w-64 gap-3">
            <FillEditor fill={fill} label={label} onChange={onChange} />
          </PopoverContent>
        </Popover>
        {fill.kind === "solid" ? (
          <TextField
            bare
            className="flex-1"
            value={fill.color}
            mono
            ariaLabel={label}
            placeholder={computed && toHex(computed) ? toHex(computed)! : ""}
            onCommit={(v) => (v ? onChange({ kind: "solid", color: v }, true) : onRemove())}
          />
        ) : fill.kind === "raw" ? (
          <TextField
            bare
            className="flex-1"
            value={fill.css}
            mono
            lang="css-value"
            ariaLabel={label}
            onCommit={(v) => (v ? onChange(parseLayer(v), true) : onRemove())}
          />
        ) : (
          <span className="min-w-0 flex-1 truncate px-2 text-xs">{describe(fill)}</span>
        )}
      </div>
      <RemoveButton label={`Remove ${label.toLowerCase()}`} onClick={onRemove} />
    </div>
  );
}

/** The popover: the fill's kind, then a color picker, a gradient editor or the image's source and fit. */
function FillEditor({ fill, label, onChange }: { fill: Fill; label: string; onChange: (f: Fill, final: boolean) => void }) {
  return (
    <div className="flex flex-col gap-3">
      <SelectField
        title={`${label} type`}
        value={fill.kind === "raw" ? "raw" : fill.kind}
        options={fill.kind === "raw" ? [...KINDS, { value: "raw", label: "CSS" }] : KINDS}
        onChange={(k) => k !== "raw" && onChange(convert(fill, k), true)}
      />
      {fill.kind === "solid" && <ColorPicker color={fill.color} onChange={(c, f) => onChange({ kind: "solid", color: c }, f)} />}
      {(fill.kind === "linear" || fill.kind === "radial" || fill.kind === "conic") && <GradientEditor fill={fill} onChange={onChange} />}
      {fill.kind === "image" && <ImageEditor fill={fill} onChange={onChange} />}
      {fill.kind === "raw" && <Note>This background isn't one the editor can take apart; edit it as CSS in the field.</Note>}
    </div>
  );
}

/** The color picker with the design's color tokens under it. */
function ColorPicker({ color, onChange }: { color: string; onChange: (c: string, final: boolean) => void }) {
  const tokens = colorTokens(tokensCss(doc));
  const token = /^var\((--[\w-]+)\)$/.exec(color.trim())?.[1];
  const hex = toHex(token ? (tokens.find((t) => t.name === token)?.value ?? "#000000") : color) ?? "#000000";
  return (
    <div className="flex flex-col gap-2 [&_.react-colorful]:h-40! [&_.react-colorful]:w-full!">
      <HexAlphaColorPicker color={hex} onChange={(c) => onChange(c, false)} />
      <ColorTools
        hex={hex}
        current={color}
        onPick={(c, viaSwatch) => {
          if (viaSwatch) remember(c);
          onChange(c, true);
        }}
      />
      {tokens.length > 0 && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Color tokens">
          {tokens.map((t) => (
            <button
              type="button"
              key={t.name}
              className="size-5 rounded-sm shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)] outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring aria-pressed:ring-2 aria-pressed:ring-primary aria-pressed:ring-offset-2 aria-pressed:ring-offset-popover"
              title={t.name}
              aria-label={t.name}
              aria-pressed={color === `var(${t.name})`}
              style={{ background: `linear-gradient(${t.value}, ${t.value}), ${CHECKER}` }}
              onClick={() => onChange(`var(${t.name})`, true)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

type GradientFill = Extract<Fill, { stops: Stop[] }>;

function GradientEditor({ fill, onChange }: { fill: GradientFill; onChange: (f: Fill, final: boolean) => void }) {
  const [sel, setSel] = useState(0);
  const bar = useRef<HTMLDivElement>(null);
  const stops = fill.stops;
  const current = Math.min(sel, stops.length - 1);
  const setStops = (next: Stop[], final: boolean) => onChange({ ...fill, stops: next }, final);
  const atOf = (clientX: number) => {
    const r = bar.current!.getBoundingClientRect();
    return Math.max(0, Math.min(100, round(((clientX - r.left) / r.width) * 100, 1)));
  };
  // Color at a point between stops, for a new stop added there.
  const colorAt = (at: number) => {
    const sorted = [...stops].sort((a, b) => a.at - b.at);
    return (sorted.find((s) => s.at >= at) ?? sorted.at(-1)!).color;
  };
  const drag = (e: ReactPointerEvent, i: number) => {
    e.preventDefault();
    e.stopPropagation();
    setSel(i);
    (e.currentTarget as HTMLElement).focus();
    const move = (ev: PointerEvent) =>
      setStops(
        stops.map((s, j) => (j === i ? { ...s, at: atOf(ev.clientX) } : s)),
        false,
      );
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      undoManager.stopCapturing();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const flat = `linear-gradient(90deg, ${stopsCss(stops)})`;
  return (
    <div className="flex flex-col gap-2.5">
      <div
        ref={bar}
        className="gradient-bar relative h-6 cursor-copy rounded-md shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)]"
        style={{ background: `${flat}, ${CHECKER}` }}
        title="Click to add a stop"
        onPointerDown={(e) => {
          const at = atOf(e.clientX);
          const next = [...stops, { color: colorAt(at), at }];
          setSel(next.length - 1);
          setStops(next, true);
        }}
      >
        {stops.map((s, i) => (
          <button
            type="button"
            key={i}
            className={cn(
              "gradient-stop absolute top-1/2 size-4 -translate-1/2 cursor-ew-resize rounded-full border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.35)] outline-none",
              i === current && "ring-2 ring-primary ring-offset-1 ring-offset-popover",
              "focus-visible:ring-2 focus-visible:ring-ring",
            )}
            style={{ left: `${s.at}%`, background: s.color }}
            aria-label={`Stop ${i + 1}: ${s.color} at ${round(s.at)}%`}
            aria-pressed={i === current}
            onPointerDown={(e) => drag(e, i)}
            onKeyDown={(e) => {
              if ((e.key === "Delete" || e.key === "Backspace") && stops.length > 2) {
                e.preventDefault();
                e.stopPropagation();
                setStops(
                  stops.filter((_, j) => j !== i),
                  true,
                );
                setSel(0);
              }
              if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                e.preventDefault();
                const d = (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 10 : 1);
                setStops(
                  stops.map((x, j) => (j === i ? { ...x, at: Math.max(0, Math.min(100, x.at + d)) } : x)),
                  true,
                );
              }
            }}
          />
        ))}
      </div>
      <Row className="grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
        {fill.kind === "radial" ? (
          <Segmented
            label="Shape"
            size="sm"
            value={fill.shape}
            options={[
              { value: "ellipse", label: "Ellipse" },
              { value: "circle", label: "Circle" },
            ]}
            onChange={(shape) => onChange({ ...fill, shape }, true)}
          />
        ) : (
          <NumberField
            label="∠"
            title={fill.kind === "conic" ? "Start angle" : "Angle"}
            unit="deg"
            value={`${fill.angle}deg`}
            toDisplay={(v) => String(round(parseFloat(v) || 0))}
            fromNumber={(n) => `${((n % 360) + 360) % 360}deg`}
            onChange={(v, f) => onChange({ ...fill, angle: parseFloat(v ?? "0") || 0 }, f)}
          />
        )}
        <NumberField
          label="%"
          title="Stop position"
          unit="%"
          min={0}
          max={100}
          value={`${round(stops[current].at)}%`}
          onChange={(v, f) =>
            setStops(
              stops.map((s, j) => (j === current ? { ...s, at: Math.max(0, Math.min(100, parseFloat(v ?? "0") || 0)) } : s)),
              f,
            )
          }
        />
        <RemoveButton
          label="Remove stop"
          onClick={() => {
            if (stops.length <= 2) return;
            setStops(
              stops.filter((_, j) => j !== current),
              true,
            );
            setSel(0);
          }}
        />
      </Row>
      <ColorPicker
        color={stops[current].color}
        onChange={(c, f) =>
          setStops(
            stops.map((s, j) => (j === current ? { ...s, color: c } : s)),
            f,
          )
        }
      />
      <TextField
        value={stops[current].color}
        mono
        ariaLabel="Stop color"
        onCommit={(v) =>
          v &&
          setStops(
            stops.map((s, j) => (j === current ? { ...s, color: v } : s)),
            true,
          )
        }
      />
    </div>
  );
}

function ImageEditor({ fill, onChange }: { fill: Extract<Fill, { kind: "image" }>; onChange: (f: Fill, final: boolean) => void }) {
  const file = useRef<HTMLInputElement>(null);
  const notify = useEditor((s) => s.notify);
  return (
    <div className="flex flex-col gap-2">
      <div
        className="grid h-28 place-items-center overflow-hidden rounded-md bg-muted"
        style={fill.src ? { background: `${layerCss(fill, true)}, ${CHECKER}` } : undefined}
      >
        {!fill.src && <span className="text-2xs text-muted-foreground">No image yet</span>}
      </div>
      <div className="flex min-w-0 items-center gap-1">
        <TextField
          className="flex-1"
          label="src"
          value={fill.src}
          mono
          placeholder="https://…"
          onCommit={(v) => onChange({ ...fill, src: v ?? "" }, true)}
        />
        <IconButton label="Upload image" onClick={() => file.current?.click()}>
          <Upload />
        </IconButton>
        <input
          ref={file}
          type="file"
          accept="image/*"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            try {
              const { src } = await uploadImage(f);
              onChange({ ...fill, src }, true);
            } catch (err) {
              notify(`Upload failed: ${(err as Error).message}`);
            }
          }}
        />
      </div>
      <Segmented
        label="Image fit"
        size="sm"
        value={fill.fit}
        options={[
          { value: "cover", label: "Fill" },
          { value: "contain", label: "Fit" },
          { value: "fill", label: "Stretch" },
          { value: "tile", label: "Tile" },
        ]}
        onChange={(fit) => onChange({ ...fill, fit }, true)}
      />
    </div>
  );
}
