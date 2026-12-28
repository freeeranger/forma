/**
 * What's selected, on a phone: the few things worth changing with a thumb. Its text or picture, colors, corners,
 * spacing, and copying or deleting it. Everything else is on the computer, or a sentence to the AI.
 */
import { type ReactNode, useEffect, useRef, useState } from "react";
import { HexAlphaColorPicker } from "react-colorful";
import { attrsOf, childrenOf, getNode, isBoard, layerName, parentOf, setAttributes } from "@forma/core";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowLeft,
  ChevronRight,
  Copy,
  ImageUp,
  MoreVertical,
  Pencil,
  Pipette,
  Play,
  Sparkle,
  Trash2,
  X,
} from "@/ui/icons";
import { onBack as onPhoneBack } from "@/lib/back";
import { ASIDE, surface } from "@/lib/leaving";
import { cn } from "@/lib/utils";
import { Button, buttonVariants } from "@/ui/button";
import { Segmented } from "@/ui/segmented";
import { Select } from "@/ui/select";
import { Slider } from "@/ui/slider";
import { elementFor } from "../../canvas/renderer";
import { isLine, isTextEditable, isTextLayer, isVector, tagOf } from "../../canvas/selection";
import { startTextEdit } from "../../canvas/textEdit";
import { preview } from "../../commands/actions";
import { selectionMenu } from "../../commands/contextMenus";
import { deleteSelection, duplicate, uploadImage } from "../../commands/editing";
import { cssToHex, eyedropper, palette, recentColors, remember } from "../../commands/eyedropper";
import { swatchStyle } from "../../panels/properties/controls";
import { type Fill, fillsCss, fillsOf } from "../../panels/properties/fill";
import { paddingOf, paddingShorthand } from "../../panels/properties/layout/autoLayout";
import { apply, applyEach, computedVal, MIXED, styleVal } from "../../panels/properties/model";
import { WEIGHTS } from "../../panels/properties/text";
import { doc, LOCAL, undoManager } from "../../state/doc";
import { layerTopics, useChanges } from "../../state/changes";
import { useEditor } from "../../state/store";
import { MenuButton } from "../../ui/Menu";
import { openChat } from "./AskBar";
import { SheetIconButton } from "./SheetHeader";

export function EditHeader({ ids }: { ids: string[] }) {
  useChanges(["structure", ...layerTopics(ids)]);
  const chat = useEditor((s) => s.features.chat);
  const n = getNode(doc, ids[0]);
  const parent = ids.length === 1 && n && !isBoard(n) ? parentOf(n) : undefined;
  return (
    <div className="flex h-11 items-center gap-0.5 pr-1.5 pl-3.5">
      <h2 className="mr-auto flex min-w-0 items-center gap-1 text-sm font-semibold">
        {parent && getNode(doc, parent) && (
          <>
            <button
              type="button"
              className="min-w-0 shrink-3 truncate rounded-sm py-1.5 font-normal text-muted-foreground outline-none active:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
              aria-label={`Select ${layerName(doc, parent)}, around it`}
              onClick={() => useEditor.getState().select(parent)}
            >
              {layerName(doc, parent)}
            </button>
            <ChevronRight className="size-3 flex-none text-muted-foreground" aria-hidden />
          </>
        )}
        <span className="min-w-0 truncate">{ids.length > 1 ? `${ids.length} layers` : layerName(doc, ids[0])}</span>
      </h2>
      {chat && (
        <SheetIconButton label="Ask AI about this" className="text-ai" onClick={() => openChat(true)}>
          <Sparkle />
        </SheetIconButton>
      )}
      <MenuButton
        label="More"
        heading={ids.length > 1 ? `${ids.length} layers` : layerName(doc, ids[0])}
        align="end"
        className={cn(buttonVariants({ variant: "ghost", size: "icon-lg" }))}
        items={() => selectionMenu()}
      >
        <MoreVertical />
      </MenuButton>
      <SheetIconButton label="Deselect" onClick={() => useEditor.getState().select(null)}>
        <X />
      </SheetIconButton>
    </div>
  );
}

// ---------- rows ----------

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex h-9 items-center gap-2">
      <span className="w-15 flex-none truncate text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

/** A number on a slider. `null`: the layers have different ones. */
function Amount({
  label,
  value,
  max,
  min = 0,
  onChange,
}: {
  label: string;
  value: number | null;
  max: number;
  min?: number;
  onChange: (v: number) => void;
}) {
  return (
    <Row label={label}>
      <Slider
        label={label}
        className="flex-1"
        min={min}
        max={Math.max(max, Math.ceil(value ?? 0))}
        value={value ?? min}
        valueText={(v) => `${v} pixels`}
        onValueChange={onChange}
        onValueCommitted={() => undoManager.stopCapturing()}
      />
      <span className="w-8 flex-none text-right font-medium tabular-nums">{value === null ? "–" : Math.round(value * 10) / 10}</span>
    </Row>
  );
}

// ---------- colors ----------

/** What a color goes on, and the one it has: `css` is what's drawn, `hex` the plain color it is, if it's one. */
type Paint = { key: string; label: string; css: string; hex: string | null; set: (color: string, final: boolean) => void };

const CHIP =
  "relative size-6 flex-none rounded-full before:absolute before:-inset-1 shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)] outline-none transition-transform active:scale-90 motion-reduce:transition-none " +
  "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring dark:shadow-[inset_0_0_0_1px_rgb(255_255_255/0.16)] " +
  "data-active:ring-2 data-active:ring-primary data-active:ring-offset-2 data-active:ring-offset-background";

function Colors({ paint, onMore }: { paint: Paint; onMore: () => void }) {
  // As it was when the layer was picked: chips don't move under the finger that taps them.
  const [colors] = useState(() => {
    const list = palette();
    const now = paint.hex && (list.find((c) => c.hex === paint.hex) ?? { hex: paint.hex, value: paint.hex });
    return now ? [now, ...list.filter((c) => c !== now)] : list;
  });
  const known = colors.some((c) => c.hex === paint.hex);
  return (
    <Row label={paint.label}>
      <div className="-my-1.5 -ml-1.5 flex min-w-0 flex-1 gap-2.5 overflow-x-auto p-1.5 pr-2" role="group" aria-label={paint.label}>
        {!known && paint.css && (
          <button
            type="button"
            className={CHIP}
            data-active
            aria-label={`${paint.label} now`}
            aria-pressed
            style={swatchStyleOf(paint.css)}
            onClick={onMore}
          />
        )}
        {colors.map((c) => (
          <button
            type="button"
            key={c.hex}
            // `color-swatch`: a test hook.
            className={cn("color-swatch", CHIP)}
            data-active={c.hex === paint.hex || undefined}
            aria-label={c.hex}
            aria-pressed={c.hex === paint.hex}
            style={swatchStyle(c.hex)}
            onClick={() => paint.set(c.value, true)}
          />
        ))}
      </div>
      <Button
        variant="secondary"
        size="icon"
        className="relative rounded-full before:absolute before:-inset-0.5"
        aria-label={`Another ${paint.label.toLowerCase()}`}
        onClick={onMore}
      >
        <Pipette />
      </Button>
    </Row>
  );
}
/** A gradient or picture is its own chip. */
const swatchStyleOf = (css: string) =>
  /^(#|rgb|hsl|var)/.test(css) ? swatchStyle(css) : { background: css.replace(/ no-repeat$/, ""), backgroundSize: "cover" };

/** Any color, in the sheet itself: the design stays in view above it. */
function AnyColor({ paint, onBack }: { paint: Paint; onBack: () => void }) {
  const hex = paint.hex ?? "#000000";
  const recent = recentColors().filter((c) => c !== hex);
  const back = () => {
    undoManager.stopCapturing();
    if (paint.hex) remember(paint.hex);
    onBack();
  };
  const box = useRef<HTMLDivElement>(null);
  const live = useRef(back);
  live.current = back;
  // The phone's Back goes where the arrow does.
  useEffect(() => {
    const leaving = surface(() => [box.current], { ways: [ASIDE] });
    return onPhoneBack(() => ({ go: () => live.current(), leaving }));
  }, []);
  return (
    <div ref={box} className="flex flex-col gap-3 px-3.5 pt-0.5 pb-3.5">
      <div className="-ml-2 flex items-center gap-1">
        <Button variant="ghost" size="icon-lg" aria-label="Back" onClick={back}>
          <ArrowLeft />
        </Button>
        <h3 className="font-medium">{paint.label}</h3>
        <span className="mr-auto pl-1 font-mono text-2xs text-muted-foreground uppercase">{paint.hex}</span>
        <Button variant="secondary" onClick={() => void eyedropper((c) => paint.set(c, true))}>
          <Pipette aria-hidden /> From the design
        </Button>
      </div>
      <HexAlphaColorPicker className="h-46! w-full! touch-none" color={hex} onChange={(c) => paint.set(c, false)} />
      {recent.length > 0 && (
        <div className="-mx-1.5 flex gap-2.5 overflow-x-auto p-1.5" role="group" aria-label="Recent colors">
          {recent.map((c) => (
            <button type="button" key={c} className={CHIP} aria-label={c} style={swatchStyle(c)} onClick={() => paint.set(c, true)} />
          ))}
        </div>
      )}
    </div>
  );
}

const plain = (css: string) => (css === MIXED ? null : cssToHex(css));

/** The colors of what's selected: a layer's fill, its text's, a drawing's. */
function paints(ids: string[], text: boolean): Paint[] {
  const own = (label: string, prop: string): Paint => {
    const css = computedVal(ids, prop);
    return { key: prop, label, css: css === MIXED ? "" : css, hex: plain(css), set: (c, final) => apply(ids, { [prop]: c }, final) };
  };
  if (ids.every(isLine)) return [own("Color", "stroke")];
  if (ids.every(isVector)) return [own("Fill", "fill")];
  if (ids.every((id) => tagOf(id) === "svg")) return [own("Color", "color")];
  if (ids.some((id) => ["img", "picture", "video"].includes(tagOf(id)))) return [];

  const mixed = ["background", "background-image", "background-color"].some((p) => styleVal(ids, p) === MIXED);
  const fills = mixed ? [] : fillsOf((p) => styleVal(ids, p));
  const top: Fill | undefined = fills[0];
  const drawn = computedVal(ids, "background-color");
  const solid = !top || top.kind === "solid";
  const fill: Paint = {
    key: "fill",
    label: "Fill",
    css: mixed ? "" : solid ? drawn : (fillsCss(fills) ?? ""),
    hex: solid ? plain(drawn) : null,
    set: (c, final) => apply(ids, { background: c, "background-color": null, "background-image": null }, final),
  };
  return text ? [own("Color", "color"), ...(isPainted(ids) ? [fill] : [])] : [fill];
}

/** Do the layers have a box to see: a fill or a border? (Corners and a text's padding show only then.) */
function isPainted(ids: string[]): boolean {
  return ids.some((id) => {
    const el = elementFor(id);
    if (!el) return false;
    const cs = getComputedStyle(el);
    return cs.backgroundImage !== "none" || cssToHex(cs.backgroundColor) !== null || Number.parseFloat(cs.borderTopWidth) > 0;
  });
}

// ---------- the sheet ----------

export function EditBody({ ids }: { ids: string[] }) {
  // Another selection is another sheet: its colors, no picker open.
  return <Controls key={ids.join(" ")} ids={ids} />;
}

function Controls({ ids }: { ids: string[] }) {
  useChanges(["structure", "tokens", ...layerTopics(ids)]);
  const [picking, setPicking] = useState<string | null>(null);
  /** The padding a drag started from: its sides keep their proportions. */
  const from = useRef<Map<string, number[]> | null>(null);

  const one = ids.length === 1 ? ids[0] : null;
  const text = ids.every(isTextLayer);
  const frame = ids.some((id) => isBoard(getNode(doc, id)));
  const image = ids.every((id) => tagOf(id) === "img");
  const drawing = ids.some((id) => isLine(id) || isVector(id) || tagOf(id) === "svg");
  const list = paints(ids, text);
  const open = list.find((p) => p.key === picking);
  if (open) return <AnyColor paint={open} onBack={() => setPicking(null)} />;

  const painted = isPainted(ids);
  const number = (prop: string): number | null => {
    const v = computedVal(ids, prop);
    return v === MIXED ? null : Number.parseFloat(v) || 0;
  };
  const half = Math.min(
    ...ids.map((id) => {
      const el = elementFor(id);
      return el instanceof HTMLElement ? Math.min(el.offsetWidth, el.offsetHeight) / 2 : 0;
    }),
  );
  const radius = computedVal(ids, "border-top-left-radius");
  const corners = radius === MIXED ? null : radius.endsWith("%") ? (half * Number.parseFloat(radius)) / 50 : Number.parseFloat(radius) || 0;

  const kids = one ? (childrenOf(getNode(doc, one)!)?.length ?? 0) : 0;
  const display = computedVal(ids, "display");
  const auto = /flex|grid/.test(display);
  const pads = ids.map((id) => Math.max(...paddingOf(id)));
  const padding = pads.every((p) => p === pads[0]) ? pads[0] : null;
  const pad = (v: number) => {
    from.current ??= new Map(ids.map((id) => [id, paddingOf(id)]));
    applyEach(
      ids,
      (id) => {
        const was = from.current!.get(id)!;
        const most = Math.max(...was);
        return { padding: paddingShorthand(most ? was.map((p) => Math.round((p / most) * v)) : [v, v, v, v]) };
      },
      false,
    );
  };
  const align = computedVal(ids, "text-align");

  return (
    <div className="flex flex-col px-3.5 pb-3">
      {list.map((p) => (
        <Colors key={p.key} paint={p} onMore={() => setPicking(p.key)} />
      ))}
      {text && (
        <>
          <Amount
            label="Size"
            value={number("font-size")}
            min={8}
            max={96}
            onChange={(v) => apply(ids, { "font-size": `${v}px` }, false)}
          />
          <Row label="Weight">
            <Select
              className="h-8 flex-1"
              label="Weight"
              value={computedVal(ids, "font-weight") === MIXED ? null : computedVal(ids, "font-weight")}
              placeholder="Mixed"
              options={WEIGHTS.map((w) => ({ value: w.value, label: w.label.replace(/ \d+$/, "") }))}
              onChange={(v) => apply(ids, { "font-weight": v })}
            />
            <Segmented
              className="h-8! w-30 flex-none"
              label="Alignment"
              value={align === "start" ? "left" : align === "end" ? "right" : align}
              options={[
                { value: "left", label: "Align left", icon: <AlignLeft size={16} /> },
                { value: "center", label: "Align center", icon: <AlignCenter size={16} /> },
                { value: "right", label: "Align right", icon: <AlignRight size={16} /> },
              ]}
              onChange={(v) => apply(ids, { "text-align": v === "left" ? null : v })}
            />
          </Row>
        </>
      )}
      {image && (
        <Row label="Fit">
          <Segmented
            className="flex-1"
            label="Fit"
            value={computedVal(ids, "object-fit")}
            options={[
              { value: "cover", label: "Crop" },
              { value: "contain", label: "Whole" },
              { value: "fill", label: "Stretch" },
            ]}
            onChange={(v) => apply(ids, { "object-fit": v === "fill" ? null : v })}
          />
        </Row>
      )}
      {!frame && !drawing && (painted || image) && (
        <Amount
          label="Corners"
          // A pill's radius is far larger than what's drawn.
          value={corners === null ? null : Math.min(corners, Math.max(Math.round(half), 1))}
          max={Math.min(48, Math.max(4, Math.round(half)))}
          onChange={(v) => apply(ids, { "border-radius": `${v}px` }, false)}
        />
      )}
      {!image && !drawing && (text ? painted : kids > 0 || (padding ?? 1) > 0) && (
        <div onPointerUpCapture={() => (from.current = null)}>
          <Amount label="Padding" value={padding} max={64} onChange={pad} />
        </div>
      )}
      {auto && !text && kids > 1 && (
        <Amount
          label="Gap"
          value={number(display.includes("grid") || !computedVal(ids, "flex-direction").startsWith("column") ? "column-gap" : "row-gap")}
          max={64}
          onChange={(v) => apply(ids, { gap: `${v}px`, "row-gap": null, "column-gap": null }, false)}
        />
      )}
      <div className="flex gap-1.5 pt-2 *:min-w-0 *:flex-1">
        {one && isTextEditable(one) && (
          <Action onClick={() => startTextEdit(one)}>
            <Pencil aria-hidden /> <span className="truncate">Edit text</span>
          </Action>
        )}
        {one && image && <ReplaceImage id={one} />}
        {one && frame && (
          <Action onClick={preview}>
            <Play aria-hidden /> Preview
          </Action>
        )}
        <Action onClick={duplicate}>
          <Copy aria-hidden /> <span className="truncate">Duplicate</span>
        </Action>
        <Action onClick={deleteSelection} className="text-destructive-text">
          <Trash2 aria-hidden /> Delete
        </Action>
      </div>
    </div>
  );
}

function Action({ onClick, className, children }: { onClick: () => void; className?: string; children: ReactNode }) {
  return (
    <Button variant="secondary" className={cn("h-9 gap-1.5 rounded-lg", className)} onClick={onClick}>
      {children}
    </Button>
  );
}

function ReplaceImage({ id }: { id: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const { notify } = useEditor.getState();
  const replace = async (f: File) => {
    setBusy(true);
    try {
      const { src } = await uploadImage(f);
      // The old one's other sizes would still be drawn.
      const more: Record<string, null> = attrsOf(getNode(doc, id)!)?.has("srcset") ? { srcset: null, sizes: null } : {};
      setAttributes(doc, id, { src, ...more }, LOCAL);
      undoManager.stopCapturing();
    } catch (e) {
      notify(`Couldn't upload it: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button variant="secondary" className="h-9 gap-1.5 rounded-lg" disabled={busy} onClick={() => input.current?.click()}>
        <ImageUp aria-hidden /> <span className="truncate">{busy ? "Uploading…" : "Replace"}</span>
      </Button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void replace(f);
        }}
      />
    </>
  );
}
