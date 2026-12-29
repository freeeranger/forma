/**
 * Menus: the main menu, toolbar dropdowns and the right-click menu, on Base UI's Menu.
 * One entry list (from actions.ts `item()` or plain objects) renders items,
 * check items, submenus, group headings, notes, separators and shortcut
 * hints. Base UI gives the keyboard model (arrows, Home/End, type-ahead,
 * Right/Left for submenus, Escape) and placement that stays in the window;
 * focus goes back where it was when the menu closes.
 *
 * On a phone a menu is a sheet at the bottom edge (ui/bottom.tsx), with what it's about on top (`heading`); a
 * submenu opens inside it.
 */
import { createContext, use, useEffect, useRef, useState, type ComponentType, type ReactNode, type Ref } from "react";
import { Menu as M } from "@base-ui/react/menu";
import { Check, ChevronDown, ChevronRight } from "@/ui/icons";
import { create } from "zustand";
import { cn } from "@/lib/utils";
import { formatKeys } from "../commands/keys";
import { app } from "../lib/app";
import { watchHolds } from "../lib/hold";
import { isPhone, usePhone } from "../lib/phone";
import { AT_BOTTOM, BOTTOM_BOX, BOTTOM_LIST, BottomHead, DIM, usePulled } from "./bottom";

export type MenuItem = {
  label: string;
  icon?: ComponentType<{ size?: number }>;
  /** Shortcut in neutral form ("Mod+D"), shown formatted. */
  keys?: string;
  /** A word or two about it, at the end of its row. */
  hint?: string;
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
  "flex min-h-7 pointer-coarse:min-h-10 w-full cursor-default items-center gap-2 rounded-md px-2 py-1 text-left whitespace-nowrap outline-none select-none phone:gap-3 phone:rounded-lg phone:px-2.5 phone:pr-3 " +
  "data-highlighted:bg-muted data-popup-open:bg-muted data-disabled:opacity-50";

/**
 * Which columns a menu has. `checks`: at the right end, when a check item has its own icon: the icon stays at the
 * left (every item has one) and the check goes at the right, where submenu arrows are. On a phone it's always
 * there, and there's a column for `icons` only if most items have one.
 */
const Columns = createContext({ icons: true, checks: false });
function columnsOf(items: MenuEntry[], phone: boolean) {
  const all = items.filter(isItem);
  return phone
    ? { icons: all.filter((e) => !!e.icon).length * 2 > all.length, checks: all.some((e) => e.checked !== undefined) }
    : { icons: true, checks: all.some((e) => e.checked !== undefined && !!e.icon) };
}

/** Icon column, label, shortcut, and check or submenu arrow: the same columns in every row. */
function Row({ entry }: { entry: MenuItem }) {
  const Icon = entry.icon;
  const check = entry.checked !== undefined;
  const { icons, checks } = use(Columns);
  if (isPhone())
    return (
      <>
        {icons && (
          <span
            className={cn("grid w-5 flex-none place-items-center", entry.danger ? "text-current" : "text-muted-foreground")}
            aria-hidden
          >
            {Icon && <Icon size={20} />}
          </span>
        )}
        {/* "…" says a window opens, which nobody expects a phone to say. */}
        <span className="min-w-0 flex-1 truncate">{entry.label.replace(/…$/, "")}</span>
        {entry.hint && <span className="flex-none text-muted-foreground">{entry.hint}</span>}
        {entry.submenu ? (
          <ChevronDown
            size={16}
            className="flex-none text-muted-foreground transition-[rotate] duration-150 in-aria-expanded:rotate-180"
            aria-hidden
          />
        ) : (
          entry.checked && <Check size={18} className="flex-none text-primary-text" aria-hidden />
        )}
      </>
    );
  const checkRight = check && !!Icon;
  return (
    <>
      <span className={cn("grid w-4 flex-none place-items-center", entry.danger ? "text-current" : "text-muted-foreground")} aria-hidden>
        {Icon ? <Icon size={14} /> : check && entry.checked && <Check size={14} />}
      </span>
      <span className="min-w-0 flex-1 truncate">{entry.label}</span>
      {entry.hint && <span className="ml-4 flex-none text-muted-foreground">{entry.hint}</span>}
      {entry.keys && <span className="ml-4 flex-none text-2xs text-muted-foreground tabular-nums">{formatKeys(entry.keys)}</span>}
      {(checks || entry.submenu) && (
        <span className="grid w-3.5 flex-none place-items-center text-muted-foreground" aria-hidden>
          {entry.submenu ? <ChevronRight size={12} /> : checkRight && entry.checked && <Check size={14} className="text-foreground" />}
        </span>
      )}
    </>
  );
}

/**
 * A submenu on a phone: its items come under it, in the same sheet. Open already if one of them is the choice and its
 * own row doesn't say which.
 */
function Unfolds({ entry, items }: { entry: MenuItem; items: MenuEntry[] }) {
  const [open, setOpen] = useState(() => !entry.hint && items.some((e) => isItem(e) && e.checked));
  const tapped = useRef(false);
  const all = useRef<HTMLDivElement>(null);
  // At the end of the sheet they'd unfold below it, out of sight: the list goes up with them.
  useEffect(() => {
    if (!open || !tapped.current || !all.current) return;
    const el = all.current;
    const grows = new ResizeObserver(() => void el.scrollIntoView({ block: "nearest" }));
    grows.observe(el);
    return () => grows.disconnect();
  }, [open]);
  const toggle = () => {
    tapped.current = true;
    setOpen(!open);
  };
  return (
    <div ref={all} role="presentation" className="scroll-my-2">
      <M.Item className={MENU_ITEM} disabled={entry.disabled} closeOnClick={false} aria-expanded={open} onClick={toggle}>
        <Row entry={entry} />
      </M.Item>
      {open && (
        <div
          className="grid grid-rows-[1fr] transition-[grid-template-rows,opacity] duration-200 ease-out starting:grid-rows-[0fr] starting:opacity-0 motion-reduce:transition-none"
          role="presentation"
        >
          <div className="min-h-0 overflow-hidden pl-4" role="presentation">
            <Entries items={items} />
          </div>
        </div>
      )}
    </div>
  );
}

function Item({ entry }: { entry: MenuItem }) {
  const danger = entry.danger && "text-destructive-text data-highlighted:bg-destructive/10 dark:data-highlighted:bg-destructive/20";
  if (entry.submenu && isPhone()) return <Unfolds entry={entry} items={entry.submenu} />;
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
  if (entry === "separator") return <M.Separator className="mx-1 my-1 h-px bg-border phone:mx-2.5" />;
  if (isItem(entry)) return <Item entry={entry} />;
  if ("note" in entry)
    return (
      <div role="presentation" className="max-w-65 px-2 py-1 whitespace-normal text-muted-foreground phone:max-w-none phone:px-2.5">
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
          <M.GroupLabel className="px-2 pt-1.5 pb-0.5 text-2xs font-semibold text-muted-foreground phone:px-2.5 phone:pt-2.5 phone:pb-1 phone:text-xs phone:font-medium">
            {e.heading}
          </M.GroupLabel>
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

/** The menus, lists and popovers that are open (each has `data-popup`): a submenu after its menu. */
export const openMenus = () => [...document.querySelectorAll<HTMLElement>("[data-popup][data-open]")];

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
  /** What the menu is about, on top of it on a phone, where it doesn't open beside that. */
  heading?: ReactNode;
  /** Where the focus goes when it closes; true: back to where it was. */
  finalFocus?: M.Popup.Props["finalFocus"];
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
  heading,
  finalFocus,
}: PopupProps) {
  const beside = side === "inline-end";
  const where = container ?? use(Layer);
  const phone = usePhone();
  const pulled = usePulled(phone);
  if (phone)
    return (
      <M.Portal container={where ?? popupLayer()}>
        <M.Backdrop {...DIM} />
        <M.Positioner className={cn("isolate z-100 outline-none", AT_BOTTOM)} anchor={anchor} side={side} align={align}>
          <M.Popup
            ref={pulled}
            data-popup
            className={cn("menu outline-none", MENU_BOX, BOTTOM_BOX)}
            aria-label={label}
            finalFocus={finalFocus}
            onContextMenu={(e) => e.preventDefault()}
          >
            <BottomHead>{heading}</BottomHead>
            {header && (
              <div role="group" aria-label={header.label} className="flex-none px-2.5 pb-1">
                {header.content}
              </div>
            )}
            <div className={BOTTOM_LIST} role="presentation">
              <Columns value={columnsOf(items, true)}>
                <Entries items={items} />
              </Columns>
            </div>
          </M.Popup>
        </M.Positioner>
      </M.Portal>
    );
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
              data-popup
              className="menu min-h-0 overflow-y-auto p-1 outline-none"
              aria-label={label}
              finalFocus={finalFocus}
              onContextMenu={(e) => e.preventDefault()}
            >
              <Columns value={columnsOf(items, false)}>
                <Entries items={items} />
              </Columns>
            </M.Popup>
          </div>
        ) : (
          <M.Popup
            ref={popupRef}
            data-popup
            className={cn(POPUP, wide && "min-w-(--anchor-width)")}
            aria-label={label}
            finalFocus={finalFocus}
            onContextMenu={(e) => e.preventDefault()}
          >
            <Columns value={columnsOf(items, false)}>
              <Entries items={items} />
            </Columns>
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
  heading,
  finalFocus,
}: {
  label: string;
  items: () => MenuEntry[];
  /** What the menu is about: its title on a phone. */
  heading?: ReactNode;
  finalFocus?: PopupProps["finalFocus"];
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
      <Popup
        label={label}
        container={container}
        items={list}
        align={align}
        side={side}
        wide={wide}
        header={header}
        heading={heading}
        finalFocus={finalFocus}
      />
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

type ContextState = {
  at: { x: number; y: number };
  items: MenuEntry[];
  label: string;
  heading: ReactNode;
  id: number;
  keyboard: boolean;
} | null;
let opened = 0;
const useContext = create<{ menu: ContextState }>(() => ({ menu: null }));

/** The finger was down long enough, and it's still there: lifting it isn't a tap on what came up under it. */
function held() {
  app?.tick();
  const lift = (e: TouchEvent) => {
    done();
    if (e.cancelable) e.preventDefault();
  };
  const done = () => {
    removeEventListener("touchend", lift, true);
    removeEventListener("touchstart", done, true);
  };
  addEventListener("touchend", lift, true);
  addEventListener("touchstart", done, true);
}

/**
 * `keyboard`: opened with Shift+F10 or the Menu key, so the first item gets focus. `heading`: what it's about, for a
 * phone (where a long press opens it, as a sheet).
 */
export function openContextMenu(
  at: { x: number; y: number },
  items: MenuEntry[],
  label = "Context menu",
  keyboard = false,
  heading: ReactNode = null,
) {
  const list = tidy(items);
  if (!list.length) return;
  if (!keyboard && isPhone()) held();
  useContext.setState({ menu: { at, items: list, label, heading, id: opened++, keyboard } });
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
      <Popup
        label={menu.label}
        heading={menu.heading}
        items={menu.items}
        anchor={anchor}
        side="inline-end"
        sideOffset={0}
        popupRef={popup}
      />
    </M.Root>
  );
}

export function ContextMenuHost() {
  const menu = useContext((s) => s.menu);
  useEffect(watchHolds, []);
  return menu ? <ContextMenu key={menu.id} menu={menu} /> : null;
}
