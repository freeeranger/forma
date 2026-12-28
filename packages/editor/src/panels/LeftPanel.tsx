/**
 * Left side: the design's pages, then Layers / Assets / Variables. Docked as a
 * panel, or collapsed to a narrow rail (`LeftRail`) whose icons open the same
 * content as a flyout over the canvas.
 */
import { textScale, useFonts } from "@/lib/fonts";
import { useEffect, useId, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Layers,
  MoreVertical,
  PanelLeft,
  Pin,
  Plus,
  Search,
  Shapes,
  SwatchBook,
  Trash2,
  X,
} from "@/ui/icons";
import { createPage, deletePage, framesOnPage, listPages, movePage, renamePage } from "@forma/core";
import { cn } from "@/lib/utils";
import { doc, LOCAL, undoManager } from "../state/doc";
import { goToPage } from "../state/page";
import { pageMenu } from "../commands/contextMenus";
import { confirmDialog, promptDialog } from "../dialogs/ask";
import { withKeys } from "../commands/keys";
import { canEdit, setPanels, useEditor, type LeftTab } from "../state/store";
import { Button, buttonVariants } from "../ui/button";
import { Input } from "../ui/input";
import { MenuButton, openContextMenu } from "../ui/Menu";
import { PanelTabs } from "../ui/Tabs";
import { AssetsPanel } from "./assets/AssetsPanel";
import { focusLayerSearch, LayersPanel, useLayerView } from "./Layers";
import { VariablesPanel } from "./VariablesPanel";
import { useChanges } from "../state/changes";
import { FileHeader, RailMenu } from "../app/FileMenu";
import { ownTitleBar } from "../lib/desktop";
import { isPhone, usePhone } from "../lib/phone";

const PAGE_TYPE = "application/x-design-page";

function run(fn: () => void) {
  try {
    fn();
    undoManager.stopCapturing();
  } catch (e) {
    useEditor.getState().notify((e as Error).message);
  }
}

function PageRow({ id, name, index, onGo }: { id: string; name: string; index: number; onGo?: () => void }) {
  const current = useEditor((s) => s.page === id);
  const [renaming, setRenaming] = useState(false);
  const [drop, setDrop] = useState<"before" | "after" | null>(null);
  const editable = canEdit();
  const phone = usePhone();
  const count = framesOnPage(doc, id).length;

  const commit = (v: string) => {
    setRenaming(false);
    if (v.trim() && v.trim() !== name) run(() => renamePage(doc, id, v, LOCAL));
  };
  const remove = async () => {
    const ok =
      !count ||
      (await confirmDialog({
        title: `Delete “${name}”?`,
        message: `Its ${count} frame${count === 1 ? "" : "s"} will be deleted too. You can undo this.`,
        confirm: "Delete page",
        danger: true,
      }));
    if (ok) run(() => deletePage(doc, id, LOCAL));
  };
  const canDelete = listPages(doc).length > 1;
  /** On a phone it asks, in a sheet above the keyboard. */
  const rename = async () => {
    if (!isPhone()) return setRenaming(true);
    const next = await promptDialog({ title: "Rename page", label: "Name", value: name, confirm: "Rename" });
    if (next !== null) commit(next);
  };
  const menu = () => pageMenu({ go: () => goToPage(id), rename: () => void rename(), remove: () => void remove(), canDelete });
  const zone = (e: DragEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return e.clientY < r.top + r.height / 2 ? "before" : "after";
  };

  return (
    <li
      className={cn(
        "page-row group/page relative flex h-7 phone:h-9 items-center rounded-md pr-1",
        current ? "is-current bg-muted" : "hover:bg-muted/60",
        // Drop line between pages (the row is the positioning box).
        drop === "before" &&
          "before:pointer-events-none before:absolute before:inset-x-2 before:-top-px before:h-0.5 before:rounded-full before:bg-primary",
        drop === "after" &&
          "after:pointer-events-none after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full after:bg-primary",
      )}
      data-hold={editable || undefined}
      draggable={editable && !renaming && !isPhone()}
      onDragStart={(e) => e.dataTransfer.setData(PAGE_TYPE, id)}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(PAGE_TYPE)) return;
        e.preventDefault();
        setDrop(zone(e));
      }}
      onDragLeave={() => setDrop(null)}
      onContextMenu={(e) => {
        if (renaming) return;
        e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect();
        const keyboard = !e.clientX && !e.clientY;
        openContextMenu(
          keyboard ? { x: r.left + 24, y: r.bottom } : { x: e.clientX, y: e.clientY },
          menu(),
          `Page ${name}`,
          keyboard,
          name,
        );
      }}
      onDrop={(e) => {
        const dragged = e.dataTransfer.getData(PAGE_TYPE);
        const z = zone(e);
        setDrop(null);
        if (!dragged || dragged === id) return;
        const from = listPages(doc).findIndex((p) => p.id === dragged);
        let to = index + (z === "after" ? 1 : 0);
        if (from < to) to--;
        run(() => movePage(doc, dragged, to, LOCAL));
      }}
    >
      {renaming ? (
        <span className="flex min-w-0 flex-1 items-center gap-1.5 pl-2">
          <FileText aria-hidden className="size-3.5 flex-none text-muted-foreground" />
          <Input
            className="layer-rename h-6 border-ring bg-background px-1.5"
            autoFocus
            defaultValue={name}
            aria-label="Page name"
            onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => commit(e.currentTarget.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") commit(e.currentTarget.value);
              if (e.key === "Escape") setRenaming(false);
            }}
          />
        </span>
      ) : (
        <button
          type="button"
          className={cn(
            "page-btn flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md pr-1 pl-2 text-left outline-hidden",
            "focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
            current && "font-medium",
          )}
          aria-current={current ? "page" : undefined}
          onClick={() => {
            goToPage(id);
            onGo?.();
          }}
          onDoubleClick={() => editable && void rename()}
          onKeyDown={(e) => {
            if (e.key === "F2" && editable) {
              e.preventDefault();
              e.stopPropagation();
              void rename();
            } else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
              // Firefox and Safari send no contextmenu event for these keys.
              e.preventDefault();
              e.stopPropagation();
              const r = e.currentTarget.getBoundingClientRect();
              openContextMenu({ x: r.left + 24, y: r.bottom }, menu(), `Page ${name}`, true);
            }
          }}
          title={editable && !phone ? "Double-click to rename" : undefined}
        >
          <span className="layer-name min-w-0 truncate">{name}</span>
        </button>
      )}
      {editable && phone && (
        <MenuButton
          label={`More actions for ${name}`}
          heading={name}
          items={menu}
          className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "-mr-1 size-9 text-muted-foreground")}
        >
          <MoreVertical className="size-4" />
        </MenuButton>
      )}
      {editable && !renaming && canDelete && !phone && (
        <Button
          variant="ghost"
          size="icon-xs"
          className="text-muted-foreground opacity-0 group-hover/page:opacity-100 hover:bg-foreground/8 focus-visible:opacity-100"
          aria-label={`Delete page ${name}`}
          title="Delete page"
          onClick={() => void remove()}
        >
          <Trash2 className="size-3" />
        </Button>
      )}
    </li>
  );
}

/** `onGo`: a page was picked. */
export function Pages({ className, onGo }: { className?: string; onGo?: () => void }) {
  useChanges(["structure"]);
  const [open, setOpen] = useState(true);
  const pages = listPages(doc);
  return (
    <section className={cn("flex max-h-[30%] flex-none flex-col border-b", className)} aria-label="Pages">
      <header className="flex h-9 flex-none items-center justify-between pr-1.5 pl-1.5">
        <button
          type="button"
          className="flex h-7 cursor-pointer items-center gap-1 rounded-md px-1.5 text-xs font-semibold outline-hidden hover:bg-muted phone:h-9 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? (
            <ChevronDown aria-hidden className="size-3 text-muted-foreground" />
          ) : (
            <ChevronRight aria-hidden className="size-3 text-muted-foreground" />
          )}
          Pages
        </button>
        {canEdit() && (
          <Button
            variant="ghost"
            size="icon-sm"
            className="phone:-mr-1 phone:size-9 phone:[&_svg]:size-4"
            aria-label="Add page"
            title="Add page"
            onClick={() =>
              run(() => {
                const {
                  ids: [id],
                } = createPage(doc, `Page ${pages.length + 1}`, LOCAL);
                goToPage(id);
              })
            }
          >
            <Plus className="size-3.5" />
          </Button>
        )}
      </header>
      {open && (
        <ul className="min-h-0 overflow-y-auto px-1.5 pb-1.5">
          {pages.map((p, i) => (
            <PageRow key={p.id} id={p.id} name={p.name} index={i} onGo={onGo} />
          ))}
        </ul>
      )}
    </section>
  );
}

const TABS: { id: LeftTab; label: string; icon: typeof Layers }[] = [
  { id: "layers", label: "Layers", icon: Layers },
  { id: "assets", label: "Assets", icon: Shapes },
  { id: "variables", label: "Variables", icon: SwatchBook },
];

/** One tab's content: the same components in the docked panel and in the rail's flyout. */
function TabContent({ tab }: { tab: LeftTab }) {
  if (tab === "assets") return <AssetsPanel />;
  if (tab === "variables") return <VariablesPanel />;
  return <LayersPanel />;
}

/** Shows or hides the search above the layers. */
function LayerSearchButton() {
  const searching = useLayerView((s) => s.searching);
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className="aria-pressed:bg-accent aria-pressed:text-foreground"
      aria-label="Search layers"
      aria-pressed={searching}
      title="Search layers"
      onClick={() => (searching ? useLayerView.setState({ searching: false, query: "" }) : focusLayerSearch())}
    >
      <Search className="size-3.5" />
    </Button>
  );
}

export function LeftPanel() {
  const tab = useEditor((s) => s.leftTab);
  return (
    <aside className="flex min-w-0 flex-1 flex-col overflow-hidden border-r bg-background" aria-label="Pages and layers">
      {!ownTitleBar && <FileHeader />}
      <Pages />
      <PanelTabs
        label="Left panel"
        tabs={TABS}
        value={tab}
        onChange={(t) => useEditor.getState().set({ leftTab: t })}
        end={
          <>
            {tab === "layers" && <LayerSearchButton />}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Hide left panel"
              title={withKeys("Hide left panel", "Mod+\\")}
              onClick={() => setPanels({ left: false })}
            >
              <PanelLeft className="size-3.5" />
            </Button>
          </>
        }
      >
        <TabContent tab={tab} />
      </PanelTabs>
    </aside>
  );
}

/** Pointer-downs on these stay with the flyout: menus and dialogs opened from inside it. */
const KEEPS_FLYOUT = "[role=menu], [role=dialog], [role=alertdialog], .menu-root";

/**
 * The left panel collapsed to a narrow rail, to give the canvas room when the
 * right side is busy. Each icon opens its tab as a flyout over the canvas
 * (non-modal: Escape, the same icon, or a click elsewhere closes it; "Pin open"
 * docks the panel again on that tab).
 */
export function LeftRail() {
  const [open, setOpen] = useState<LeftTab | null>(null);
  const width = useEditor((s) => s.panels.leftWidth) * useFonts(textScale);
  const renaming = useEditor((s) => s.renaming);
  const wrap = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<LeftTab, HTMLButtonElement>());
  const flyoutId = useId();
  const current = TABS.find((t) => t.id === open);

  const close = (refocus: boolean) => {
    if (refocus && open) buttons.current.get(open)?.focus();
    setOpen(null);
  };

  // Clicking anywhere else (the canvas, other panels) closes it.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t || wrap.current?.contains(t) || t.closest?.(KEEPS_FLYOUT)) return;
      setOpen(null);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [open]);

  // "Rename" (F2 on the canvas, a menu) needs the layer's row: show Layers.
  useEffect(() => {
    if (renaming) setOpen("layers");
  }, [renaming]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !open || e.isDefaultPrevented()) return;
    // Escape in a field cancels the edit there, not the flyout.
    if ((e.target as Element).closest("input, textarea, select, [contenteditable]")) return;
    e.preventDefault();
    e.stopPropagation();
    close(true);
  };

  const pin = () => {
    if (!open) return;
    useEditor.getState().set({ leftTab: open });
    setPanels({ leftRail: false });
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape closes the flyout from anywhere inside it
    <div ref={wrap} className="relative z-40 flex flex-none" onKeyDown={onKeyDown}>
      <nav
        aria-label="Pages and layers"
        className="left-rail window-drag flex w-11 flex-col items-center gap-1 border-r bg-background py-2"
      >
        {!ownTitleBar && <RailMenu />}
        {TABS.map(({ id, label, icon: Icon }) => (
          <Button
            key={id}
            ref={(el: HTMLButtonElement | null) => {
              if (el) buttons.current.set(id, el);
              else buttons.current.delete(id);
            }}
            variant="ghost"
            size="icon-lg"
            className="text-muted-foreground aria-expanded:bg-primary-soft aria-expanded:text-primary-text"
            aria-label={label}
            title={label}
            data-tip-side="right"
            aria-expanded={open === id}
            aria-controls={open === id ? flyoutId : undefined}
            onClick={() => setOpen(open === id ? null : id)}
          >
            <Icon />
          </Button>
        ))}
        <Button
          variant="ghost"
          size="icon-lg"
          className="mt-auto text-muted-foreground"
          aria-label="Expand left panel"
          title="Expand left panel"
          data-tip-side="right"
          onClick={() => {
            if (open) useEditor.getState().set({ leftTab: open });
            setPanels({ leftRail: false });
          }}
        >
          <PanelLeft />
        </Button>
      </nav>
      {current && (
        <section
          id={flyoutId}
          aria-label={current.label}
          className="absolute inset-y-0 left-full flex flex-col overflow-hidden border-r bg-background shadow-overlay animate-in duration-150 fade-in-0 slide-in-from-left-2 motion-reduce:animate-none"
          style={{ width: Math.min(width, innerWidth - 44 - 120) }}
        >
          <header className="flex h-9 flex-none items-center gap-0.5 border-b pr-1.5 pl-3">
            <h2 className="flex-1 truncate text-xs font-semibold">{current.label}</h2>
            <Button variant="ghost" size="icon-sm" aria-label="Pin open" title="Pin open" onClick={pin}>
              <Pin className="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label={`Close ${current.label}`} title="Close (Esc)" onClick={() => close(true)}>
              <X className="size-3.5" />
            </Button>
          </header>
          {current.id === "layers" && <Pages />}
          <div className="min-h-0 flex-1 overflow-y-auto pb-4">
            <TabContent tab={current.id} />
          </div>
        </section>
      )}
    </div>
  );
}
