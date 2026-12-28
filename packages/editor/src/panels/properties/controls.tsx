/**
 * Building blocks of the properties panel: sections, rows, the compact `.field`
 * (inline label that scrubs, text/number input, select), icon toggles, color
 * field with its picker popover, and the "+" add menu. One look for all of
 * them: h-7 controls, rounded-md, muted fill that turns plain on focus.
 */
import { applyOp, evalMath, parseRelative, relativeValue } from "../../lib/math";
import { Children, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { HexAlphaColorPicker } from "react-colorful";
import { Minus, Pipette, Plus } from "@/ui/icons";
import { canSampleScreen, documentColors, eyedropper, recentColors, remember } from "../../commands/eyedropper";
import { withKeys } from "../../commands/keys";
import { tokensCss } from "@forma/core";
import { cn } from "@/lib/utils";
import { Button } from "@/ui/button";
import { Checkbox as CheckboxBox } from "@/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Segmented as SegmentedBase } from "@/ui/segmented";
import { Select } from "@/ui/select";
import { Suggest } from "@/ui/suggest";
import { MenuButton } from "@/ui/Menu";
import { highlight, type Lang } from "../../ui/highlight";
import { doc, undoManager } from "../../state/doc";
import { useEditor } from "../../state/store";
import { setGesture } from "../../canvas/shield";
import { colorTokens, MIXED, round, toHex, type Val } from "./model";
import { useChanges } from "../../state/changes";

/** Viewers see the panel but can't change anything (controls that aren't native form elements need telling). */
const useEditable = () => useEditor((s) => s.me?.role !== "view");

// ---------- layout ----------

export function Section({ title, actions, children }: { title: string; actions?: ReactNode; children?: ReactNode }) {
  // An empty list (no guides, no effects yet) is no content: just the header row.
  const has = Children.toArray(children).length > 0;
  return (
    <section className={cn("prop-section border-b px-3 pt-1.5", has ? "pb-3" : "pb-1.5")}>
      <header className="flex h-7 items-center justify-between gap-2">
        <h3 className="truncate text-2xs font-semibold">{title}</h3>
        {actions && <div className="-mr-1 flex flex-none items-center gap-0.5">{actions}</div>}
      </header>
      {has && <div className="mt-1 flex flex-col gap-1.5">{children}</div>}
    </section>
  );
}

const COLS = { 1: "grid-cols-1", 2: "grid-cols-2", 3: "grid-cols-3", 4: "grid-cols-4 gap-1" } as const;

export function Row({ children, cols = 2, className }: { children: ReactNode; cols?: 1 | 2 | 3 | 4; className?: string }) {
  return <div className={cn("grid min-w-0 items-center gap-1.5 *:min-w-0", COLS[cols], className)}>{children}</div>;
}

/** A short muted line inside a section (what's inherited, why a control isn't shown). */
export function Note({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn("text-xs text-muted-foreground [overflow-wrap:anywhere]", className)}>{children}</p>;
}

/** Icons in panels are 14px; ghost buttons default to smaller ones. */
const ICON_14 = "[&_svg:not([class*='size-'])]:size-3.5";

export function IconButton({
  label,
  onClick,
  active,
  children,
  className,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className={cn(ICON_14, className)}
      aria-label={label}
      aria-pressed={active}
      title={label}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

export const AddButton = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <IconButton label={label} onClick={onClick}>
    <Plus />
  </IconButton>
);
export const RemoveButton = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <IconButton label={label} onClick={onClick}>
    <Minus />
  </IconButton>
);

// ---------- the field look ----------

/** The box every field shares; dimmed when the whole panel is read-only (fieldset.group/props). */
const FIELD = cn(
  "field relative flex h-7 min-w-0 items-center rounded-md border border-transparent bg-muted text-xs transition-colors",
  "hover:border-border focus-within:border-ring focus-within:bg-background",
  "group-disabled/props:opacity-60 group-disabled/props:hover:border-transparent",
);
/** The inline label: a glyph or short word, muted, fixed minimum so values line up. */
const LABEL =
  "field-label flex h-full min-w-6 flex-none items-center justify-center pr-0.5 pl-1.5 text-2xs text-muted-foreground select-none [&_svg]:size-3";
const INPUT =
  "h-full w-full min-w-0 flex-1 border-0 bg-transparent text-xs text-foreground tabular-nums outline-none placeholder:text-muted-foreground";
const MONO = "font-mono text-2xs";

// ---------- text-like inputs ----------

/** An input that keeps its own draft while focused and commits on Enter/blur. */
function useDraft(display: string) {
  const [draft, setDraft] = useState(display);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setDraft(display);
  }, [display]);
  return { draft, setDraft, focused };
}

export function TextField({
  value,
  placeholder,
  onCommit,
  label,
  mono,
  suggestions,
  title,
  clearOnCommit,
  ariaLabel,
  lang,
  bare,
  className,
}: {
  value: Val;
  placeholder?: string;
  onCommit: (v: string | null) => void;
  label?: ReactNode;
  mono?: boolean;
  /** Values to offer in a list under the field while typing. */
  suggestions?: string[];
  title?: string;
  /** Empty the field after each commit (for "add" inputs). */
  clearOnCommit?: boolean;
  /** Name for screen readers when the visible label is an icon or missing (defaults to the title). */
  ariaLabel?: string;
  /** Show the value syntax-highlighted while it isn't being edited (e.g. "css-value"). */
  lang?: Lang;
  /** No box of its own (inside another field-looking wrapper, like the color field). */
  bare?: boolean;
  className?: string;
}) {
  const display = value === MIXED ? "" : (value ?? "");
  const { draft, setDraft, focused } = useDraft(display);
  // What blur commits: set before a blur in the same event (Escape, a picked suggestion), so not a stale draft.
  const latest = useRef(draft);
  latest.current = draft;
  const box = useRef<HTMLLabelElement>(null);
  const commit = () => {
    focused.current = false;
    const v = latest.current.trim();
    if (v !== display) onCommit(v === "" ? null : v);
    if (clearOnCommit) setDraft("");
  };
  const pick = (v: string, input: HTMLInputElement | null) => {
    latest.current = v;
    setDraft(v);
    if (input && input === document.activeElement) input.blur();
    else commit();
  };
  const hl = !!lang && !!draft;
  const pad = label ? "pr-1.5 pl-1" : "px-2";
  const input = (
    <input
      className={cn("peer", INPUT, pad, (mono || lang) && MONO, hl && "text-transparent focus:text-foreground")}
      value={draft}
      aria-label={ariaLabel ?? (typeof label === "string" ? undefined : title)}
      placeholder={value === MIXED ? "Mixed" : placeholder}
      onFocus={() => (focused.current = true)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        // With suggestions open, Enter on a highlighted one picks it and Escape closes the list.
        const open = e.currentTarget.getAttribute("aria-expanded") === "true";
        if (e.key === "Enter" && !(open && e.currentTarget.getAttribute("aria-activedescendant"))) e.currentTarget.blur();
        if (e.key === "Escape" && !open) {
          latest.current = display;
          setDraft(display);
          focused.current = false;
          e.currentTarget.blur();
        }
      }}
    />
  );
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the input is inside, built above (bare or with suggestions)
    <label ref={box} className={cn(bare ? "relative flex h-full min-w-0 items-center" : FIELD, hl && "has-hl", className)} title={title}>
      {label && <span className={LABEL}>{label}</span>}
      <span className="relative flex h-full min-w-0 flex-1">
        {suggestions ? (
          <Suggest
            items={suggestions}
            value={draft}
            unchanged={display}
            anchor={box}
            onValueChange={setDraft}
            onPick={(v) => pick(v, box.current?.querySelector("input") ?? null)}
          >
            {input}
          </Suggest>
        ) : (
          input
        )}
        {/* A highlighted copy of the value, shown until the field is focused. */}
        {hl && (
          <span
            className={cn(
              "field-hl pointer-events-none absolute inset-0 flex items-center overflow-hidden whitespace-pre peer-focus:hidden",
              pad,
              MONO,
            )}
            aria-hidden
          >
            {highlight(draft, lang)}
          </span>
        )}
      </span>
    </label>
  );
}

/**
 * Numeric field. Shows plain numbers for px values and the raw value for
 * anything else (var(--x), 50%, auto). Drag the label to scrub; arrow keys
 * step (Shift = ×10). Takes math (`120/2`) and relative edits (`+16`, `*2`).
 */
export function NumberField({
  label,
  value,
  placeholder,
  onChange,
  unit = "px",
  step = 1,
  min,
  max,
  title,
  toDisplay,
  fromNumber,
}: {
  label: ReactNode;
  value: Val;
  placeholder?: string;
  onChange: (v: string | null, final: boolean) => void;
  unit?: string;
  step?: number;
  min?: number;
  max?: number;
  title?: string;
  /** Custom display/parse for non-px fields (e.g. opacity as %). */
  toDisplay?: (v: string) => string;
  fromNumber?: (n: number) => string;
}) {
  const asNumber = (v: string) => {
    if (toDisplay) return toDisplay(v);
    const m = new RegExp(`^(-?\\d*\\.?\\d+)(${unit})?$`).exec(v.trim());
    return m ? String(round(parseFloat(m[1]))) : v;
  };
  const display = value === MIXED || value === undefined ? "" : asNumber(value);
  const { draft, setDraft, focused } = useDraft(display);
  const clamp = (n: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n));
  const make = (n: number) => (fromNumber ? fromNumber(clamp(n)) : `${round(clamp(n))}${unit}`);
  const current = () => {
    const n = parseFloat(draft !== "" ? draft : (placeholder ?? ""));
    return Number.isFinite(n) ? n : 0;
  };
  const commit = () => {
    focused.current = false;
    const v = draft.trim();
    if (v === display) return;
    if (v === "") return onChange(null, true);
    // Relative: "+16", "*2", "/2" change the value there is; for layers that differ, each its own.
    const rel = parseRelative(v);
    if (rel) {
      const base = parseFloat(display !== "" ? display : (placeholder ?? ""));
      if (value !== MIXED && Number.isFinite(base)) return onChange(make(applyOp(base, rel.op, rel.n)), true);
      if (!toDisplay && !fromNumber) return onChange(relativeValue(rel.op, rel.n), true);
      return;
    }
    // Math: "120/2", "(16+8)*2".
    const n = evalMath(v);
    onChange(n !== null ? make(n) : v, true);
  };

  const scrub = (e: ReactPointerEvent<HTMLElement>) => {
    // A read-only panel is a disabled fieldset, which doesn't stop pointer events on a span.
    if (e.button !== 0 || e.currentTarget.closest("fieldset:disabled")) return;
    e.preventDefault();
    const start = e.clientX;
    const base = current();
    undoManager.stopCapturing();
    const move = (ev: PointerEvent) => {
      setGesture("is-scrubbing", true);
      const n = base + Math.round((ev.clientX - start) / 2) * step * (ev.shiftKey ? 10 : 1);
      setDraft(String(round(clamp(n))));
      onChange(make(n), false);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setGesture("is-scrubbing", false);
      undoManager.stopCapturing();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <label className={FIELD} title={title}>
      <span
        className={cn(
          LABEL,
          "is-scrub cursor-ew-resize hover:text-foreground group-disabled/props:cursor-default group-disabled/props:hover:text-muted-foreground",
        )}
        onPointerDown={scrub}
      >
        {label}
      </span>
      <input
        className={cn(INPUT, "pr-1.5 pl-1")}
        value={draft}
        inputMode="decimal"
        placeholder={value === MIXED ? "Mixed" : placeholder}
        onFocus={(e) => {
          focused.current = true;
          e.currentTarget.select();
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            setDraft(display);
            focused.current = false;
            e.currentTarget.blur();
          }
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const n = current() + (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
            setDraft(String(round(clamp(n))));
            onChange(make(n), true);
          }
        }}
      />
    </label>
  );
}

// ---------- choices ----------

/** ui/segmented, inert for viewers (its radios aren't native, so a disabled fieldset doesn't reach them). */
export function Segmented<T extends string>(props: Parameters<typeof SegmentedBase<T>>[0]) {
  const editable = useEditable();
  return (
    <SegmentedBase
      {...props}
      className={cn(!editable && "pointer-events-none opacity-60", props.className)}
      onChange={(v) => editable && props.onChange(v)}
    />
  );
}

/** A select in the field look: an inline label, the value, and our own popup of options. */
export function SelectField({
  value,
  options,
  onChange,
  label,
  title,
  className,
}: {
  value: string | undefined;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  label?: ReactNode;
  title?: string;
  className?: string;
}) {
  const editable = useEditable();
  // A value set by hand that isn't one of the options still shows, and is picked.
  const known = value === undefined || value === MIXED || options.some((o) => o.value === value);
  const list = known ? options : [{ value, label: value }, ...options];
  return (
    <Select
      bare
      value={value === MIXED ? null : (value ?? "")}
      options={list}
      onChange={onChange}
      placeholder="Mixed"
      disabled={!editable}
      title={title}
      label={typeof label === "string" ? label : title}
      prefix={label && <span className={LABEL}>{label}</span>}
      valueClassName={label ? "pl-1" : undefined}
      className={cn(
        FIELD,
        "is-select cursor-pointer pr-6 text-left outline-none focus-visible:border-ring data-popup-open:border-border",
        !label && "pl-2",
        "data-disabled:cursor-default",
        className,
      )}
    />
  );
}

export function Checkbox({ checked, onChange, label }: { checked: boolean | typeof MIXED; onChange: (v: boolean) => void; label: string }) {
  const editable = useEditable();
  return (
    <label className="flex h-6 w-fit cursor-pointer items-center gap-2 text-xs select-none has-data-disabled:cursor-default has-data-disabled:opacity-60">
      <CheckboxBox
        checked={checked === true}
        indeterminate={checked === MIXED}
        disabled={!editable}
        onCheckedChange={(on) => onChange(on)}
      />
      {label}
    </label>
  );
}

// ---------- color ----------

const CHECKER = "repeating-conic-gradient(#d8d8d8 0 25%, #fff 0 50%) 0 0 / 8px 8px";

/** A color chip over a checkerboard, so transparency shows. */
export const swatchStyle = (color: string): CSSProperties => ({ background: `linear-gradient(${color}, ${color}), ${CHECKER}` });

/** A row of color chips in the picker (document colors, recent ones). */
function Swatches({ title, colors, current, onPick }: { title: string; colors: string[]; current?: string; onPick: (c: string) => void }) {
  if (!colors.length) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-2xs font-semibold text-muted-foreground">{title}</span>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={title}>
        {colors.map((c) => (
          <button
            type="button"
            key={c}
            className="color-swatch size-5 rounded-sm shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)] outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring data-active:ring-2 data-active:ring-primary data-active:ring-offset-2 data-active:ring-offset-popover dark:shadow-[inset_0_0_0_1px_rgb(255_255_255/0.16)]"
            data-active={(current && toHex(current) === c) || undefined}
            title={c}
            aria-label={c}
            style={swatchStyle(c)}
            onClick={() => onPick(c)}
          />
        ))}
      </div>
    </div>
  );
}

/** Under a color picker: the pipette with the current hex, then the document's and recent colors. */
export function ColorTools({
  hex,
  current,
  onPick,
}: {
  hex: string;
  current?: string;
  /** viaSwatch: picked from the document or recent colors (already a color worth remembering). */
  onPick: (c: string, viaSwatch: boolean) => void;
}) {
  return (
    <>
      <div className="-mt-1 flex items-center gap-1.5">
        <Button
          variant="ghost"
          size="icon-sm"
          className="eyedropper -ml-1 flex-none"
          aria-label="Pick a color"
          title={withKeys(canSampleScreen() ? "Pick a color from the screen" : "Pick a layer's color", "I")}
          onClick={() => void eyedropper((c) => onPick(c, false))}
        >
          <Pipette className="size-3.5" />
        </Button>
        <span className="truncate font-mono text-2xs text-muted-foreground uppercase">{hex}</span>
      </div>
      <Swatches title="Document colors" colors={documentColors(16)} current={current} onPick={(c) => onPick(c, true)} />
      <Swatches title="Recent" colors={recentColors()} current={current} onPick={(c) => onPick(c, true)} />
    </>
  );
}

export function ColorField({
  value,
  computed,
  onChange,
  label,
}: {
  value: Val;
  /** Rendered color (for the swatch and picker when the value is a token or keyword). */
  computed?: string;
  onChange: (v: string | null, final: boolean) => void;
  label?: string;
}) {
  useChanges(["tokens"]);
  const editable = useEditable();
  const tokens = colorTokens(tokensCss(doc));
  const shown = value === MIXED ? undefined : value;
  const useLiveValue = useRef<string | undefined>(undefined);
  useLiveValue.current = shown ? (toHex(shown) ?? undefined) : undefined;
  const rendered = computed && computed !== MIXED ? computed : undefined;
  // var(--x) means nothing in the editor's own page: show the token's value (or what it renders as).
  const token = shown && /^var\((--[\w-]+)\)$/.exec(shown.trim())?.[1];
  const chip = (token ? (tokens.find((t) => t.name === token)?.value ?? rendered) : shown || rendered) ?? "transparent";
  const hex = (shown && toHex(shown)) || (rendered && toHex(rendered)) || "#000000";
  const pickSwatch = (c: string) => {
    remember(c);
    onChange(c, true);
  };

  return (
    <div className={cn(FIELD, "color-field")}>
      <Popover
        onOpenChange={(open) => {
          if (open) return;
          undoManager.stopCapturing();
          // What the picker ended on goes in the recent colors.
          const now = useLiveValue.current;
          if (now) remember(now);
        }}
      >
        <PopoverTrigger
          className="swatch ml-1.5 size-4 flex-none rounded-xs shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)] outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring disabled:cursor-default dark:shadow-[inset_0_0_0_1px_rgb(255_255_255/0.16)]"
          aria-label={`${label ?? "Color"}: open picker`}
          disabled={!editable}
          style={swatchStyle(chip)}
        />
        <PopoverContent
          align="end"
          sideOffset={6}
          className="color-popover w-60 gap-3 [&_.react-colorful]:h-44! [&_.react-colorful]:w-full!"
        >
          <HexAlphaColorPicker color={hex} onChange={(c) => onChange(c, false)} />
          <ColorTools hex={hex} current={shown} onPick={(c, viaSwatch) => (viaSwatch ? pickSwatch(c) : onChange(c, true))} />
          {tokens.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <span className="text-2xs font-semibold text-muted-foreground">Variables</span>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Color tokens">
                {tokens.map((t) => (
                  <button
                    type="button"
                    key={t.name}
                    data-active={shown === `var(${t.name})` || undefined}
                    className="token-swatch size-5 rounded-sm shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)] outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring data-active:ring-2 data-active:ring-primary data-active:ring-offset-2 data-active:ring-offset-popover dark:shadow-[inset_0_0_0_1px_rgb(255_255_255/0.16)]"
                    title={t.name}
                    aria-label={t.name}
                    aria-pressed={shown === `var(${t.name})`}
                    style={swatchStyle(t.value)}
                    onClick={() => onChange(`var(${t.name})`, true)}
                  />
                ))}
              </div>
            </div>
          )}
        </PopoverContent>
      </Popover>
      <TextField
        bare
        className="flex-1"
        value={value}
        placeholder={rendered ? (toHex(rendered) ?? rendered) : ""}
        onCommit={(v) => onChange(v, true)}
        mono
        ariaLabel={label ?? "Color"}
      />
    </div>
  );
}

/** A "+" button that opens a menu of things to add. */
export function AddMenu({
  label,
  options,
  onPick,
}: {
  label: string;
  options: { value: string; label: string }[];
  onPick: (v: string) => void;
}) {
  const editable = useEditable();
  return (
    <MenuButton
      label={label}
      align="end"
      items={() => options.map((o) => ({ label: o.label, disabled: !editable, run: () => onPick(o.value) }))}
      className="grid size-6 flex-none place-items-center rounded-md outline-none hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring focus-visible:outline-solid data-popup-open:bg-muted"
    >
      <Plus className="size-3.5" aria-hidden />
    </MenuButton>
  );
}
