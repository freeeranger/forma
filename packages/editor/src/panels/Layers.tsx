/**
 * The layers tree of the current page: selection, rename, hide/lock, drag to reorder or nest (the ARIA tree pattern for keys).
 * A long tree (big designs have thousands of rows) renders only the rows in view, plus the one holding focus.
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import {
  ChevronDown,
  ChevronRight,
  Circle,
  Minus,
  MoveUpRight,
  PenTool,
  Star,
  Triangle,
  Component,
  Diamond,
  DragHandle,
  Shapes,
  Eye,
  EyeOff,
  Frame,
  Image,
  Lock,
  Square,
  Spline,
  Type,
  Unlock,
  Columns3,
  Heading,
  LayoutGrid,
  Link,
  List,
  ListOrdered,
  RectangleHorizontal,
  Rows3,
  TextCursorInput,
  Video,
  Search,
  X,
  type IconComponent,
} from "@/ui/icons";
import { create } from "zustand";
import { withKeys } from "../commands/keys";
import {
  attrsOf,
  getNode,
  instanceMain,
  isComponent,
  isComponentSet,
  isFrame,
  parentOf,
  setAttributes,
  styleOf,
  textContent,
  isBoard,
} from "@forma/core";
import { toggleAttr } from "../commands/editing";
import { Blend, Contrast, SquaresExclude, SquaresIntersect, SquaresSubtract, SquaresUnite } from "@/ui/icons";
import { isMaskLayer } from "../commands/shapes";
import { currentFrames } from "../state/page";
import { doc, LOCAL, undoManager } from "../state/doc";
import { selectionMenu, selectionName } from "../commands/contextMenus";
import { canEdit, useEditor } from "../state/store";
import { openContextMenu } from "../ui/Menu";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { cn } from "@/lib/utils";
import { elementChildren, hasAttr, isTextLayer, tagOf, topLevelOnly } from "../canvas/selection";
import { useChanges } from "../state/changes";
import { type Drop, grabLayer, moveLayers, zoneAt } from "./layerDrag";
import { isPhone } from "../lib/phone";

const DRAG_TYPE = "application/x-design-layers";

/**
 * The tree's view, kept across mounts (switching tabs or closing the rail's flyout doesn't
 * collapse the tree): layers opened or closed by hand (against the default), and the search.
 */
export const useLayerView = create<{ toggled: Set<string>; searching: boolean; query: string }>(() => ({
  toggled: new Set(),
  searching: false,
  query: "",
}));

/** Alt+L: every layer closed, frames included. */
export function collapseAllLayers() {
  useLayerView.setState({ toggled: new Set(currentFrames()) });
}

/** Show the layer search and put the cursor in it. */
export function focusLayerSearch() {
  const st = useEditor.getState();
  st.set({ leftTab: "layers", panels: { ...st.panels, left: true } });
  useLayerView.setState({ searching: true });
  requestAnimationFrame(() => document.querySelector<HTMLInputElement>(".layer-search input")?.focus());
}

/** What a row shows as its name (and what search looks in). */
function labelOf(id: string): string {
  const n = getNode(doc, id);
  const name = n ? attrsOf(n)?.get("data-name") : undefined;
  return name ?? (isTextLayer(id) ? textContent(doc, id, 40) || tagOf(id) : tagOf(id));
}
/** Indent per tree level, in px. */
const INDENT = 14;
const PHONE_INDENT = 18;
/** Above this many visible rows, only the rows in view are rendered. */
const VIRTUAL_ROWS = 250;
/** Rows rendered beyond the scrolled view, above and below. */
const OVERSCAN = 12;

function iconFor(id: string) {
  if (isComponent(doc, id)) return Component;
  if (isComponentSet(doc, id)) return Shapes;
  if (instanceMain(doc, id) !== undefined) return Diamond;
  if (isBoard(getNode(doc, id))) return Frame;
  const tag = tagOf(id);
  if (tag === "video") return Video;
  if (tag === "img" || tag === "picture") return Image;
  if (tag === "svg") return Spline;
  const shape = attrsOf(getNode(doc, id)!)?.get("data-shape");
  if (shape === "boolean") {
    const op = attrsOf(getNode(doc, id)!)?.get("data-op");
    return op === "subtract" ? SquaresSubtract : op === "intersect" ? SquaresIntersect : op === "exclude" ? SquaresExclude : SquaresUnite;
  }
  if (attrsOf(getNode(doc, id)!)?.has("data-mask")) return Blend;
  if (isMaskLayer(id)) return Contrast;
  if (shape === "ellipse") return Circle;
  if (shape === "polygon") return Triangle;
  if (shape === "star") return Star;
  if (shape === "vector") return PenTool;
  if (shape === "line") return attrsOf(getNode(doc, id)!)?.get("data-heads") ? MoveUpRight : Minus;
  if (TAG_ICONS[tag]) return TAG_ICONS[tag];
  if (isTextLayer(id)) return Type;
  // Containers show their layout, like Figma's auto layout frames.
  const style = styleOf(getNode(doc, id)!);
  const display = style?.get("display") ?? "";
  if (display.endsWith("grid")) return LayoutGrid;
  if (display.endsWith("flex")) return (style?.get("flex-direction") ?? "row").startsWith("column") ? Rows3 : Columns3;
  return Square;
}

/** Elements whose tag says more than "text" or "box": the icon shows it, so the row doesn't need the tag. */
const TAG_ICONS: Record<string, IconComponent> = {
  h1: Heading,
  h2: Heading,
  h3: Heading,
  h4: Heading,
  h5: Heading,
  h6: Heading,
  a: Link,
  button: RectangleHorizontal,
  input: TextCursorInput,
  textarea: TextCursorInput,
  select: TextCursorInput,
  ul: List,
  ol: ListOrdered,
};

type Ctx = {
  /** Visible rows top to bottom (for Shift-click ranges). */
  visible: () => string[];
  open: (id: string, depth: number) => boolean;
  toggle: (id: string) => void;
  drop: Drop | null;
  setDrop: (d: Drop | null) => void;
  /** On a phone: a finger takes a row by its handle. */
  grab?: (e: ReactPointerEvent, id: string) => void;
  /** What it took: the rows wait, faint, where they were. */
  held: string[];
  dragging: MutableRefObject<string[]>;
  anchor: MutableRefObject<string | null>;
  /** The row that takes Tab focus (one tab stop for the whole tree). */
  focusRow: string | null;
  /** Only some rows are rendered: the panel scrolls the selection into view, not each row. */
  virtual: boolean;
  /** While searching: rows shown only for where the matches are (dimmed). */
  context: Set<string>;
  /** Picking a layer does this instead of selecting it (a phone's sheet). */
  onPick?: (id: string) => void;
};

function LayerRow({ id, depth, ctx, top }: { id: string; depth: number; ctx: Ctx; top?: number }) {
  const selected = useEditor((s) => s.selection.includes(id));
  const hover = useEditor((s) => s.hover === id);
  const [renaming, setRenaming] = useState(false);
  const renameRequested = useEditor((s) => s.renaming === id);
  const row = useRef<HTMLDivElement>(null);
  // Its own styles: the icon follows auto layout.
  useChanges([`layer:${id}`]);
  const n = getNode(doc, id);

  // biome-ignore lint/correctness/useExhaustiveDependencies: scrolls a row into view when it becomes selected
  useEffect(() => {
    if (selected && !ctx.virtual) row.current?.scrollIntoView({ block: "nearest" });
  }, [selected]); // eslint-disable-line react-hooks/exhaustive-deps
  // "Rename" from a menu or F2 on the canvas.
  useEffect(() => {
    if (!renameRequested) return;
    useEditor.getState().set({ renaming: null });
    setRenaming(true);
  }, [renameRequested]);

  if (n?.get("type") !== "element") return null;
  const frame = isBoard(n);
  const kids = elementChildren(id);
  const open = kids.length > 0 && ctx.open(id, depth);
  const name = attrsOf(n)?.get("data-name");
  const hidden = hasAttr(id, "hidden");
  const locked = hasAttr(id, "data-locked");
  const label = labelOf(id);
  const Icon = iconFor(id);
  const dropHere = ctx.drop?.id === id ? ctx.drop.zone : null;
  const editable = canEdit();
  const kind = isComponent(doc, id) || isComponentSet(doc, id) ? "component" : instanceMain(doc, id) !== undefined ? "instance" : null;

  const onClick = (e: ReactMouseEvent) => {
    if (ctx.onPick) return ctx.onPick(id);
    const st = useEditor.getState();
    if (e.metaKey || e.ctrlKey) {
      st.select(selected ? st.selection.filter((s) => s !== id) : [...st.selection, id]);
    } else if (e.shiftKey && ctx.anchor.current && ctx.visible().includes(ctx.anchor.current)) {
      const order = ctx.visible();
      const a = order.indexOf(ctx.anchor.current);
      const b = order.indexOf(id);
      st.select(order.slice(Math.min(a, b), Math.max(a, b) + 1));
      return;
    } else st.select(id);
    ctx.anchor.current = id;
  };

  const onDragStart = (e: DragEvent) => {
    const st = useEditor.getState();
    const ids = selected ? topLevelOnly(st.selection) : [id];
    ctx.dragging.current = ids;
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(ids));
    e.dataTransfer.effectAllowed = "move";
  };

  const zone = (e: DragEvent) => zoneAt(id, row.current!.getBoundingClientRect(), e.clientY, ctx.dragging.current);

  const onDragOver = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
    const at = zone(e);
    if (!at) return;
    e.preventDefault();
    if (ctx.drop?.id !== id || ctx.drop.zone !== at) ctx.setDrop({ id, zone: at });
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    const at = zone(e);
    const ids = ctx.dragging.current;
    ctx.setDrop(null);
    ctx.dragging.current = [];
    if (at) moveLayers(ids, { id, zone: at });
  };

  const commitRename = (value: string) => {
    setRenaming(false);
    requestAnimationFrame(() => row.current?.focus({ preventScroll: true }));
    const v = value.trim();
    if (v === (name ?? "")) return;
    setAttributes(doc, id, { "data-name": v || null }, LOCAL);
    undoManager.stopCapturing();
  };

  const step = isPhone() ? PHONE_INDENT : INDENT;
  const indent = 6 + depth * step;

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the tree takes the keys (arrows, Enter, F2) for the focused row
    <div
      ref={row}
      role="treeitem"
      data-id={id}
      tabIndex={ctx.focusRow === id ? 0 : -1}
      aria-label={`${label}${name && !frame ? ` ${tagOf(id)}` : ""}${hidden ? ", hidden" : ""}${locked ? ", locked" : ""}`}
      aria-level={depth + 1}
      aria-selected={selected}
      aria-expanded={kids.length ? open : undefined}
      className={cn(
        "layer-row group/row relative flex h-7 phone:h-9 phone:gap-1.5 phone:text-sm cursor-pointer items-center gap-1 rounded-md pr-1 whitespace-nowrap outline-hidden",
        "focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
        frame && "is-frame font-semibold",
        kind === "component" && "is-component text-component",
        kind === "instance" && "is-instance text-component",
        selected ? "is-selected bg-primary-soft" : hover ? "is-hover bg-muted" : "hover:bg-muted",
        // Contiguous selected rows read as one block.
        "[.is-selected+&.is-selected]:rounded-t-none [&.is-selected:has(+.is-selected)]:rounded-b-none",
        hidden && "is-hidden",
        ctx.held.includes(id) && "opacity-35",
        // Drop targets: a line where the layers land (starting at the row's indent), or a ring to nest inside.
        dropHere === "before" &&
          "before:pointer-events-none before:absolute before:right-2 before:left-(--indent) before:-top-px before:h-0.5 before:rounded-full before:bg-primary",
        dropHere === "after" &&
          "after:pointer-events-none after:absolute after:right-2 after:left-(--indent) after:-bottom-px after:h-0.5 after:rounded-full after:bg-primary",
        dropHere === "inside" && "ring-2 ring-primary ring-inset",
      )}
      style={
        {
          paddingLeft: indent,
          "--indent": `${indent + 16}px`,
          ...(top !== undefined && { position: "absolute", top, left: 0, right: 0 }),
        } as CSSProperties
      }
      // On a phone a long press is the menu.
      data-hold
      draggable={editable && !renaming && !isPhone()}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={() => ctx.drop?.id === id && ctx.setDrop(null)}
      onDrop={onDrop}
      onDragEnd={() => {
        ctx.setDrop(null);
        ctx.dragging.current = [];
      }}
      onClick={onClick}
      onDoubleClick={(e) => {
        if (editable && !(e.target as HTMLElement).closest("button, input")) setRenaming(true);
      }}
      onContextMenu={(e) => {
        if (renaming) return;
        e.preventDefault();
        if (ctx.held.length) return;
        const st = useEditor.getState();
        if (!st.selection.includes(id)) st.select(id);
        const r = e.currentTarget.getBoundingClientRect();
        const keyboard = !e.clientX && !e.clientY;
        openContextMenu(
          keyboard ? { x: r.left + 32, y: r.bottom } : { x: e.clientX, y: e.clientY },
          selectionMenu(),
          `Layer ${label}`,
          keyboard,
          selectionName(),
        );
      }}
      onMouseEnter={() => useEditor.getState().setHover(id)}
      onMouseLeave={() => useEditor.getState().setHover(null)}
    >
      {depth > 0 && (
        // Indent guides, shown while the pointer is over the tree.
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 opacity-0 transition-opacity group-hover/tree:opacity-100 motion-reduce:transition-none"
          style={{
            left: 14,
            width: depth * step,
            backgroundImage: "linear-gradient(to right, var(--color-border) 1px, transparent 1px)",
            backgroundSize: `${step}px 100%`,
          }}
        />
      )}
      <button
        type="button"
        className={cn(
          "grid size-4 flex-none place-items-center rounded-sm text-muted-foreground outline-hidden hover:text-foreground",
          "phone:relative phone:before:absolute phone:before:-inset-y-2.5 phone:before:-right-2 phone:before:-left-3",
          "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring",
          !kids.length && "pointer-events-none",
        )}
        aria-label={open ? "Collapse" : "Expand"}
        tabIndex={kids.length ? 0 : -1}
        onClick={(e) => {
          e.stopPropagation();
          ctx.toggle(id);
        }}
      >
        {kids.length ? open ? <ChevronDown className="size-3 phone:size-3.5" /> : <ChevronRight className="size-3 phone:size-3.5" /> : null}
      </button>
      <Icon
        aria-hidden
        className={cn("size-3.5 flex-none phone:size-4", kind ? "text-component" : "text-muted-foreground", hidden && "opacity-50")}
      />
      {renaming ? (
        <Input
          className="layer-rename h-6 flex-1 border-ring bg-background px-1.5 font-normal"
          autoFocus
          defaultValue={name ?? ""}
          placeholder={tagOf(id)}
          aria-label="Layer name"
          onFocus={(e) => e.currentTarget.select()}
          onClick={(e) => e.stopPropagation()}
          onBlur={(e) => commitRename(e.currentTarget.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") commitRename(e.currentTarget.value);
            if (e.key === "Escape") setRenaming(false);
          }}
        />
      ) : (
        <span
          className={cn("layer-name min-w-0 truncate", hidden && "opacity-50", ctx.context.has(id) && "text-muted-foreground")}
          title={frame ? undefined : `<${tagOf(id)}>`}
        >
          {label}
        </span>
      )}
      {editable && !renaming && (
        <span className={cn("ml-auto gap-px pl-1", hidden || locked ? "flex" : "hidden group-hover/row:flex focus-within:flex")}>
          <Button
            variant="ghost"
            size="icon-xs"
            className={cn(
              "hover:bg-foreground/8 phone:size-8 phone:[&_svg]:size-3.5",
              locked ? "text-foreground" : "text-muted-foreground",
            )}
            aria-label={locked ? "Unlock" : "Lock"}
            title={withKeys(locked ? "Unlock" : "Lock", "Mod+Shift+L")}
            onClick={(e) => {
              e.stopPropagation();
              toggleAttr([id], "data-locked");
            }}
          >
            {locked ? <Lock className="size-3" /> : <Unlock className="size-3" />}
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            className={cn(
              "hover:bg-foreground/8 phone:size-8 phone:[&_svg]:size-3.5",
              hidden ? "text-foreground" : "text-muted-foreground",
            )}
            aria-label={hidden ? "Show" : "Hide"}
            title={withKeys(hidden ? "Show" : "Hide", "Mod+Shift+H")}
            onClick={(e) => {
              e.stopPropagation();
              toggleAttr([id], "hidden");
            }}
          >
            {hidden ? <EyeOff className="size-3" /> : <Eye className="size-3" />}
          </Button>
        </span>
      )}
      {ctx.grab && editable && !renaming && (
        // For a finger only: the row's menu has Bring to front and the like. (`data-keep-finger`: neither the sheet nor
        // the long press takes it.)
        <span
          aria-hidden
          data-keep-finger
          className={cn(
            "layer-handle -mr-1 grid h-full w-9 flex-none touch-none place-items-center text-muted-foreground/70 select-none",
            !hidden && !locked && "ml-auto",
          )}
          onPointerDown={(e) => ctx.grab?.(e, id)}
          onClick={(e) => e.stopPropagation()}
        >
          <DragHandle className="size-4" />
        </span>
      )}
    </div>
  );
}

export function LayersPanel({ onPick }: { onPick?: (id: string) => void }) {
  useChanges(["structure"]);
  const selection = useEditor((s) => s.selection);
  const { toggled, searching, query } = useLayerView();
  const setToggled = (fn: (prev: Set<string>) => Set<string>) => useLayerView.setState((s) => ({ toggled: fn(s.toggled) }));
  const [drop, setDrop] = useState<Drop | null>(null);
  const [held, setHeld] = useState<string[]>([]);
  const dragging = useRef<string[]>([]);
  const anchor = useRef<string | null>(null);
  const frames = currentFrames();

  // Frames start open, deeper layers closed; the selection's ancestors are always open
  // (found once, not per row: a marquee can select hundreds of layers).
  const openForSelection = new Set<string>();
  for (const s of selection) {
    for (let n = getNode(doc, s), p = n && parentOf(n); n && p && !isFrame(n); n = getNode(doc, p), p = n && parentOf(n)) {
      if (openForSelection.has(p)) break;
      openForSelection.add(p);
    }
  }
  // Searching: the layers whose name (or text) matches, with the layers around them (open, for where they are).
  const q = query.trim().toLowerCase();
  const found = q ? new Set<string>() : null;
  const around = new Set<string>();
  if (found) {
    const look = (id: string): boolean => {
      // The name, and a text layer's text.
      let hit = labelOf(id).toLowerCase().includes(q) || (isTextLayer(id) && textContent(doc, id, 400).toLowerCase().includes(q));
      if (hit) found.add(id);
      for (const c of elementChildren(id)) if (look(c)) hit = true;
      if (hit && !found.has(id)) around.add(id);
      return hit;
    };
    for (const f of frames) look(f);
  }
  const open = (id: string, depth: number) => (found ? around.has(id) : (depth === 0) !== toggled.has(id) || openForSelection.has(id));
  const tree = useRef<HTMLDivElement>(null);
  /** Visible rows top to bottom, with their depth. */
  const flat: { id: string; depth: number }[] = [];
  const walk = (id: string, depth: number) => {
    if (found && !found.has(id) && !around.has(id)) return;
    flat.push({ id, depth });
    if (open(id, depth)) for (const c of elementChildren(id)) walk(c, depth + 1);
  };
  frames.forEach((f) => {
    walk(f, 0);
  });
  const rows = flat.map((r) => r.id);
  const visible = () => rows;
  const selected = new Set(selection);
  const focusRow = rows.find((r) => selected.has(r)) ?? rows[0] ?? null;
  const virtual = rows.length > VIRTUAL_ROWS;
  const view = useVirtualRows(tree, virtual, rows.length);
  const depthOf = (id: string) => {
    let d = 0;
    for (let n = getNode(doc, id); n && !isFrame(n); n = getNode(doc, parentOf(n) ?? "")) d++;
    return d;
  };
  /** Move focus to a row now (so a fast next key lands there), or after the render that shows it. */
  const focusId = (id: string) => {
    const find = () => tree.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
    const el = find();
    if (el) return el.focus();
    view.reveal(rows.indexOf(id));
    let tries = 0;
    const retry = () => {
      const found = find();
      if (found) found.focus();
      else if (tries++ < 5) requestAnimationFrame(retry);
    };
    requestAnimationFrame(retry);
  };

  // A long tree scrolls the selection into view itself (its rows may not be rendered); so does a rename request.
  const renaming = useEditor((s) => s.renaming);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reveals the selection when it changes
  useEffect(() => {
    if (!virtual) return;
    const target = renaming ?? selection[selection.length - 1];
    if (target) view.reveal(rows.indexOf(target));
  }, [selection, renaming]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Arrow keys walk the tree (the ARIA tree pattern); Shift extends the selection. */
  const onKeyDown = (e: KeyboardEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[role=treeitem]");
    if (!el || (e.target as HTMLElement).closest("input, button")) return;
    const id = el.dataset.id!;
    const st = useEditor.getState();
    const i = rows.indexOf(id);
    const go = (next: string | undefined, extend = false) => {
      if (!next) return;
      st.select(extend ? [...st.selection.filter((s) => s !== next), next] : next);
      focusId(next);
    };
    const kids = elementChildren(id);
    const isOpen = kids.length > 0 && open(id, depthOf(id));
    switch (e.key) {
      case "ArrowDown":
        go(rows[i + 1], e.shiftKey);
        break;
      case "ArrowUp":
        go(rows[i - 1], e.shiftKey);
        break;
      case "Home":
        go(rows[0]);
        break;
      case "End":
        go(rows[rows.length - 1]);
        break;
      case "ArrowRight":
        if (kids.length && !isOpen) ctx.toggle(id);
        else if (isOpen) go(kids[0]);
        break;
      case "ArrowLeft": {
        if (isOpen) ctx.toggle(id);
        else if (!isFrame(getNode(doc, id))) go(parentOf(getNode(doc, id)!) ?? undefined);
        break;
      }
      case "F2":
      case "Enter":
        if (canEdit()) st.set({ renaming: id });
        break;
      case "F10":
      case "ContextMenu": {
        if (e.key === "F10" && !e.shiftKey) return;
        // Firefox and Safari send no contextmenu event for these keys.
        if (!st.selection.includes(id)) st.select(id);
        const r = el.getBoundingClientRect();
        openContextMenu({ x: r.left + 32, y: r.bottom }, selectionMenu(), "Layer menu", true);
        break;
      }
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  const ctx: Ctx = {
    focusRow,
    virtual,
    visible,
    open,
    toggle: (id) =>
      setToggled((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    drop,
    setDrop,
    held,
    grab:
      isPhone() && !found
        ? (e, id) => {
            const handle = e.currentTarget as HTMLElement;
            const row = handle.closest<HTMLElement>(".layer-row");
            if (!row || !tree.current || held.length || !e.isPrimary) return;
            grabLayer(e, tree.current, row, handle, selected.has(id) ? topLevelOnly(selection) : [id], (ids, to) => {
              setHeld(ids);
              setDrop(to);
            });
          }
        : undefined,
    dragging,
    anchor,
    context: around,
    onPick,
  };

  const closeSearch = () => {
    useLayerView.setState({ searching: false, query: "" });
    tree.current?.querySelector<HTMLElement>("[role=treeitem][tabindex='0']")?.focus();
  };

  return (
    <>
      {searching && (
        <div className="layer-search sticky top-0 z-1 bg-background px-1.5 pt-1.5 pb-0.5">
          <div className="flex h-7 phone:h-9 items-center gap-1.5 rounded-md bg-muted px-2 phone:pr-0 has-focus-visible:outline-2 has-focus-visible:outline-solid has-focus-visible:-outline-offset-1 has-focus-visible:outline-ring">
            <Search className="size-3.5 flex-none text-muted-foreground" aria-hidden />
            <input
              className="h-full min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
              placeholder="Search layers"
              aria-label="Search layers"
              value={query}
              onChange={(e) => useLayerView.setState({ query: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  closeSearch();
                }
                if (e.key === "ArrowDown" || e.key === "Enter") {
                  // Into the results: the first match.
                  const first = flat.find((r) => found?.has(r.id))?.id ?? flat[0]?.id;
                  if (!first) return;
                  e.preventDefault();
                  useEditor.getState().select(first);
                  focusId(first);
                }
              }}
            />
            <button
              type="button"
              className="grid size-4 flex-none place-items-center rounded-xs text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring phone:size-9"
              aria-label="Close search"
              title="Close search (Esc)"
              onClick={closeSearch}
            >
              <X className="size-3" />
            </button>
          </div>
        </div>
      )}
      <div
        className="group/tree px-1.5 pt-1 pb-3 text-xs"
        role="tree"
        aria-label="Layers"
        aria-multiselectable
        ref={tree}
        onKeyDown={onKeyDown}
      >
        {frames.length === 0 && <p className="px-1.5 py-1 text-muted-foreground">No frames on this page yet.</p>}
        {found && frames.length > 0 && flat.length === 0 && (
          <p className="px-1.5 py-1 text-muted-foreground">No layers match “{query.trim()}”.</p>
        )}
        {virtual ? (
          <div className="relative" style={{ height: rows.length * view.rowHeight }}>
            {flat.map((r, i) =>
              (i >= view.start && i < view.end) || r.id === focusRow || r.id === renaming ? (
                <LayerRow key={r.id} id={r.id} depth={r.depth} ctx={ctx} top={i * view.rowHeight} />
              ) : null,
            )}
          </div>
        ) : (
          flat.map((r) => <LayerRow key={r.id} id={r.id} depth={r.depth} ctx={ctx} />)
        )}
      </div>
    </>
  );
}

/** The panel that scrolls the tree (the tab panel, or the rail's flyout), also while everything fits. */
function panelOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) if (/(auto|scroll)/.test(getComputedStyle(p).overflowY)) return p;
  return null;
}

/**
 * Which rows of a long tree to render: those in the scrolled view plus some overscan.
 * `reveal` scrolls a row into view (like scrollIntoView with block: "nearest").
 */
function useVirtualRows(tree: RefObject<HTMLDivElement | null>, on: boolean, count: number) {
  const [range, setRange] = useState({ start: 0, end: 60 });
  const rowHeight = useRef(28);
  const scroller = useRef<HTMLElement | null>(null);
  /** Where the rows start inside the scroller's content. */
  const offset = () => {
    const sc = scroller.current!;
    const list = tree.current!.lastElementChild as HTMLElement;
    return list.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop;
  };
  const update = () => {
    const sc = scroller.current;
    if (!sc || !tree.current) return;
    const row = tree.current.querySelector<HTMLElement>(".layer-row");
    if (row?.offsetHeight) rowHeight.current = row.offsetHeight;
    const h = rowHeight.current;
    const top = sc.scrollTop - offset();
    const start = Math.max(0, Math.floor(top / h) - OVERSCAN);
    const end = Math.min(count, Math.ceil((top + sc.clientHeight) / h) + OVERSCAN);
    setRange((r) => (r.start === start && r.end === end ? r : { start, end }));
  };
  const updateRef = useRef(update);
  updateRef.current = update;

  useLayoutEffect(() => {
    if (!on || !tree.current) return;
    const sc = panelOf(tree.current);
    scroller.current = sc;
    if (!sc) return;
    let frame = 0;
    const onScroll = () => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          updateRef.current();
        });
    };
    updateRef.current();
    sc.addEventListener("scroll", onScroll, { passive: true });
    const ro = new ResizeObserver(onScroll);
    ro.observe(sc);
    return () => {
      cancelAnimationFrame(frame);
      sc.removeEventListener("scroll", onScroll);
      ro.disconnect();
    };
  }, [on, tree]);
  // The row count changed (expanding, collapsing, edits): the range may need to grow.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measures when the number of rows changes
  useLayoutEffect(() => {
    if (on) updateRef.current();
  }, [on, count]);

  const reveal = (index: number) => {
    const sc = scroller.current;
    if (!on || !sc || index < 0) return;
    const h = rowHeight.current;
    const top = offset() + index * h;
    if (top < sc.scrollTop) sc.scrollTop = top;
    else if (top + h > sc.scrollTop + sc.clientHeight) sc.scrollTop = top + h - sc.clientHeight;
    updateRef.current();
  };
  return { ...range, rowHeight: rowHeight.current, reveal };
}
