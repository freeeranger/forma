/**
 * Menus: the top bar dropdowns and the right-click menu share one list with
 * full keyboard support (arrows, Home/End, type-ahead, submenus with
 * Right/Left, Escape), check items, shortcut hints, and placement that stays
 * inside the window.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type KeyboardEvent, type ReactNode } from "react";
import { Check, ChevronRight } from "lucide-react";
import { create } from "zustand";
import { formatKeys } from "../keys";

export type MenuItem = {
  label: string;
  icon?: ComponentType<{ size?: number }>;
  /** Shortcut in neutral form ("Mod+D"), shown formatted. */
  keys?: string;
  run?: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** A check item (aria-checked). */
  checked?: boolean;
  submenu?: MenuEntry[];
  title?: string;
};
export type MenuEntry = MenuItem | "separator" | { heading: string } | { note: string };

const isItem = (e: MenuEntry): e is MenuItem => typeof e === "object" && "label" in e;

/** Drop leading, trailing and doubled separators (sections may be empty). */
export function tidy(entries: (MenuEntry | false | null | undefined)[]): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const e of entries) {
    if (!e) continue;
    if (e === "separator" && (!out.length || out[out.length - 1] === "separator")) continue;
    out.push(e);
  }
  while (out[out.length - 1] === "separator") out.pop();
  return out;
}

export type Placement = { x: number; y: number } | { anchor: DOMRect; align?: "start" | "end" };

function place(el: HTMLElement, at: Placement) {
  const r = el.getBoundingClientRect();
  const pad = 8;
  let x: number;
  let y: number;
  if ("anchor" in at) {
    x = at.align === "end" ? at.anchor.right - r.width : at.anchor.left;
    y = at.anchor.bottom + 6;
    if (y + r.height > innerHeight - pad && at.anchor.top - r.height - 6 > pad) y = at.anchor.top - r.height - 6;
  } else {
    x = at.x;
    y = at.y;
    if (x + r.width > innerWidth - pad) x = Math.max(pad, x - r.width);
    if (y + r.height > innerHeight - pad) y = Math.max(pad, innerHeight - pad - r.height);
  }
  el.style.left = `${Math.max(pad, Math.min(x, innerWidth - pad - r.width))}px`;
  el.style.top = `${Math.max(pad, y)}px`;
  el.style.maxHeight = `${innerHeight - pad * 2}px`;
}

type ListProps = {
  items: MenuEntry[];
  label: string;
  at: Placement;
  /** Close everything (after running an item, Escape, or a click outside). */
  onClose: () => void;
  /** Close just this submenu (Left / Escape inside it). */
  onBack?: () => void;
  depth?: number;
  /** Opened from the keyboard: focus the first item. From the mouse, nothing looks picked until you point at it. */
  focusFirst?: boolean;
};

function MenuList({ items, label, at, onClose, onBack, depth = 0, focusFirst = false }: ListProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [openByKey, setOpenByKey] = useState(false);
  const [openRect, setOpenRect] = useState<DOMRect | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useLayoutEffect(() => {
    const el = ref.current!;
    if (depth > 0 && "anchor" in at) {
      // Submenus open beside their item, flipping left when there's no room.
      const r = el.getBoundingClientRect();
      const right = at.anchor.right + 2;
      const x = right + r.width > innerWidth - 8 ? at.anchor.left - r.width - 2 : right;
      el.style.left = `${Math.max(8, x)}px`;
      el.style.top = `${Math.max(8, Math.min(at.anchor.top - 6, innerHeight - 8 - r.height))}px`;
      el.style.maxHeight = `${innerHeight - 16}px`;
    } else place(el, at);
    if (focusFirst) el.querySelector<HTMLElement>("[role^=menuitem]:not([aria-disabled=true])")?.focus();
    else if (depth === 0) el.focus(); // keys work, nothing highlighted yet
  }, []);
  useEffect(() => () => clearTimeout(hoverTimer.current), []);

  const buttons = () => [...ref.current!.querySelectorAll<HTMLElement>(":scope > [role^=menuitem]:not([aria-disabled=true])")];
  const openSub = (i: number, el: HTMLElement, byKey: boolean) => {
    setOpen(i);
    setOpenByKey(byKey);
    setOpenRect(el.getBoundingClientRect());
  };
  const activate = (item: MenuItem, i: number, el: HTMLElement, byKey: boolean) => {
    if (item.disabled) return;
    if (item.submenu) return openSub(i, el, byKey);
    onClose();
    item.run?.();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // Keys inside an open submenu belong to it.
    if ((e.target as HTMLElement).closest("[role=menu]") !== ref.current) return;
    e.stopPropagation();
    const list = buttons();
    const i = list.indexOf(document.activeElement as HTMLElement);
    const focus = (j: number) => list[(j + list.length) % list.length]?.focus();
    if (e.key === "ArrowDown") focus(i + 1);
    else if (e.key === "ArrowUp") focus(i < 0 ? -1 : i - 1);
    else if (e.key === "Home") focus(0);
    else if (e.key === "End") focus(-1);
    else if (e.key === "Escape" || (e.key === "ArrowLeft" && onBack)) (onBack ?? onClose)();
    else if (e.key === "Tab") onClose();
    else if (e.key === "ArrowRight" || e.key === "Enter" || e.key === " ") {
      const el = document.activeElement as HTMLElement;
      const idx = Number(el?.dataset.index);
      const item = items[idx];
      if (!item || !isItem(item)) return;
      if (e.key === "ArrowRight" && !item.submenu) return;
      activate(item, idx, el, true);
    } else if (e.key.length === 1 && /\S/.test(e.key)) {
      // Type-ahead: next item starting with the letter.
      const k = e.key.toLowerCase();
      const order = [...list.slice(i + 1), ...list.slice(0, i + 1)];
      order.find((b) => b.textContent?.trim().toLowerCase().startsWith(k))?.focus();
    } else return;
    e.preventDefault();
  };

  return (
    <div ref={ref} className="menu" role="menu" aria-label={label} tabIndex={-1} onKeyDown={onKeyDown}>
      {items.map((entry, i) => {
        if (entry === "separator") return <div key={i} className="menu-sep" role="separator" />;
        if (!isItem(entry)) {
          return "heading" in entry
            ? <div key={i} className="menu-label" role="presentation">{entry.heading}</div>
            : <div key={i} className="menu-note" role="presentation">{entry.note}</div>;
        }
        const Icon = entry.icon;
        const check = entry.checked !== undefined;
        return (
          <button
            key={i}
            data-index={i}
            role={check ? "menuitemcheckbox" : "menuitem"}
            aria-checked={check ? entry.checked : undefined}
            aria-disabled={entry.disabled || undefined}
            aria-haspopup={entry.submenu ? "menu" : undefined}
            aria-expanded={entry.submenu ? open === i : undefined}
            tabIndex={-1}
            title={entry.title}
            className={"menu-item" + (entry.danger ? " is-danger" : "") + (open === i ? " is-open" : "")}
            onClick={(e) => activate(entry, i, e.currentTarget, e.detail === 0)}
            onPointerEnter={(e) => {
              const el = e.currentTarget;
              if (!entry.disabled) el.focus();
              clearTimeout(hoverTimer.current);
              hoverTimer.current = setTimeout(() => (entry.submenu && !entry.disabled ? openSub(i, el, false) : setOpen(null)), 120);
            }}
          >
            <span className="menu-icon" aria-hidden>
              {check ? entry.checked && <Check size={14} /> : Icon && <Icon size={14} />}
            </span>
            <span className="menu-text">{entry.label}</span>
            {entry.keys && <span className="menu-keys">{formatKeys(entry.keys)}</span>}
            {entry.submenu && <ChevronRight size={12} className="menu-chevron" aria-hidden />}
          </button>
        );
      })}
      {open !== null && openRect && (() => {
        const item = items[open] as MenuItem;
        return (
          <MenuList
            key={open}
            items={item.submenu!}
            label={item.label}
            at={{ anchor: openRect }}
            depth={depth + 1}
            focusFirst={openByKey}
            onClose={onClose}
            onBack={() => {
              setOpen(null);
              ref.current?.querySelector<HTMLElement>(`[data-index="${open}"]`)?.focus();
            }}
          />
        );
      })()}
    </div>
  );
}

/** A floating menu that closes on outside clicks, blur of the window and scroll of the page; focus returns afterwards. */
export function Menu({ onClose, trigger, ...props }: Omit<ListProps, "depth" | "onBack"> & { trigger?: HTMLElement | null }) {
  const root = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  // Read during the first render: the list focuses its first item in a layout effect, before any effect here runs.
  const [previous] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    // A click on the button that opened the menu toggles it (the button's own handler), so it's not "outside".
    const outside = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!root.current?.contains(t) && !trigger?.contains(t)) close.current();
    };
    const blur = () => close.current();
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("blur", blur);
    window.addEventListener("resize", blur);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("blur", blur);
      window.removeEventListener("resize", blur);
      if (previous?.isConnected && (!document.activeElement || document.activeElement === document.body || root.current?.contains(document.activeElement))) {
        previous.focus?.();
      }
    };
  }, []);
  return (
    <div ref={root} className="menu-root" onContextMenu={(e) => e.preventDefault()}>
      <MenuList {...props} onClose={() => close.current()} />
    </div>
  );
}

/** A button that opens a dropdown menu (click, Enter, Space or ArrowDown). */
export function MenuButton({ label, items, children, className, align = "start", title }: {
  label: string;
  items: () => MenuEntry[];
  children: ReactNode;
  className?: string;
  align?: "start" | "end";
  title?: string;
}) {
  const [at, setAt] = useState<Placement | null>(null);
  const [byKey, setByKey] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const show = (keyboard: boolean) => {
    setByKey(keyboard);
    setAt({ anchor: button.current!.getBoundingClientRect(), align });
  };
  return (
    <>
      <button
        ref={button}
        className={className}
        aria-haspopup="menu"
        aria-expanded={!!at}
        aria-label={label}
        title={title ?? label}
        onClick={(e) => (at ? setAt(null) : show(e.detail === 0))}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            show(true);
          }
        }}
      >
        {children}
      </button>
      {at && <Menu items={items()} label={label} at={at} focusFirst={byKey} trigger={button.current} onClose={() => setAt(null)} />}
    </>
  );
}

// ---------- the right-click menu ----------

type ContextState = { at: { x: number; y: number }; items: MenuEntry[]; label: string; id: number; keyboard: boolean } | null;
let opened = 0;
const useContext = create<{ menu: ContextState }>(() => ({ menu: null }));

/** `keyboard`: opened with Shift+F10 or the Menu key, so the first item gets focus. */
export function openContextMenu(at: { x: number; y: number }, items: MenuEntry[], label = "Context menu", keyboard = false) {
  const list = tidy(items);
  if (list.length) useContext.setState({ menu: { at, items: list, label, id: opened++, keyboard } });
}

export function ContextMenuHost() {
  const menu = useContext((s) => s.menu);
  if (!menu) return null;
  return <Menu key={menu.id} items={menu.items} label={menu.label} at={menu.at} focusFirst={menu.keyboard} onClose={() => useContext.setState({ menu: null })} />;
}
