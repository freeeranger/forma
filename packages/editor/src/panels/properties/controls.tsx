import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { highlight, type Lang } from "../../ui/highlight";
import { HexAlphaColorPicker } from "react-colorful";
import { Minus, Plus } from "lucide-react";
import { tokensCss } from "@design/core";
import { doc, undoManager } from "../../doc";
import { useEditor } from "../../state";
import { colorTokens, MIXED, round, toHex, type Val } from "./model";

// ---------- layout ----------

export function Section({ title, actions, children }: { title: string; actions?: ReactNode; children?: ReactNode }) {
  return (
    <section className="prop-section">
      <header className="prop-section-header">
        <h3>{title}</h3>
        {actions && <div className="prop-section-actions">{actions}</div>}
      </header>
      {children && <div className="prop-section-body">{children}</div>}
    </section>
  );
}

export function Row({ children, cols = 2 }: { children: ReactNode; cols?: 1 | 2 | 3 | 4 }) {
  return <div className={`prop-row cols-${cols}`}>{children}</div>;
}

export function IconButton({
  label, onClick, active, children,
}: { label: string; onClick: () => void; active?: boolean; children: ReactNode }) {
  return (
    <button
      className={"icon-btn" + (active ? " is-active" : "")}
      aria-label={label}
      aria-pressed={active}
      title={label}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

export const AddButton = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <IconButton label={label} onClick={onClick}>
    <Plus size={14} />
  </IconButton>
);
export const RemoveButton = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <IconButton label={label} onClick={onClick}>
    <Minus size={14} />
  </IconButton>
);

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
  value, placeholder, onCommit, label, mono, list, title, clearOnCommit, ariaLabel, lang,
}: {
  value: Val;
  placeholder?: string;
  onCommit: (v: string | null) => void;
  label?: ReactNode;
  mono?: boolean;
  list?: string;
  title?: string;
  /** Empty the field after each commit (for "add" inputs). */
  clearOnCommit?: boolean;
  /** Name for screen readers when the visible label is an icon or missing (defaults to the title). */
  ariaLabel?: string;
  /** Show the value syntax-highlighted while it isn't being edited (e.g. "css-value"). */
  lang?: Lang;
}) {
  const display = value === MIXED ? "" : value ?? "";
  const { draft, setDraft, focused } = useDraft(display);
  const commit = () => {
    focused.current = false;
    const v = draft.trim();
    if (v !== display) onCommit(v === "" ? null : v);
    if (clearOnCommit) setDraft("");
  };
  return (
    <label className={"field" + (mono ? " is-mono" : "") + (lang && draft ? " has-hl" : "")} title={title}>
      {label && <span className="field-label">{label}</span>}
      <span className="field-box">
        <input
          value={draft}
          list={list}
          aria-label={ariaLabel ?? (typeof label === "string" ? undefined : title)}
          placeholder={value === MIXED ? "Mixed" : placeholder}
          onFocus={() => (focused.current = true)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              setDraft(display);
              focused.current = false;
              e.currentTarget.blur();
            }
          }}
        />
        {lang && draft && <span className="field-hl" aria-hidden>{highlight(draft, lang)}</span>}
      </span>
    </label>
  );
}

/**
 * Numeric field. Shows plain numbers for px values and the raw value for
 * anything else (var(--x), 50%, auto). Drag the label to scrub; arrow keys
 * step (Shift = ×10).
 */
export function NumberField({
  label, value, placeholder, onChange, unit = "px", step = 1, min, max, title, toDisplay, fromNumber,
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
    const n = parseFloat(draft !== "" ? draft : placeholder ?? "");
    return Number.isFinite(n) ? n : 0;
  };
  const commit = () => {
    focused.current = false;
    const v = draft.trim();
    if (v === display) return;
    if (v === "") return onChange(null, true);
    const n = Number(v);
    onChange(Number.isFinite(n) ? make(n) : v, true);
  };

  const scrub = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const start = e.clientX;
    const base = current();
    undoManager.stopCapturing();
    document.body.classList.add("is-scrubbing");
    const move = (ev: PointerEvent) => {
      const n = base + Math.round((ev.clientX - start) / 2) * step * (ev.shiftKey ? 10 : 1);
      setDraft(String(round(clamp(n))));
      onChange(make(n), false);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("is-scrubbing");
      undoManager.stopCapturing();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <label className="field" title={title}>
      <span className="field-label is-scrub" onPointerDown={scrub}>
        {label}
      </span>
      <input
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

export function Segmented<T extends string>({
  value, options, onChange, label,
}: {
  value: T | typeof MIXED | undefined;
  options: { value: T; label: string; icon?: ReactNode }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={value === o.value}
          className={value === o.value ? "is-active" : ""}
          title={o.label}
          aria-label={o.label}
          onClick={() => onChange(o.value)}
        >
          {o.icon ?? o.label}
        </button>
      ))}
    </div>
  );
}

export function SelectField({
  value, options, onChange, label, title,
}: {
  value: string | undefined;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  label?: ReactNode;
  title?: string;
}) {
  const known = options.some((o) => o.value === value);
  return (
    <label className="field is-select" title={title}>
      {label && <span className="field-label">{label}</span>}
      <select value={value === MIXED ? "" : value ?? ""} onChange={(e) => onChange(e.target.value)}>
        {value === MIXED && <option value="">Mixed</option>}
        {!known && value !== MIXED && value !== undefined && <option value={value}>{value}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Checkbox({ checked, onChange, label }: { checked: boolean | typeof MIXED; onChange: (v: boolean) => void; label: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (ref.current) ref.current.indeterminate = checked === MIXED;
  }, [checked]);
  return (
    <label className="checkbox">
      <input ref={ref} type="checkbox" checked={checked === true} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

// ---------- color ----------

export function ColorField({
  value, computed, onChange, label,
}: {
  value: Val;
  /** Rendered color (for the swatch and picker when the value is a token or keyword). */
  computed?: string;
  onChange: (v: string | null, final: boolean) => void;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const swatch = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  useEditor((s) => s.version);
  const tokens = colorTokens(tokensCss(doc));
  const shown = value === MIXED ? undefined : value;
  const hex = (shown && toHex(shown)) || (computed && computed !== MIXED ? toHex(computed) : null) || "#000000";

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!pop.current?.contains(e.target as Node) && !swatch.current?.contains(e.target as Node)) {
        setOpen(false);
        undoManager.stopCapturing();
      }
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [open]);

  const r = swatch.current?.getBoundingClientRect();
  return (
    <div className="color-field">
      <button
        ref={swatch}
        className="swatch"
        aria-label={`${label ?? "Color"}: open picker`}
        style={{ "--swatch": shown && shown !== "" ? shown : computed ?? "transparent" } as CSSProperties}
        onClick={() => setOpen((o) => !o)}
      />
      <TextField value={value} placeholder={computed && computed !== MIXED ? toHex(computed) ?? computed : ""} onCommit={(v) => onChange(v, true)} mono ariaLabel={label ?? "Color"} />
      {open && r && (
        <div ref={pop} className="popover color-popover" style={{ top: Math.min(r.bottom + 6, window.innerHeight - 320), left: Math.max(8, r.right - 232) }}>
          <HexAlphaColorPicker color={hex} onChange={(c) => onChange(c, false)} />
          {tokens.length > 0 && (
            <div className="token-swatches" aria-label="Color tokens">
              {tokens.map((t) => (
                <button
                  key={t.name}
                  className={"token-swatch" + (shown === `var(${t.name})` ? " is-active" : "")}
                  title={t.name}
                  aria-label={t.name}
                  style={{ background: t.value }}
                  onClick={() => onChange(`var(${t.name})`, true)}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** A "+" button that opens a native menu of things to add. */
export function AddMenu({ label, options, onPick }: { label: string; options: { value: string; label: string }[]; onPick: (v: string) => void }) {
  return (
    <label className="icon-btn add-menu" title={label}>
      <Plus size={14} aria-hidden />
      <select
        aria-label={label}
        value=""
        onChange={(e) => {
          if (e.target.value) onPick(e.target.value);
        }}
      >
        <option value="" disabled>
          {label}
        </option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
