/**
 * Menus: the main menu, toolbar dropdowns and the right-click menu, on Base UI's Menu.
 * One entry list (from actions.ts `item()` or plain objects) renders items,
 * check items, submenus, group headings, notes, separators and shortcut
 * hints. Base UI gives the keyboard model (arrows, Home/End, type-ahead,
 * Right/Left for submenus, Escape) and placement that stays in the window;
 * focus goes back where it was when the menu closes.
 */
import { createContext, use, useEffect, useRef, useState, type ComponentType, type ReactNode, type Ref } from "react";
import { Menu as M } from "@base-ui/react/menu";
import { Check, ChevronRight } from "@/ui/icons";
import { create } from "zustand";
import { cn } from "@/lib/utils";
import { formatKeys } from "../commands/keys";
import { isPhone } from "../lib/phone";

export type MenuItem = {
  label: string;
  icon?: ComponentType<{ size?: number }>;
  /** Shortcut in neutral form ("Mod+D"), shown formatted. */
  keys?: string;
  run?: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** A check item (menuitemcheckbox). */
  checked?: boolean;
  submenu?: MenuEntry[];
  title?: string;
  /** Pointed at or focused (true), or left (false): for live previews. */
  onHighlight?: (on: boolean) => void;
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

// `menu` stays on every popup: tests count open menus by it.
export const MENU_BOX = "rounded-lg bg-popover text-xs text-popover-foreground shadow-overlay";
const POPUP =
  `menu max-h-(--available-height) min-w-55 max-w-80 overflow-y-auto p-1 outline-none ${MENU_BOX} ` +
  "origin-(--transform-origin) transition-[opacity,scale] duration-100 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:opacity-0 motion-reduce:transition-none";
export const MENU_ITEM =
  "flex min-h-7 pointer-coarse:min-h-10 phone:min-h-9 w-full cursor-default items-center gap-2 rounded-md px-2 py-1 text-left whitespace-nowrap outline-none select-none " +
  "data-highlighted:bg-muted data-popup-open:bg-muted data-disabled:opacity-50";

/**
 * Does this menu have a column at the right end for checks? Yes when a check item has its own icon: the
 * icon stays at the left (every item has one) and the check goes at the right, where submenu arrows are.
 */
const TrailingChecks = createContext(false);
const trailingChecks = (items: MenuEntry[]) => items.some((e) => isItem(e) && e.checked !== undefined && !!e.icon);

/** Icon column, label, shortcut, and check or submenu arrow: the same columns in every row. */
function Row({ entry }: { entry: MenuItem }) {
  const Icon = entry.icon;
  const check = entry.checked !== undefined;
  const trailing = use(TrailingChecks);
  const checkRight = check && !!Icon;
  return (
    <>
      <span className={cn("grid w-4 flex-none place-items-center", entry.danger ? "text-current" : "text-muted-foreground")} aria-hidden>
        {Icon ? <Icon size={14} /> : check && entry.checked && <Check size={14} />}
      </span>
      <span className="min-w-0 flex-1 truncate">{entry.label}</span>
      {entry.keys && !isPhone() && (
        <span className="ml-4 flex-none text-2xs text-muted-foreground tabular-nums">{formatKeys(entry.keys)}</span>
      )}
      {(trailing || entry.submenu) && (
        <span className="grid w-3.5 flex-none place-items-center text-muted-foreground" aria-hidden>
          {entry.submenu ? <ChevronRight size={12} /> : checkRight && entry.checked && <Check size={14} className="text-foreground" />}
        </span>
      )}
    </>
  );
}

function Item({ entry }: { entry: MenuItem }) {
  const danger = entry.danger && "text-destructive-text data-highlighted:bg-destructive/10 dark:data-highlighted:bg-destructive/20";
  if (entry.submenu) {
    return (
      <M.SubmenuRoot>
        <M.SubmenuTrigger className={cn(MENU_ITEM, danger)} disabled={entry.disabled} title={entry.title} delay={120}>
          <Row entry={entry} />
        </M.SubmenuTrigger>
        <Popup label={entry.label} items={entry.submenu} side="inline-end" align="start" sideOffset={2} alignOffset={-4} />
      </M.SubmenuRoot>
    );
  }
  if (entry.checked !== undefined) {
    return (
      <M.CheckboxItem
        className={cn(MENU_ITEM, danger)}
        checked={entry.checked}
        closeOnClick
        disabled={entry.disabled}
        title={entry.title}
        onClick={entry.run}
      >
        <Row entry={entry} />
      </M.CheckboxItem>
    );
  }
  const hl = entry.onHighlight;
  return (
    <M.Item
      className={cn(MENU_ITEM, danger)}
      disabled={entry.disabled}
      title={entry.title}
      onClick={entry.run}
      onPointerEnter={hl && (() => hl(true))}
      onPointerLeave={hl && (() => hl(false))}
      onFocus={hl && (() => hl(true))}
      onBlur={hl && (() => hl(false))}
    >
      <Row entry={entry} />
    </M.Item>
  );
}

function Entry({ entry }: { entry: MenuEntry }) {
  if (entry === "separator") return <M.Separator className="mx-1 my-1 h-px bg-border" />;
  if (isItem(entry)) return <Item entry={entry} />;
  if ("note" in entry)
    return (
      <div role="presentation" className="max-w-65 px-2 py-1 whitespace-normal text-muted-foreground">
        {entry.note}
      </div>
    );
  return null;
}

/** The entries, with each heading and the items after it (up to a separator) as one labelled group. */
function Entries({ items }: { items: MenuEntry[] }) {
  const out: ReactNode[] = [];
  for (let i = 0; i < items.length; i++) {
    const e = items[i];
    if (typeof e === "object" && "heading" in e) {
      const group: MenuEntry[] = [];
      while (
        i + 1 < items.length &&
        items[i + 1] !== "separator" &&
        !(typeof items[i + 1] === "object" && "heading" in (items[i + 1] as object))
      )
        group.push(items[++i]);
      out.push(
        <M.Group key={i}>
          <M.GroupLabel className="px-2 pt-1.5 pb-0.5 text-2xs font-semibold text-muted-foreground">{e.heading}</M.GroupLabel>
          {group.map((g, j) => (
            <Entry key={j} entry={g} />
          ))}
        </M.Group>,
      );
    } else out.push(<Entry key={i} entry={e} />);
  }
  return out;
}

/**
 * Open menus render into one labelled region at the end of the page (not loose in <body>),
 * so all content sits in a landmark and screen readers can find an open menu by it.
 */
export function popupLayer(): HTMLElement {
  let el = document.getElementById("popup-layer");
  if (!el) {
    el = document.createElement("div");
    el.id = "popup-layer";
    el.setAttribute("role", "region");
    el.setAttribute("aria-label", "Menus");
    document.body.append(el);
  }
  return el;
}

/** The menus, lists and popovers that are open: a submenu after its menu. */
export const openMenus = () => [
  ...document.querySelectorAll<HTMLElement>("[data-open][role=menu], [data-open][role=listbox], [data-slot=popover-content][data-open]"),
];

/** Close the menu that's open, with its submenus (a phone's Back button). */
export function closeMenu() {
  const [open] = openMenus();
  if (!open) return;
  (open.contains(document.activeElement) ? document.activeElement! : open).dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
}

type PopupProps = {
  label: string;
  /** Where the menu renders (default: the shared layer at the end of the page). */
  container?: HTMLElement;
  /** At least as wide as the button that opened it (a field-like picker). */
  wide?: boolean;
  items: MenuEntry[];
  anchor?: M.Positioner.Props["anchor"];
  side?: M.Positioner.Props["side"];
  align?: M.Positioner.Props["align"];
  sideOffset?: number;
  alignOffset?: number;
  popupRef?: Ref<HTMLDivElement>;
  header?: MenuHeader;
};
/**
 * Controls above a menu's items, in the same box (the zoom menu's slider). Not part of the menu itself
 * (a menu holds only items) nor of its arrow-key order: a labelled group the pointer and Tab reach.
 */
export type MenuHeader = { label: string; content: ReactNode };
/** Beside a point or item: flip to the other side when there's no room, and slide up or down to fit. */
const BESIDE = { side: "flip", align: "shift", fallbackAxisSide: "none" } as const;

/** The container of the menu a submenu opens from, so it renders in the same place. */
const Layer = createContext<HTMLElement | undefined>(undefined);

function Popup({
  label,
  container,
  wide,
  items,
  anchor,
  side = "bottom",
  align = "start",
  sideOffset = 4,
  alignOffset = 0,
  popupRef,
  header,
}: PopupProps) {
  const beside = side === "inline-end";
  const where = container ?? use(Layer);
  return (
    <M.Portal container={where ?? popupLayer()}>
      <M.Positioner
        className="isolate z-100 outline-none"
        anchor={anchor}
        side={side}
        align={align}
        sideOffset={sideOffset}
        alignOffset={alignOffset}
        collisionPadding={8}
        collisionAvoidance={beside ? BESIDE : undefined}
      >
        {header ? (
          // The box holds the header and the menu; it fades and scales with the menu.
          <div
            className={cn(
              MENU_BOX,
              "flex max-h-(--available-height) min-w-60 flex-col origin-(--transform-origin) transition-[opacity,scale] duration-100 starting:scale-95 starting:opacity-0 has-data-ending-style:opacity-0 motion-reduce:transition-none",
            )}
          >
            <div role="group" aria-label={header.label} className="flex-none border-b p-1">
              {header.content}
            </div>
            <M.Popup
              ref={popupRef}
              className="menu min-h-0 overflow-y-auto p-1 outline-none"
              aria-label={label}
              onContextMenu={(e) => e.preventDefault()}
            >
              <TrailingChecks value={trailingChecks(items)}>
                <Entries items={items} />
              </TrailingChecks>
            </M.Popup>
          </div>
        ) : (
          <M.Popup
            ref={popupRef}
            className={cn(POPUP, wide && "min-w-(--anchor-width)")}
            aria-label={label}
            onContextMenu={(e) => e.preventDefault()}
          >
            <TrailingChecks value={trailingChecks(items)}>
              <Entries items={items} />
            </TrailingChecks>
          </M.Popup>
        )}
      </M.Positioner>
    </M.Portal>
  );
}

/** A button that opens a dropdown menu (click, Enter, Space or ArrowDown). `items` is read each time it opens. */
export function MenuButton({
  label,
  items,
  children,
  className,
  align = "start",
  side = "bottom",
  title,
  onClose,
  id,
  wide,
  header,
}: {
  label: string;
  items: () => MenuEntry[];
  /** Controls above the items (see MenuHeader). */
  header?: MenuHeader;
  id?: string;
  /** The menu is at least as wide as the button. */
  wide?: boolean;
  children: ReactNode;
  className?: string;
  align?: "start" | "center" | "end";
  /** Where the menu opens (the floating toolbar's open upward). */
  side?: "bottom" | "top";
  title?: string;
  /** The menu closed (to end a preview its items showed). */
  onClose?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<MenuEntry[]>([]);
  const trigger = useRef<HTMLButtonElement>(null);
  const [container, setContainer] = useState<HTMLElement>();
  return (
    <M.Root
      open={open}
      modal={false}
      onOpenChange={(next) => {
        if (next) {
          setList(items());
          // A modal dialog hides everything outside itself from screen readers, the shared layer
          // included: a menu opened from one renders beside it, in the dialog's own portal.
          setContainer(trigger.current?.closest<HTMLElement>("[role=dialog]")?.parentElement ?? undefined);
        } else onClose?.();
        setOpen(next);
      }}
    >
      <M.Trigger ref={trigger} id={id} className={className} aria-label={label} title={title ?? label}>
        {children}
      </M.Trigger>
      <Popup label={label} container={container} items={list} align={align} side={side} wide={wide} header={header} />
    </M.Root>
  );
}

/**
 * One menu of a menu bar (Base UI's Menubar around it gives the bar's keyboard model and opening the
 * next menu by pointing at it while one is open). `items` is read each time it opens.
 */
export function BarMenu({
  label,
  items,
  className,
  children,
  triggerRef,
  keyShortcut,
}: {
  label: string;
  items: () => MenuEntry[];
  className?: string;
  children?: ReactNode;
  triggerRef?: Ref<HTMLButtonElement>;
  /** Its access key, for assistive tech ("Alt+F"). */
  keyShortcut?: string;
}) {
  const [list, setList] = useState<MenuEntry[]>([]);
  return (
    <M.Root onOpenChange={(next) => next && setList(items())}>
      <M.Trigger ref={triggerRef} className={className} aria-keyshortcuts={keyShortcut}>
        {children ?? label}
      </M.Trigger>
      <Popup label={label} items={list} align="start" sideOffset={4} />
    </M.Root>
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

function ContextMenu({ menu }: { menu: NonNullable<ContextState> }) {
  const [open, setOpen] = useState(true);
  const popup = useRef<HTMLDivElement>(null);
  // A point to open at: Base UI places the menu against it and keeps it inside the window.
  const [anchor] = useState(() => ({
    getBoundingClientRect: () => DOMRect.fromRect({ x: menu.at.x, y: menu.at.y, width: 0, height: 0 }),
  }));
  // biome-ignore lint/correctness/useExhaustiveDependencies: each opening is a new menu (keyed), so once on mount
  useEffect(() => {
    if (!menu.keyboard) return;
    // From the keyboard the first item gets focus; from the mouse nothing looks picked until you point at one.
    const id = requestAnimationFrame(() =>
      popup.current?.querySelector<HTMLElement>("[role^=menuitem]:not([aria-disabled=true])")?.focus(),
    );
    return () => cancelAnimationFrame(id);
  }, []);
  return (
    <M.Root
      open={open}
      modal={false}
      onOpenChange={setOpen}
      onOpenChangeComplete={(o) => !o && useContext.setState((s) => (s.menu?.id === menu.id ? { menu: null } : s))}
    >
      <Popup label={menu.label} items={menu.items} anchor={anchor} side="inline-end" sideOffset={0} popupRef={popup} />
    </M.Root>
  );
}

export function ContextMenuHost() {
  const menu = useContext((s) => s.menu);
  return menu ? <ContextMenu key={menu.id} menu={menu} /> : null;
}
