/** Left side: the design's pages, then Layers / Assets / Variables. */
import { useRef, useState, type DragEvent } from "react";
import { ChevronDown, ChevronRight, FileText, PanelLeftClose, Plus, Trash2 } from "lucide-react";
import { createPage, deletePage, framesOnPage, listPages, movePage, renamePage } from "@design/core";
import { doc, LOCAL, undoManager } from "../doc";
import { goToPage } from "../page";
import { pageMenu } from "../contextMenus";
import { confirmDialog } from "../dialogs/ask";
import { withKeys } from "../keys";
import { canEdit, setPanels, useEditor, type LeftTab } from "../state";
import { openContextMenu } from "../ui/Menu";
import { TabPanel, Tabs } from "../ui/Tabs";
import { AssetsPanel } from "./assets/AssetsPanel";
import { LayersPanel } from "./Layers";
import { VariablesPanel } from "./VariablesPanel";

const PAGE_TYPE = "application/x-design-page";

function run(fn: () => void) {
  try {
    fn();
    undoManager.stopCapturing();
  } catch (e) {
    useEditor.getState().notify((e as Error).message);
  }
}

function PageRow({ id, name, index }: { id: string; name: string; index: number }) {
  const current = useEditor((s) => s.page === id);
  const [renaming, setRenaming] = useState(false);
  const [drop, setDrop] = useState<"before" | "after" | null>(null);
  const editable = canEdit();
  const count = framesOnPage(doc, id).length;

  const commit = (v: string) => {
    setRenaming(false);
    if (v.trim() && v.trim() !== name) run(() => renamePage(doc, id, v, LOCAL));
  };
  const remove = async () => {
    const ok = !count || await confirmDialog({
      title: `Delete “${name}”?`,
      message: `Its ${count} frame${count === 1 ? "" : "s"} will be deleted too. You can undo this.`,
      confirm: "Delete page",
      danger: true,
    });
    if (ok) run(() => deletePage(doc, id, LOCAL));
  };
  const canDelete = listPages(doc).length > 1;
  const zone = (e: DragEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return e.clientY < r.top + r.height / 2 ? "before" : "after";
  };

  return (
    <li
      className={"page-row" + (current ? " is-current" : "") + (drop ? ` drop-${drop}` : "")}
      draggable={editable && !renaming}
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
        openContextMenu(keyboard ? { x: r.left + 24, y: r.bottom } : { x: e.clientX, y: e.clientY },
          pageMenu({ go: () => goToPage(id), rename: () => setRenaming(true), remove: () => void remove(), canDelete }), `Page ${name}`, keyboard);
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
        <input
          className="layer-rename"
          autoFocus
          defaultValue={name}
          aria-label="Page name"
          onBlur={(e) => commit(e.currentTarget.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") commit(e.currentTarget.value);
            if (e.key === "Escape") setRenaming(false);
          }}
        />
      ) : (
        <button
          className="page-btn"
          aria-current={current ? "page" : undefined}
          onClick={() => goToPage(id)}
          onDoubleClick={() => editable && setRenaming(true)}
          onKeyDown={(e) => {
            if (e.key === "F2" && editable) {
              e.preventDefault();
              e.stopPropagation();
              setRenaming(true);
            } else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
              // Firefox and Safari send no contextmenu event for these keys.
              e.preventDefault();
              e.stopPropagation();
              const r = e.currentTarget.getBoundingClientRect();
              openContextMenu({ x: r.left + 24, y: r.bottom },
                pageMenu({ go: () => goToPage(id), rename: () => setRenaming(true), remove: () => void remove(), canDelete }), `Page ${name}`, true);
            }
          }}
          title={editable ? "Double-click to rename" : undefined}
        >
          <FileText size={12} aria-hidden className="layer-icon" />
          <span className="layer-name">{name}</span>
          <span className="muted small">{count || ""}</span>
        </button>
      )}
      {editable && !renaming && canDelete && (
        <button
          className="layer-action"
          aria-label={`Delete page ${name}`}
          title="Delete page"
          onClick={() => void remove()}
        >
          <Trash2 size={12} />
        </button>
      )}
    </li>
  );
}

function Pages() {
  useEditor((s) => s.version);
  const [open, setOpen] = useState(true);
  const pages = listPages(doc);
  const list = useRef<HTMLUListElement>(null);
  return (
    <section className="pages" aria-label="Pages">
      <header className="panel-head">
        <button className="panel-title as-button" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden />}
          Pages
        </button>
        {canEdit() && (
          <button
            className="icon-btn"
            aria-label="Add page"
            title="Add page"
            onClick={() => run(() => {
              const { ids: [id] } = createPage(doc, `Page ${pages.length + 1}`, LOCAL);
              goToPage(id);
            })}
          >
            <Plus size={14} />
          </button>
        )}
      </header>
      {open && (
        <ul className="page-list" ref={list}>
          {pages.map((p, i) => <PageRow key={p.id} id={p.id} name={p.name} index={i} />)}
        </ul>
      )}
    </section>
  );
}

const TABS: { id: LeftTab; label: string }[] = [
  { id: "layers", label: "Layers" },
  { id: "assets", label: "Assets" },
  { id: "variables", label: "Variables" },
];

export function LeftPanel() {
  const tab = useEditor((s) => s.leftTab);
  return (
    <aside className="panel panel-left" aria-label="Pages and layers">
      <Pages />
      <Tabs
        id="left"
        label="Left panel"
        tabs={TABS}
        value={tab}
        onChange={(t) => useEditor.getState().set({ leftTab: t })}
        end={
          <button className="icon-btn" aria-label="Hide left panel" title={withKeys("Hide left panel", "Mod+\\")} onClick={() => setPanels({ left: false })}>
            <PanelLeftClose size={14} />
          </button>
        }
      />
      <TabPanel id="left" value={tab} title={TABS.find((t) => t.id === tab)!.label}>
        {tab === "layers" && <LayersPanel />}
        {tab === "assets" && <AssetsPanel />}
        {tab === "variables" && <VariablesPanel />}
      </TabPanel>
    </aside>
  );
}
