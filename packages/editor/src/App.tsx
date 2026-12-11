import { useEffect, useState } from "react";
import { ChevronDown, LayoutDashboard, MessageSquare, PanelLeftOpen, PanelRightOpen, Play, Puzzle, Redo2, Share2, Sparkles, Undo2 } from "lucide-react";
import { getNode, isFrame, parentOf, pasteHTML } from "@design/core";
import { ACTIONS, item, preview, runAction, togglePanels } from "./actions";
import { api, fileId } from "./api";
import { Canvas } from "./canvas/Canvas";
import { Minimap } from "./canvas/Minimap";
import { isTextEditable } from "./canvas/selection";
import { startTextEdit } from "./canvas/textEdit";
import {
  addAutoLayout, copy, createComponentFromSelection, cut, deleteSelection, detachSelection, duplicate, group, nudge, paste,
  renameSelection, reorderSelection, reorderToEnd, selectAll, selectChildren, selectSibling, toggleAttr, ungroup, zoomBy,
  zoomToFit, zoomToSelection,
} from "./commands";
import { AskHost } from "./dialogs/ask";
import { BriefDialog } from "./dialogs/BriefDialog";
import { modalOpen } from "./dialogs/Dialog";
import { ImportDialog } from "./dialogs/ImportDialog";
import { QuickActions } from "./dialogs/QuickActions";
import { SettingsDialog } from "./dialogs/SettingsDialog";
import { ShareDialog } from "./dialogs/ShareDialog";
import { ShortcutsDialog } from "./dialogs/ShortcutsDialog";
import { VersionsDialog } from "./dialogs/VersionsDialog";
import { agentUndo, doc, LOCAL, sendPresence, sendSelection, undoManager } from "./doc";
import { withKeys } from "./keys";
import { goToPage } from "./page";
import { ChatPanel } from "./panels/chat/ChatPanel";
import { CommentNotifier } from "./panels/comments/CommentNotifier";
import { useUnreadCount } from "./panels/comments/unread";
import { LeftPanel } from "./panels/LeftPanel";
import { PreviewDialog } from "./panels/preview/PreviewDialog";
import { RightPanel } from "./panels/RightPanel";
import { PluginPanel } from "./plugins/PluginPanel";
import { canEdit, isTyping, setPanels, useEditor, type Tool } from "./state";
import { Toast } from "./Toast";
import { TooltipHost } from "./ui/Tooltip";
import { Dock } from "./ui/Dock";
import { ContextMenuHost, MenuButton, tidy, type MenuEntry } from "./ui/Menu";

type PluginInfo = { id: string; name: string; description: string; main: string; builtin: boolean; width?: number; height?: number };

/** Tools in the top bar, in groups (separators between them). */
const TOOL_GROUPS: Tool[][] = [["move", "hand"], ["frame", "rect", "text", "image"], ["comment"]];
const toolAction = (t: Tool) => ACTIONS.find((a) => a.id === `tool.${t}`)!;

function Tools() {
  const tool = useEditor((s) => s.tool);
  const editable = useEditor((s) => s.me?.role !== "view");
  const groups = TOOL_GROUPS.map((g) => g.filter((t) => editable || !toolAction(t).edit)).filter((g) => g.length);
  return (
    <div
      className="toolbar"
      role="toolbar"
      aria-label="Tools"
      onKeyDown={(e) => {
        // One tab stop for the toolbar; arrows move between tools.
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        const buttons = [...e.currentTarget.querySelectorAll<HTMLElement>("button")];
        const i = buttons.indexOf(document.activeElement as HTMLElement);
        buttons[(i + (e.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
        e.preventDefault();
      }}
    >
      {groups.map((g, gi) => (
        <span key={gi} className="tool-group">
          {g.map((t) => {
            const a = toolAction(t);
            const Icon = a.icon!;
            return (
              <button
                key={t}
                className={"tool-btn" + (tool === t ? " is-active" : "")}
                aria-pressed={tool === t}
                aria-label={a.label}
                title={withKeys(a.label, a.keys)}
                tabIndex={tool === t ? 0 : -1}
                onClick={a.run}
              >
                <Icon size={16} />
              </button>
            );
          })}
        </span>
      ))}
    </div>
  );
}

/** The main menu behind the file name: everything, in a few submenus. */
function MainMenu() {
  const [plugins, setPlugins] = useState<PluginInfo[] | null>(null);
  const hosted = useEditor((s) => s.hosted);
  const server = useEditor((s) => s.server);
  const connected = useEditor((s) => s.connected);
  const role = useEditor((s) => s.me?.role);
  const load = () => api<{ plugins: PluginInfo[] }>("/api/plugins").then((r) => setPlugins(r.plugins)).catch(() => setPlugins([]));
  useEffect(() => void load(), []);
  const st = useEditor.getState();

  const items = (): MenuEntry[] => {
    void load(); // fresh for next time (plugins are files that can change)
    return tidy([
      hosted?.user && { label: "All files", icon: LayoutDashboard, run: () => location.assign("/") },
      item("file.palette"),
      "separator",
      {
        label: "Edit",
        submenu: tidy([item("edit.undo"), item("edit.redo"), "separator", item("edit.cut"), item("edit.copy"), item("edit.paste"),
          item("edit.copyCode"), item("edit.duplicate"), item("edit.delete"), "separator", item("edit.selectAll"), item("edit.rename")]),
      },
      {
        label: "View",
        submenu: tidy([item("view.zoomIn"), item("view.zoomOut"), item("view.zoom100"), item("view.fit"), item("view.selection"), "separator",
          item("view.left", { checked: st.panels.left }), item("view.right", { checked: st.panels.right }), item("view.minimap", { checked: st.panels.minimap }),
          item("view.panels"), "separator",
          item("view.preview"), item("view.comments", { checked: st.commentsOpen }), item("view.chat", { checked: st.chatOpen })]),
      },
      canEdit() && {
        label: "Object",
        submenu: tidy([item("arrange.group"), item("arrange.ungroup"), item("arrange.autoLayout"), "separator", item("arrange.front"),
          item("arrange.forward"), item("arrange.backward"), item("arrange.back"), "separator", item("arrange.hide"), item("arrange.lock"),
          "separator", item("component.create"), item("component.main"), item("component.reset"), item("component.detach")]),
      },
      {
        label: "Plugins",
        icon: Puzzle,
        submenu: plugins?.length
          ? plugins.map((p) => ({ label: p.name, title: p.description, run: () => st.set({ plugin: { id: p.id, name: p.name, main: p.main, width: p.width, height: p.height } }) }))
          : [{ note: plugins ? "No plugins. Add one to the design's plugins/ folder." : "Loading…" }],
      },
      "separator",
      item("file.brief"),
      item("file.import"),
      item("file.versions"),
      item("file.settings"),
      item("file.shortcuts"),
    ]);
  };

  return (
    <div className="file-menu">
      {/* The name starts with the visible text (for voice control), then says what it is. */}
      <MenuButton className="file-menu-btn" label={`design ${server?.name ?? ""}, main menu`} title="Main menu" items={items}>
        <span className="brand">design</span>{" "}
        <span className="file-name">{server?.name ?? "…"}</span>
        <ChevronDown size={12} aria-hidden />
      </MenuButton>
      <span
        className={"status" + (connected ? " is-on" : "")}
        role="status"
        title={connected ? "Connected: changes save and sync live" : "Reconnecting… your changes are kept and sent when the connection is back"}
      >
        <span className="status-text">{connected ? "Live" : "Reconnecting…"}</span>
      </span>
      {role === "view" && <span className="badge">View only</span>}
    </div>
  );
}

function ZoomMenu() {
  const zoom = useEditor((s) => s.camera.zoom);
  const set = (z: number) => () => {
    const st = useEditor.getState();
    const vp = document.querySelector<HTMLElement>(".viewport");
    if (!vp) return;
    // Zoom around the middle of the view, like the keyboard shortcuts.
    const cx = vp.clientWidth / 2;
    const cy = vp.clientHeight / 2;
    const c = st.camera;
    st.setCamera({ zoom: z, x: cx - (cx - c.x) * (z / c.zoom), y: cy - (cy - c.y) * (z / c.zoom) });
  };
  const items = (): MenuEntry[] => {
    const { panels } = useEditor.getState();
    return tidy([
      item("view.zoomIn"),
      item("view.zoomOut"),
      "separator",
      { label: "50%", run: set(0.5), checked: Math.abs(zoom - 0.5) < 0.001 },
      { label: "100%", keys: "Shift+0", run: set(1), checked: Math.abs(zoom - 1) < 0.001 },
      { label: "200%", run: set(2), checked: Math.abs(zoom - 2) < 0.001 },
      item("view.fit"),
      item("view.selection"),
      "separator",
      item("view.left", { checked: panels.left, icon: undefined }),
      item("view.right", { checked: panels.right, icon: undefined }),
      item("view.minimap", { checked: panels.minimap, icon: undefined }),
      item("view.panels"),
    ]);
  };
  return (
    <MenuButton className="btn btn-ghost zoom-btn" label={`Zoom ${Math.round(zoom * 100)}%`} title="Zoom and view" align="end" items={items}>
      {Math.round(zoom * 100)}% <ChevronDown size={12} aria-hidden />
    </MenuButton>
  );
}

function Avatars() {
  const peers = useEditor((s) => s.peers);
  const me = useEditor((s) => s.me);
  const page = useEditor((s) => s.page);
  const seen = new Set<string>();
  // One avatar per person (several tabs count once), people on other pages dimmed.
  const people = peers.filter((p) => p.id !== me?.user.id && !seen.has(p.id) && seen.add(p.id));
  if (!people.length) return null;
  return (
    <div className="avatars" role="group" aria-label="People here">
      {people.slice(0, 5).map((p) => (
        <button
          key={p.client}
          className={"avatar" + (p.page !== page ? " is-away" : "")}
          style={{ background: p.color }}
          title={`${p.name}${p.page !== page ? " (on another page)" : ""}. Click to go to them`}
          aria-label={`Go to ${p.name}`}
          onClick={() => {
            const st = useEditor.getState();
            if (p.page && p.page !== st.page) goToPage(p.page);
            if (p.cursor) {
              const vp = document.querySelector<HTMLElement>(".viewport");
              const zoom = st.camera.zoom;
              if (vp) st.setCamera({ zoom, x: vp.clientWidth / 2 - p.cursor.x * zoom, y: vp.clientHeight / 2 - p.cursor.y * zoom });
            }
            sendPresence();
          }}
        >
          {p.name.slice(0, 1).toUpperCase()}
        </button>
      ))}
      {people.length > 5 && <span className="avatar is-more" title={people.slice(5).map((p) => p.name).join(", ")}>+{people.length - 5}</span>}
    </div>
  );
}

/** What agents are doing right now (their task's context), until they finish. */
function AgentStatus() {
  const statuses = useEditor((s) => s.agentStatus);
  if (!statuses.length) return null;
  const [first, ...rest] = statuses;
  return (
    <span className="agent-status" role="status" title={statuses.map((s) => `${s.agent}: ${s.label || "working"}`).join("\n")}>
      <Sparkles size={12} aria-hidden className="pulse" />
      <span className="agent-status-text"><strong>{first.agent}</strong>{first.label ? ` · ${first.label}` : " is working"}</span>
      {rest.length > 0 && <span className="muted small">+{rest.length}</span>}
    </span>
  );
}

function TopBar() {
  const role = useEditor((s) => s.me?.role);
  const history = useEditor((s) => s.agentHistory);
  const chat = useEditor((s) => s.features.chat);
  const chatOpen = useEditor((s) => s.chatOpen);
  const commentsOpen = useEditor((s) => s.commentsOpen);
  const hosted = useEditor((s) => s.hosted);
  const unread = useUnreadCount();
  const editable = role !== "view";
  const st = useEditor.getState();

  return (
    <header className="topbar">
      <div className="topbar-start">
        <MainMenu />
      </div>
      <Tools />
      <div className="topbar-end">
        <AgentStatus />
        <Avatars />
        {editable && (history.undo || history.redo) && (
          <span className="agent-undo" role="group" aria-label="AI changes">
            <button className="btn btn-ghost" disabled={!history.undo} title={history.undo ? `Undo ${history.undo}` : ""} onClick={() => agentUndo()}>
              <Undo2 size={14} aria-hidden /> <Sparkles size={12} aria-hidden /> <span className="label-wide">Undo AI</span>
            </button>
            <button className="icon-btn" disabled={!history.redo} aria-label="Redo AI change" title={history.redo ? `Redo ${history.redo}` : "Redo AI change"} onClick={() => agentUndo(true)}>
              <Redo2 size={14} />
            </button>
          </span>
        )}
        <button
          className={"icon-btn" + (commentsOpen ? " is-active" : "")}
          aria-pressed={commentsOpen}
          aria-label={unread ? `Comments, ${unread} unread` : "Comments"}
          title={unread ? `Comments (${unread} unread)` : "Comments"}
          onClick={() => st.set({ commentsOpen: !commentsOpen, draftComment: null })}
        >
          <MessageSquare size={16} />
          {unread > 0 && <span className="count-badge" aria-hidden>{unread > 9 ? "9+" : unread}</span>}
        </button>
        {chat && editable && (
          <button className={"icon-btn" + (chatOpen ? " is-active" : "")} aria-pressed={chatOpen} aria-label="AI chat" title="AI chat" onClick={() => st.set({ chatOpen: !chatOpen })}>
            <Sparkles size={16} />
          </button>
        )}
        <button className="icon-btn" aria-label="Preview" title={withKeys("Preview", "Mod+Alt+Enter")} onClick={preview}>
          <Play size={16} />
        </button>
        {hosted?.user && fileId && (
          <button className="btn btn-primary" onClick={() => st.set({ dialog: "share" })}><Share2 size={14} aria-hidden /> <span className="label-wide">Share</span></button>
        )}
        <ZoomMenu />
      </div>
    </header>
  );
}

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || useEditor.getState().dialog || modalOpen()) return;
      const st = useEditor.getState();
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      const handled = () => e.preventDefault();

      if (mod && (key === "k" || e.key === "/") && !e.shiftKey && !e.altKey) return handled(), st.set({ dialog: "palette" });
      if (e.key === "?" && !mod) return handled(), st.set({ dialog: "shortcuts" });
      if (mod && e.key === "\\") return handled(), togglePanels();
      if (mod && e.altKey && e.key === "Enter") return handled(), preview();
      if (mod && e.altKey && e.code === "KeyK") return handled(), createComponentFromSelection();
      if (mod && e.altKey && e.code === "KeyB") return handled(), detachSelection();
      if (mod && e.altKey && (e.code === "BracketRight" || e.code === "BracketLeft")) return handled(), reorderToEnd(e.code === "BracketRight");
      if (mod && key === "z") return handled(), canEdit() && (e.shiftKey ? undoManager.redo() : undoManager.undo());
      if (mod && key === "y") return handled(), canEdit() && undoManager.redo();
      if (mod && key === "d") return handled(), duplicate();
      if (mod && key === "g") return handled(), e.shiftKey ? ungroup() : group();
      if (mod && key === "a") return handled(), selectAll();
      if (mod && e.shiftKey && key === "k") return handled(), canEdit() && st.setTool("image");
      if (mod && e.shiftKey && key === "l") return handled(), toggleAttr(st.selection, "data-locked");
      if (mod && (e.key === "]" || e.key === "[")) return handled(), reorderSelection(e.key === "]" ? 1 : -1);
      if (mod && (e.key === "=" || e.key === "+")) return handled(), zoomBy(1.25);
      if (mod && e.key === "-") return handled(), zoomBy(0.8);
      if (mod) return;

      if (e.key === "F2") return handled(), renameSelection();
      if (e.key === "Delete" || e.key === "Backspace") return handled(), deleteSelection();
      if (e.key === "Escape") {
        if (st.draftComment || st.activeComment) return st.set({ draftComment: null, activeComment: null });
        if (st.tool !== "move") return st.setTool("move");
        const n = st.selection[0] ? getNode(doc, st.selection[0]) : undefined;
        return st.select(n && !isFrame(n) ? parentOf(n) : null);
      }
      // Tab walks through layers while the canvas has focus (Escape up to nothing, then Tab leaves the canvas).
      if (e.key === "Tab" && st.selection.length && (e.target as Element).closest?.(".viewport")) {
        return handled(), selectSibling(e.shiftKey ? -1 : 1);
      }
      if (e.key === "Enter") {
        handled();
        if (e.shiftKey) {
          const n = st.selection[0] ? getNode(doc, st.selection[0]) : undefined;
          return st.select(n && !isFrame(n) ? parentOf(n) : null);
        }
        if (st.selection.length === 1 && isTextEditable(st.selection[0]) && canEdit()) return startTextEdit(st.selection[0]);
        return selectChildren();
      }
      if (e.key.startsWith("Arrow") && st.selection.length) {
        handled();
        const d = e.shiftKey ? 10 : 1;
        return nudge(e.key === "ArrowLeft" ? -d : e.key === "ArrowRight" ? d : 0, e.key === "ArrowUp" ? -d : e.key === "ArrowDown" ? d : 0);
      }
      if (e.altKey) return;
      if (e.shiftKey) {
        if (e.code === "Digit0") return runAction("view.zoom100");
        if (e.code === "Digit1") return zoomToFit();
        if (e.code === "Digit2") return zoomToSelection();
        if (key === "a") return handled(), addAutoLayout();
        if (key === "h") return handled(), toggleAttr(st.selection, "hidden");
        return;
      }
      if (key === "c" && canEdit()) return st.set({ tool: "comment", commentsOpen: true });
      const tool = { v: "move", h: "hand", f: "frame", a: "frame", r: "rect", t: "text" }[key] as Tool | undefined;
      if (tool && (canEdit() || tool === "move" || tool === "hand")) st.setTool(tool);
    };
    const guard = (fn: (e: ClipboardEvent) => void) => (e: ClipboardEvent) => {
      if (!isTyping(e) && !useEditor.getState().dialog && !modalOpen()) fn(e);
    };
    const onCopy = guard(copy);
    const onCut = guard(cut);
    const onPaste = guard((e) => void paste(e));
    window.addEventListener("keydown", onKey);
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCut);
    document.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCut);
      document.removeEventListener("paste", onPaste);
    };
  }, []);
}

function Dialogs() {
  const dialog = useEditor((s) => s.dialog);
  const hosted = useEditor((s) => s.hosted);
  const server = useEditor((s) => s.server);
  const close = () => useEditor.getState().set({ dialog: null });
  const [file, setFile] = useState<{ isOwner: boolean; name: string } | null>(null);
  useEffect(() => {
    if (dialog === "share" && fileId) {
      api<{ files: { id: string; name: string; isOwner: boolean }[] }>("/api/files", { global: true })
        .then((r) => setFile(r.files.find((f) => f.id === fileId) ?? null))
        .catch(() => setFile(null));
    }
  }, [dialog]);
  switch (dialog) {
    case "preview":
      return <PreviewDialog />;
    case "versions":
      return <VersionsDialog />;
    case "import":
      return <ImportDialog />;
    case "settings":
      return <SettingsDialog />;
    case "shortcuts":
      return <ShortcutsDialog />;
    case "palette":
      return <QuickActions />;
    case "brief":
      return <BriefDialog />;
    case "share":
      return hosted && fileId && file ? (
        <ShareDialog
          fileId={fileId}
          fileName={file.name}
          isOwner={file.isOwner}
          mcpUrl={server?.mcpUrl ?? ""}
          onClose={close}
          notify={useEditor.getState().notify}
        />
      ) : null;
    default:
      return null;
  }
}

/** Buttons at the canvas edges to bring back a hidden side panel. */
function PanelReveal() {
  const panels = useEditor((s) => s.panels);
  const comments = useEditor((s) => s.commentsOpen);
  return (
    <>
      {!panels.left && (
        <button className="panel-reveal is-left" aria-label="Show left panel" title={withKeys("Show left panel", "Mod+\\")} onClick={() => setPanels({ left: true })}>
          <PanelLeftOpen size={16} />
        </button>
      )}
      {!panels.right && !comments && (
        <button className="panel-reveal is-right" aria-label="Show right panel" title={withKeys("Show right panel", "Mod+\\")} onClick={() => setPanels({ right: true })}>
          <PanelRightOpen size={16} />
        </button>
      )}
    </>
  );
}

/** Keep the canvas usable on small windows: start with fewer panels, and make room when the chat opens. */
function useRoomForCanvas() {
  const chatOpen = useEditor((s) => s.chatOpen);
  useEffect(() => {
    const { panels } = useEditor.getState();
    if (innerWidth < 900 && panels.right) setPanels({ right: false });
    if (innerWidth < 640 && panels.left) setPanels({ left: false });
  }, []);
  useEffect(() => {
    if (!chatOpen) return;
    const { panels, notify } = useEditor.getState();
    const used = (panels.left ? panels.leftWidth : 0) + (panels.right ? panels.rightWidth : 0) + panels.chatWidth;
    if (panels.left && innerWidth - used < 420) {
      setPanels({ left: false });
      notify("Left panel hidden to make room for the chat.", { label: "Show it", run: () => setPanels({ left: true }) });
    }
  }, [chatOpen]);
}

function pasteRecovered(html: string) {
  try {
    const { ids } = pasteHTML(doc, html, null, LOCAL, { page: useEditor.getState().page ?? undefined });
    undoManager.stopCapturing();
    useEditor.getState().select(ids);
    requestAnimationFrame(() => zoomToSelection());
  } catch (e) {
    useEditor.getState().notify((e as Error).message);
  }
}

export function App() {
  useShortcuts();
  useRoomForCanvas();
  const chatOpen = useEditor((s) => s.chatOpen);
  const panels = useEditor((s) => s.panels);
  const comments = useEditor((s) => s.commentsOpen);

  // Tell the server (and so connected AI agents and collaborators) what's selected and which page is shown.
  useEffect(() => useEditor.subscribe((s, prev) => {
    if (s.selection !== prev.selection) sendSelection(s.selection);
    if (s.page !== prev.page) sendPresence();
  }), []);

  // Frames kept from before a server restart when the clipboard wasn't available (see doc.ts).
  const loaded = useEditor((s) => s.loaded);
  useEffect(() => {
    if (!loaded) return;
    let html: string | null = null;
    try {
      html = sessionStorage.getItem("design-recovered");
      sessionStorage.removeItem("design-recovered");
    } catch {
      return;
    }
    if (html) {
      const kept = html;
      useEditor.getState().notify("Your changes from before the server restarted were kept.", {
        label: "Add them as new frames",
        run: () => pasteRecovered(kept),
      });
    }
  }, [loaded]);

  // Drop selected layers that disappear (deleted by an agent, undo, file reload).
  const version = useEditor((s) => s.version);
  useEffect(() => {
    const { selection, select, editing, setEditing } = useEditor.getState();
    const alive = selection.filter((id) => getNode(doc, id));
    if (alive.length !== selection.length) select(alive);
    if (editing && !getNode(doc, editing)) setEditing(null);
  }, [version]);

  return (
    <div className="app">
      <TopBar />
      <div className="workspace">
        {panels.left && <Dock which="left"><LeftPanel /></Dock>}
        <main className="canvas-area" aria-label="Canvas">
          <Canvas />
          <PanelReveal />
          {panels.minimap && <Minimap />}
          <PluginPanel />
          {/* Fixed-position popup; in the canvas landmark because that's what it acts on. */}
          <ContextMenuHost />
        </main>
        {(panels.right || comments) && <Dock which="right"><RightPanel /></Dock>}
        {chatOpen && <Dock which="chat"><ChatPanel /></Dock>}
      </div>
      <Dialogs />
      <AskHost />
      <CommentNotifier />
      <Toast />
      <TooltipHost />
    </div>
  );
}
