import { Fragment, lazy, Suspense, useEffect, useState } from "react";
import { SquarePlus, ChevronDown, LayoutDashboard, MessageSquare, PanelLeftOpen, PanelRightOpen, Play, Puzzle, Redo2, Share2, Sparkles, Undo2 } from "lucide-react";
import { getNode, isFrame, parentOf, pasteHTML } from "@design/core";
import { ACTIONS, available, item, preview, runAction, toggleChat, togglePanels } from "./actions";
import { api, fileId } from "./api";
import { Canvas } from "./canvas/Canvas";
import { Minimap } from "./canvas/Minimap";
import { FollowIndicator, FollowToggle } from "./canvas/FollowAI";
import { installFollowAI } from "./canvas/follow";
import { align, distribute } from "./canvas/align";
import { alignSubmenu } from "./contextMenus";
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
import { CommentNotifier } from "./panels/comments/CommentNotifier";
import { useUnreadCount } from "./panels/comments/unread";
import { LeftPanel, LeftRail } from "./panels/LeftPanel";
import { PreviewDialog } from "./panels/preview/PreviewDialog";
import { RightPanel } from "./panels/RightPanel";
import { PluginPanel } from "./plugins/PluginPanel";
import { canEdit, isTyping, setPanels, useEditor, type Panels, type Tool } from "./state";
import { Toast } from "./Toast";
import { TooltipHost } from "./ui/Tooltip";
import { clampToLimits, Dock } from "./ui/Dock";
import { Badge } from "./ui/badge";
import { Button, buttonVariants } from "./ui/button";
import { cn } from "./lib/utils";
import { startVectorEdit } from "./canvas/vector";
import { toggleGuides } from "./canvas/guides";
import { isVector } from "./canvas/selection";
import { ContextMenuHost, MenuButton, tidy, type MenuEntry } from "./ui/Menu";

type PluginInfo = { id: string; name: string; description: string; main: string; builtin: boolean; width?: number; height?: number };

/** Tools in the top bar, in groups (separators between them). */
const TOOL_GROUPS: Tool[][] = [["move", "hand"], ["frame", "rect", "pen", "text", "image"], ["comment"]];
/** The shape tools share one toolbar button (the last one used) with a menu of all of them. */
const SHAPES: Tool[] = ["rect", "line", "arrow", "ellipse", "polygon", "star"];
const toolAction = (t: Tool) => ACTIONS.find((a) => a.id === `tool.${t}`)!;
/** Top bar icon buttons: 28px, 16px icons. */
// The chat (and its Markdown renderer) loads when it's first opened, not with the editor.
const ChatPanel = lazy(() => import("./panels/chat/ChatPanel").then((m) => ({ default: m.ChatPanel })));
const ICON = "size-4";
const chatKeys = ACTIONS.find((a) => a.id === "view.chat")?.keys;
/** Selected look for top bar toggles (comments, chat). */
const PRESSED = "aria-pressed:bg-primary-soft aria-pressed:text-primary-text";

/** Rectangle, line, arrow and ellipse: one button for the last shape used, and a menu for the others. */
function ShapeTools() {
  const tool = useEditor((s) => s.tool);
  const [last, setLast] = useState<Tool>("rect");
  useEffect(() => {
    if (SHAPES.includes(tool)) setLast(tool);
  }, [tool]);
  const a = toolAction(last);
  const Icon = a.icon!;
  const active = SHAPES.includes(tool);
  return (
    <div className="flex items-center">
      <Button
        variant="ghost"
        size="icon"
        className="rounded-r-none max-[640px]:w-6.5 aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:hover:bg-primary-hover"
        aria-pressed={active}
        aria-label={a.label}
        title={withKeys(a.label, a.keys)}
        tabIndex={active ? 0 : -1}
        onClick={a.run}
      >
        <Icon className={ICON} />
      </Button>
      <MenuButton
        label="Shape tools"
        className={cn(
          "grid h-7 w-3.5 place-items-center rounded-r-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
          active && "bg-primary text-primary-foreground hover:bg-primary-hover hover:text-primary-foreground",
        )}
        items={() => SHAPES.map((t) => {
          const s = toolAction(t);
          return { label: s.label, icon: s.icon, keys: s.keys, checked: tool === t, run: s.run };
        })}
      >
        <ChevronDown className="size-3" aria-hidden />
      </MenuButton>
    </div>
  );
}

/** Insert: form controls and video (insert.ts), from the same list as the command palette. */
function InsertMenu() {
  return (
    <MenuButton
      label="Insert form control or video"
      title="Insert: text field, dropdown, checkbox, toggle, slider, button, video…"
      className="grid size-7 place-items-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring max-[640px]:w-6.5"
      items={() => tidy(ACTIONS.filter((a) => a.group === "Insert").flatMap((a) => (a.id === "insert.video" ? ["separator" as const, item(a.id)] : [item(a.id)])))}
    >
      <SquarePlus className={ICON} aria-hidden />
    </MenuButton>
  );
}

function Tools() {
  const tool = useEditor((s) => s.tool);
  const toolButton = (t: Tool) => {
    const a = toolAction(t);
    const Icon = a.icon!;
    return (
      <Button
        key={t}
        variant="ghost"
        size="icon"
        // The active tool is solid, like a pressed key; toggles elsewhere use the soft look.
        className="max-[640px]:w-6.5 aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:hover:bg-primary-hover"
        aria-pressed={tool === t}
        aria-label={a.label}
        title={withKeys(a.label, a.keys)}
        tabIndex={tool === t ? 0 : -1}
        onClick={a.run}
      >
        <Icon className={ICON} />
      </Button>
    );
  };
  const editable = useEditor((s) => s.me?.role !== "view");
  const groups = TOOL_GROUPS.map((g) => g.filter((t) => editable || !toolAction(t).edit)).filter((g) => g.length);
  return (
    <div
      className="flex items-center gap-0.5"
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
        <Fragment key={gi}>
          {gi > 0 && <span className="mx-1 h-5 w-px bg-border max-[640px]:mx-0.5" aria-hidden />}
          {g.map((t) => {
            if (t === "rect") return <ShapeTools key="shapes" />;
            if (t === "image") return <Fragment key="image">{toolButton(t)}{editable && <InsertMenu />}</Fragment>;
            return toolButton(t);
          })}
        </Fragment>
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
      { label: "View", submenu: viewItems(true) },
      canEdit() && {
        label: "Object",
        submenu: tidy([item("arrange.group"), item("arrange.ungroup"), item("arrange.autoLayout"), alignSubmenu(true), "separator", item("arrange.front"),
          item("arrange.forward"), item("arrange.backward"), item("arrange.back"), "separator", item("arrange.hide"), item("arrange.lock"),
          "separator", item("component.create"), item("component.addVariant"), item("component.combine"), item("component.main"), item("component.reset"), item("component.detach")]),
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
      item("file.export"),
      item("file.import"),
      item("file.versions"),
      item("file.settings"),
      item("file.shortcuts"),
    ]);
  };

  return (
    <div className="flex min-w-0 items-center gap-2">
      {/* The name starts with the visible text (for voice control), then says what it is. */}
      <MenuButton
        className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "min-w-0 gap-2 px-2 text-xs font-normal [&_svg]:text-muted-foreground")}
        label={`design ${server?.name ?? ""}, main menu`}
        title="Main menu"
        items={items}
      >
        <span className="flex-none font-bold tracking-tight">design</span>{" "}
        <span className="min-w-0 truncate text-muted-foreground max-[760px]:hidden">{server?.name ?? "…"}</span>
        <ChevronDown className="size-3" aria-hidden />
      </MenuButton>
      {/* `status` / `is-on`: tests wait for the connection by these. */}
      <span
        className={cn("status inline-flex flex-none items-center gap-1.5 whitespace-nowrap text-muted-foreground", connected && "is-on")}
        role="status"
        title={connected ? "Connected: changes save and sync live" : "Reconnecting… your changes are kept and sent when the connection is back"}
      >
        <span className={cn("size-2 rounded-full", connected ? "bg-ok" : "bg-amber-500")} aria-hidden />
        {/* "Live" is the normal state: only the dot (the text stays for screen readers). */}
        <span className={cn(connected && "sr-only")}>{connected ? "Live" : "Reconnecting…"}</span>
      </span>
      {role === "view" && <Badge variant="secondary" className="max-[760px]:hidden">View only</Badge>}
    </div>
  );
}

/** View settings, shared by the main menu's View submenu and the zoom menu. */
function viewItems(withIcons: boolean): MenuEntry[] {
  const { panels, commentsOpen, chatOpen } = useEditor.getState();
  const icon = withIcons ? {} : { icon: undefined };
  return tidy([
    withIcons && item("view.zoomIn"),
    withIcons && item("view.zoomOut"),
    withIcons && item("view.zoom100"),
    withIcons && item("view.fit"),
    withIcons && item("view.selection"),
    withIcons && "separator",
    item("view.left", { checked: panels.left, ...icon }),
    panels.left && item("view.leftRail", { checked: panels.leftRail, ...icon }),
    item("view.right", { checked: panels.right, ...icon }),
    item("view.minimap", { checked: panels.minimap, ...icon }),
    item("view.followAI", { checked: useEditor.getState().followAI, ...icon }),
    item("view.panels"),
    withIcons && "separator",
    withIcons && item("view.preview"),
    withIcons && item("view.comments", { checked: commentsOpen }),
    // A check item toggles; the shortcut (and quick actions) open the chat and go to its message box.
    withIcons && item("view.chat", { checked: chatOpen, run: toggleChat }),
  ]);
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
    const z = useEditor.getState().camera.zoom;
    return tidy([
      item("view.zoomIn"),
      item("view.zoomOut"),
      "separator",
      { label: "50%", run: set(0.5), checked: Math.abs(z - 0.5) < 0.001 },
      { label: "100%", keys: "Shift+0", run: set(1), checked: Math.abs(z - 1) < 0.001 },
      { label: "200%", run: set(2), checked: Math.abs(z - 2) < 0.001 },
      item("view.fit"),
      item("view.selection"),
      "separator",
      ...viewItems(false),
    ]);
  };
  return (
    <MenuButton
      className={cn(buttonVariants({ variant: "ghost" }), "zoom-btn w-15 flex-none justify-end gap-0.5 font-normal tabular-nums [&_svg]:text-muted-foreground")}
      label={`Zoom ${Math.round(zoom * 100)}%`}
      title="Zoom and view"
      align="end"
      items={items}
    >
      {Math.round(zoom * 100)}% <ChevronDown className="size-3" aria-hidden />
    </MenuButton>
  );
}

const AVATAR = "-ml-1.5 grid size-6.5 flex-none place-items-center rounded-full border-2 border-background text-2xs font-bold first:ml-0";

function Avatars() {
  const peers = useEditor((s) => s.peers);
  const me = useEditor((s) => s.me);
  const page = useEditor((s) => s.page);
  const seen = new Set<string>();
  // One avatar per person (several tabs count once), people on other pages dimmed.
  const people = peers.filter((p) => p.id !== me?.user.id && !seen.has(p.id) && seen.add(p.id));
  if (!people.length) return null;
  return (
    <div className="mx-1 flex" role="group" aria-label="People here">
      {people.slice(0, 5).map((p) => (
        <button
          key={p.client}
          // `avatar`: a test hook.
          className={cn("avatar cursor-pointer text-white hover:z-10 focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring", AVATAR, p.page !== page && "opacity-55")}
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
      {people.length > 5 && (
        <span className={cn("avatar bg-muted text-muted-foreground", AVATAR)} title={people.slice(5).map((p) => p.name).join(", ")}>+{people.length - 5}</span>
      )}
    </div>
  );
}

/** What agents are doing right now (their task's context), until they finish. */
function AgentStatus() {
  const statuses = useEditor((s) => s.agentStatus);
  if (!statuses.length) return null;
  const [first, ...rest] = statuses;
  return (
    // `agent-status`: a test hook.
    <span
      className="agent-status inline-flex h-6.5 max-w-40 min-w-0 items-center gap-1.5 rounded-full bg-ai-soft px-2.5 text-xs whitespace-nowrap text-ai min-[1100px]:max-w-80"
      role="status"
      title={statuses.map((s) => `${s.agent}: ${s.label || "working"}`).join("\n")}
    >
      <Sparkles className="pulse size-3 flex-none animate-pulse motion-reduce:animate-none" aria-hidden />
      <span className="truncate"><strong className="font-semibold">{first.agent}</strong>{first.label ? ` · ${first.label}` : " is working"}</span>
      {rest.length > 0 && <span className="text-2xs opacity-80">+{rest.length}</span>}
    </span>
  );
}

function AgentFollowToggle() {
  const working = useEditor((s) => s.agentStatus.length > 0);
  const chatOpen = useEditor((s) => s.chatOpen);
  // The chat header has its own toggle.
  return working && !chatOpen ? <FollowToggle className="flex-none" /> : null;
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
    // `topbar`: a test hook (it must fit an 820px window).
    <header className="topbar grid h-11 flex-none grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 border-b bg-background px-2 max-[760px]:gap-1">
      <div className="flex min-w-0 items-center gap-1">
        <MainMenu />
      </div>
      <Tools />
      <div className="flex min-w-0 items-center justify-end gap-1">
        <AgentStatus />
        {/* Follow AI is offered where agents show up: here while one works, and in the chat. */}
        <AgentFollowToggle />
        <Avatars />
        {editable && (history.undo || history.redo) && (
          // `agent-undo`: a test hook.
          <span className="agent-undo inline-flex flex-none items-center" role="group" aria-label="AI changes">
            <Button variant="ghost" className="gap-1 text-ai hover:bg-ai-soft hover:text-ai" disabled={!history.undo} title={history.undo ? `Undo ${history.undo}` : ""} onClick={() => agentUndo()}>
              <Undo2 className={ICON} aria-hidden />
              <Sparkles className="size-3" aria-hidden />
              <span className="max-[1100px]:sr-only">Undo AI</span>
            </Button>
            <Button variant="ghost" size="icon" className="text-ai hover:bg-ai-soft hover:text-ai" disabled={!history.redo} aria-label="Redo AI change" title={history.redo ? `Redo ${history.redo}` : "Redo AI change"} onClick={() => agentUndo(true)}>
              <Redo2 className={ICON} />
            </Button>
          </span>
        )}
        <Button
          variant="ghost"
          size="icon"
          className={cn("relative", PRESSED)}
          aria-pressed={commentsOpen}
          aria-label={unread ? `Comments, ${unread} unread` : "Comments"}
          title={unread ? `Comments (${unread} unread)` : "Comments"}
          onClick={() => st.set({ commentsOpen: !commentsOpen, draftComment: null })}
        >
          <MessageSquare className={ICON} />
          {unread > 0 && (
            <span className="pointer-events-none absolute -top-0.5 -right-0.5 h-3.5 min-w-3.5 rounded-full bg-primary px-1 text-center text-[9px] leading-3.5 font-bold text-primary-foreground" aria-hidden>
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </Button>
        {chat && editable && (
          <Button variant="ghost" size="icon" className={PRESSED} aria-pressed={chatOpen} aria-label="AI chat" title={withKeys("AI chat", chatKeys)} onClick={toggleChat}>
            <Sparkles className={ICON} />
          </Button>
        )}
        <Button variant="ghost" size="icon" aria-label="Preview" title={withKeys("Preview", "Mod+Alt+Enter")} onClick={preview}>
          <Play className={ICON} />
        </Button>
        {hosted?.user && fileId && (
          <Button className="ml-1" onClick={() => st.set({ dialog: "share" })}>
            <Share2 className={ICON} aria-hidden /> <span className="max-[1100px]:sr-only">Share</span>
          </Button>
        )}
        <ZoomMenu />
      </div>
    </header>
  );
}

/** Align (Alt+A/H/D/W/V/S) and distribute (Alt+Shift+H/V). By letter, or by key position where Alt changes the letter (Mac). */
const ALIGN_KEYS: Record<string, () => void> = {
  KeyA: () => align("left"), KeyH: () => align("hcenter"), KeyD: () => align("right"),
  KeyW: () => align("top"), KeyV: () => align("vcenter"), KeyS: () => align("bottom"),
  "Shift+KeyH": () => distribute("x"), "Shift+KeyV": () => distribute("y"),
};

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const st = useEditor.getState();
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      const handled = () => e.preventDefault();
      if (st.dialog || modalOpen()) return;
      // The chat's shortcut works from anywhere, a text field included (that's where you'd be when you want to ask).
      if (mod && key === "l" && !e.shiftKey && !e.altKey && available(ACTIONS.find((a) => a.id === "view.chat")!)) return handled(), runAction("view.chat");
      if (isTyping(e)) return;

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
      if (mod && e.shiftKey && e.code === "KeyE") return handled(), runAction("file.export");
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
        if (st.selection.length === 1 && isVector(st.selection[0]) && canEdit()) return void startVectorEdit(st.selection[0]);
        if (st.selection.length === 1 && isTextEditable(st.selection[0]) && canEdit()) return startTextEdit(st.selection[0]);
        return selectChildren();
      }
      if (e.key.startsWith("Arrow") && st.selection.length) {
        handled();
        const d = e.shiftKey ? 10 : 1;
        return nudge(e.key === "ArrowLeft" ? -d : e.key === "ArrowRight" ? d : 0, e.key === "ArrowUp" ? -d : e.key === "ArrowDown" ? d : 0);
      }
      if (e.altKey) {
        const code = /^[a-z]$/i.test(e.key) ? `Key${e.key.toUpperCase()}` : e.code;
        const alignBy = ALIGN_KEYS[(e.shiftKey ? "Shift+" : "") + code];
        if (alignBy && st.selection.length) return handled(), alignBy();
        return;
      }
      if (e.shiftKey) {
        if (e.code === "Digit0") return runAction("view.zoom100");
        if (e.code === "Digit1") return zoomToFit();
        if (e.code === "Digit2") return zoomToSelection();
        if (key === "a") return handled(), addAutoLayout();
        if (key === "h") return handled(), toggleAttr(st.selection, "hidden");
        if (key === "l" && canEdit()) return handled(), st.setTool("arrow");
        if (key === "g") return handled(), toggleGuides();
        return;
      }
      if (key === "c" && canEdit()) return st.set({ tool: "comment", commentsOpen: true });
      const tool = { v: "move", h: "hand", f: "frame", a: "frame", r: "rect", o: "ellipse", l: "line", p: "pen", t: "text" }[key] as Tool | undefined;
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

/** Floating buttons at the canvas edges, to bring back a hidden side panel. */
function PanelReveal() {
  const panels = useEditor((s) => s.panels);
  const comments = useEditor((s) => s.commentsOpen);
  const reveal = "absolute top-2.5 z-20 bg-popover shadow-overlay hover:bg-muted";
  return (
    <>
      {!panels.left && (
        <Button variant="ghost" size="icon-lg" className={cn(reveal, "left-2.5")} aria-label="Show left panel" title={withKeys("Show left panel", "Mod+\\")} onClick={() => setPanels({ left: true })}>
          <PanelLeftOpen className={ICON} />
        </Button>
      )}
      {!panels.right && !comments && (
        <Button variant="ghost" size="icon-lg" className={cn(reveal, "right-2.5")} aria-label="Show right panel" title={withKeys("Show right panel", "Mod+\\")} onClick={() => setPanels({ right: true })}>
          <PanelRightOpen className={ICON} />
        </Button>
      )}
    </>
  );
}

/** Collapse the left panel to its rail when the canvas would get narrower than this… */
const RAIL_BELOW = 540;
/** …and expand it again (if it was collapsed for room) once the canvas would have this much. */
const EXPAND_FROM = 560;

/** The canvas width if the left panel were fully open (docks at their set widths). */
function canvasWithLeftOpen(s: ReturnType<typeof useEditor.getState>) {
  const p = s.panels;
  const w = (which: "left" | "right" | "chat", open: boolean) => (open ? clampToLimits(which, p[`${which}Width`]) : 0);
  return innerWidth - w("left", p.left) - w("right", p.right || s.commentsOpen) - w("chat", s.chatOpen);
}

/**
 * Keep the canvas usable: small windows start with fewer panels, and when the
 * canvas gets narrow (window resized, chat or right panel opened, a dock
 * widened) the left panel collapses to its icon rail. It expands again when
 * there's room, unless the person changed it themselves in the meantime. The
 * right panel and the chat are never hidden for room; docks shrink instead (Dock.tsx).
 */
function useRoomForCanvas() {
  useEffect(() => {
    const { panels } = useEditor.getState();
    if (innerWidth < 900 && panels.right) setPanels({ right: false });
    if (innerWidth < 640 && panels.left) setPanels({ left: false });

    let applying = false;
    // Collapse only when the canvas goes from roomy to tight: if the person expands the panel while it's tight, it stays.
    let roomy = true;
    const check = () => {
      const s = useEditor.getState();
      const canvas = canvasWithLeftOpen(s);
      const p = s.panels;
      const apply = (change: Partial<Panels>) => {
        applying = true;
        setPanels(change);
        applying = false;
      };
      if (p.left && !p.leftRail && roomy && canvas < RAIL_BELOW) apply({ leftRail: true, leftRailAuto: true });
      else if (p.left && p.leftRail && p.leftRailAuto && canvas >= EXPAND_FROM) apply({ leftRail: false, leftRailAuto: false });
      roomy = canvas >= RAIL_BELOW;
    };
    const unsub = useEditor.subscribe((s, prev) => {
      if (applying) return;
      const p = s.panels;
      const q = prev.panels;
      // The person collapsed or expanded it (rail button, menu, "Pin open"): theirs now.
      if (p.leftRail !== q.leftRail && p.leftRailAuto) setPanels({ leftRailAuto: false });
      if (s.chatOpen !== prev.chatOpen || s.commentsOpen !== prev.commentsOpen || p.left !== q.left || p.right !== q.right ||
        p.rightWidth !== q.rightWidth || p.chatWidth !== q.chatWidth) check();
    });
    check();
    window.addEventListener("resize", check);
    return () => {
      unsub();
      window.removeEventListener("resize", check);
    };
  }, []);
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
  useEffect(() => installFollowAI(), []);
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
    <div className="flex h-full flex-col">
      <TopBar />
      <div className="flex min-h-0 flex-1">
        {panels.left && (panels.leftRail ? <LeftRail /> : <Dock which="left"><LeftPanel /></Dock>)}
        <main className="canvas-area relative flex min-w-0 flex-1" aria-label="Canvas">
          <Canvas />
          <PanelReveal />
          <FollowIndicator />
          {panels.minimap && <Minimap />}
          <PluginPanel />
          <ContextMenuHost />
        </main>
        {(panels.right || comments) && <Dock which="right"><RightPanel /></Dock>}
        {chatOpen && (
          <Dock which="chat">
            <Suspense fallback={<aside className="chat-panel flex-1 border-l bg-background" aria-label="AI chat" aria-busy />}>
              <ChatPanel />
            </Suspense>
          </Dock>
        )}
      </div>
      <Dialogs />
      <AskHost />
      <CommentNotifier />
      <Toast />
      <TooltipHost />
    </div>
  );
}
