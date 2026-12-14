/** The top bar: main menu, file name and status, toolbar, people, agents, zoom, share and preview. */
import { useEffect, useState } from "react";
import { ChevronDown, LayoutDashboard, MessageSquare, Play, Puzzle, Redo2, Share2, Sparkles, Undo2 } from "lucide-react";
import { ACTIONS, item, preview, toggleChat } from "../commands/actions";
import { api, fileId } from "../lib/api";
import { FollowToggle } from "../canvas/FollowAI";
import { alignSubmenu, booleanSubmenu, shapeItems } from "../commands/contextMenus";
import { agentUndo, sendPresence } from "../state/doc";
import { withKeys } from "../commands/keys";
import { goToPage } from "../state/page";
import { useUnreadCount } from "../panels/comments/unread";
import { canEdit, useEditor } from "../state/store";
import { Badge } from "../ui/badge";
import { Button, buttonVariants } from "../ui/button";
import { cn } from "../lib/utils";
import { MenuButton, tidy, type MenuEntry } from "../ui/Menu";

import { Tools } from "./Tools";

type PluginInfo = { id: string; name: string; description: string; main: string; builtin: boolean; width?: number; height?: number };
/** Top bar icon buttons: 28px, 16px icons. */
const ICON = "size-4";
const chatKeys = ACTIONS.find((a) => a.id === "view.chat")?.keys;
/** Selected look for top bar toggles (comments, chat). */
const PRESSED = "aria-pressed:bg-primary-soft aria-pressed:text-primary-text";

/** The main menu behind the file name: everything, in a few submenus. */
function MainMenu() {
  const [plugins, setPlugins] = useState<PluginInfo[] | null>(null);
  const hosted = useEditor((s) => s.hosted);
  const server = useEditor((s) => s.server);
  const connected = useEditor((s) => s.connected);
  const role = useEditor((s) => s.me?.role);
  const load = () =>
    api<{ plugins: PluginInfo[] }>("/api/plugins")
      .then((r) => setPlugins(r.plugins))
      .catch(() => setPlugins([]));
  // biome-ignore lint/correctness/useExhaustiveDependencies: loads the plugin list once, when the bar mounts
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
        submenu: tidy([
          item("edit.undo"),
          item("edit.redo"),
          "separator",
          item("edit.cut"),
          item("edit.copy"),
          item("edit.paste"),
          item("edit.copyCode"),
          item("edit.duplicate"),
          item("edit.delete"),
          "separator",
          item("edit.selectAll"),
          item("edit.rename"),
        ]),
      },
      { label: "View", submenu: viewItems(true) },
      canEdit() && {
        label: "Object",
        submenu: tidy([
          item("arrange.group"),
          item("arrange.ungroup"),
          item("arrange.autoLayout"),
          alignSubmenu(true),
          "separator",
          booleanSubmenu(true),
          ...shapeItems((id) => item(id)),
          "separator",
          item("arrange.front"),
          item("arrange.forward"),
          item("arrange.backward"),
          item("arrange.back"),
          "separator",
          item("arrange.hide"),
          item("arrange.lock"),
          "separator",
          item("component.create"),
          item("component.addVariant"),
          item("component.combine"),
          item("component.main"),
          item("component.reset"),
          item("component.detach"),
        ]),
      },
      {
        label: "Plugins",
        icon: Puzzle,
        submenu: plugins?.length
          ? plugins.map((p) => ({
              label: p.name,
              title: p.description,
              run: () => st.set({ plugin: { id: p.id, name: p.name, main: p.main, width: p.width, height: p.height } }),
            }))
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
        className={cn(
          buttonVariants({ variant: "ghost", size: "lg" }),
          "min-w-0 gap-2 px-2 text-xs font-normal [&_svg]:text-muted-foreground",
        )}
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
        title={
          connected ? "Connected: changes save and sync live" : "Reconnecting… your changes are kept and sent when the connection is back"
        }
      >
        <span className={cn("size-2 rounded-full", connected ? "bg-ok" : "bg-amber-500")} aria-hidden />
        {/* "Live" is the normal state: only the dot (the text stays for screen readers). */}
        <span className={cn(connected && "sr-only")}>{connected ? "Live" : "Reconnecting…"}</span>
      </span>
      {role === "view" && (
        <Badge variant="secondary" className="max-[760px]:hidden">
          View only
        </Badge>
      )}
    </div>
  );
}

/** View settings, shared by the main menu's View submenu and the zoom menu. */
export function viewItems(withIcons: boolean): MenuEntry[] {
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
      className={cn(
        buttonVariants({ variant: "ghost" }),
        "zoom-btn w-15 flex-none justify-end gap-0.5 font-normal tabular-nums [&_svg]:text-muted-foreground",
      )}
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
          type="button"
          key={p.client}
          // `avatar`: a test hook.
          className={cn(
            "avatar cursor-pointer text-white hover:z-10 focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring",
            AVATAR,
            p.page !== page && "opacity-55",
          )}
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
        <span
          className={cn("avatar bg-muted text-muted-foreground", AVATAR)}
          title={people
            .slice(5)
            .map((p) => p.name)
            .join(", ")}
        >
          +{people.length - 5}
        </span>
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
      <span className="truncate">
        <strong className="font-semibold">{first.agent}</strong>
        {first.label ? ` · ${first.label}` : " is working"}
      </span>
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

export function TopBar() {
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
            <Button
              variant="ghost"
              className="gap-1 text-ai hover:bg-ai-soft hover:text-ai"
              disabled={!history.undo}
              title={history.undo ? `Undo ${history.undo}` : ""}
              onClick={() => agentUndo()}
            >
              <Undo2 className={ICON} aria-hidden />
              <Sparkles className="size-3" aria-hidden />
              <span className="max-[1100px]:sr-only">Undo AI</span>
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="text-ai hover:bg-ai-soft hover:text-ai"
              disabled={!history.redo}
              aria-label="Redo AI change"
              title={history.redo ? `Redo ${history.redo}` : "Redo AI change"}
              onClick={() => agentUndo(true)}
            >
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
            <span
              className="pointer-events-none absolute -top-0.5 -right-0.5 h-3.5 min-w-3.5 rounded-full bg-primary px-1 text-center text-[9px] leading-3.5 font-bold text-primary-foreground"
              aria-hidden
            >
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </Button>
        {chat && editable && (
          <Button
            variant="ghost"
            size="icon"
            className={PRESSED}
            aria-pressed={chatOpen}
            aria-label="AI chat"
            title={withKeys("AI chat", chatKeys)}
            onClick={toggleChat}
          >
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
