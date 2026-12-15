/**
 * The top of the right panel (like Figma): who's here, comments and the AI chat on the left; the
 * AI's undo, preview, share and the panel toggle on the right. Zoom sits at the end of the tab row
 * below; with the right panel hidden, this row floats at the canvas's top right and has it too.
 */
import { ChevronDown, MessageSquare, PanelRight, Play, Redo2, Share2, Sparkle, Undo2 } from "@/ui/icons";
import { ACTIONS, item, preview, toggleChat } from "../commands/actions";
import { fileId } from "../lib/api";
import { agentUndo, sendPresence } from "../state/doc";
import { withKeys } from "../commands/keys";
import { goToPage } from "../state/page";
import { useUnreadCount } from "../panels/comments/unread";
import { chatOwnsUndo, useChat } from "../panels/chat/store";
import { setPanels, useEditor } from "../state/store";
import { Button, buttonVariants } from "../ui/button";
import { cn } from "../lib/utils";
import { MenuButton, tidy, type MenuEntry } from "../ui/Menu";
import { viewItems } from "./FileMenu";
import { useZoomReadout } from "../canvas/motion";

const chatKeys = ACTIONS.find((a) => a.id === "view.chat")?.keys;
/** Selected look for toggles (comments, chat). */
const PRESSED = "aria-pressed:bg-primary-soft aria-pressed:text-primary-text";

export function ZoomMenu() {
  const zoom = useZoomReadout();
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
        "zoom-btn w-14 flex-none justify-end gap-0.5 px-1.5 font-normal tabular-nums [&_svg]:text-muted-foreground",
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
    <div className="flex min-w-0 overflow-hidden" role="group" aria-label="People here">
      {people.slice(0, 4).map((p) => (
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
      {people.length > 4 && (
        <span
          className={cn("avatar bg-muted text-muted-foreground", AVATAR)}
          title={people
            .slice(4)
            .map((p) => p.name)
            .join(", ")}
        >
          +{people.length - 4}
        </span>
      )}
    </div>
  );
}

/**
 * Undo and redo the AI's last changes (separate from your own undo). While the open chat offers it
 * under its reply, that's the one place: this button is for the rest (agents over MCP, older chats).
 */
function AgentUndo() {
  const history = useEditor((s) => s.agentHistory);
  const editable = useEditor((s) => s.me?.role !== "view");
  const chatOpen = useEditor((s) => s.chatOpen);
  const items = useChat((s) => s.items);
  const own = chatOpen ? chatOwnsUndo(items, history) : { undo: false, redo: false };
  const undo = own.undo ? null : history.undo;
  const redo = own.redo ? null : history.redo;
  if (!editable || (!undo && !redo)) return null;
  return (
    // `agent-undo`: a test hook.
    <span className="agent-undo inline-flex flex-none items-center" role="group" aria-label="AI changes">
      {/* One icon: undo, with the AI's sparkle on its corner. */}
      <Button
        variant="ghost"
        size="icon"
        className="relative text-ai hover:bg-ai-soft hover:text-ai"
        disabled={!undo}
        title={undo ? `Undo ${undo}` : "Undo AI"}
        onClick={() => agentUndo()}
      >
        <Undo2 className="size-4" aria-hidden />
        <Sparkle className="absolute top-0.5 right-0.5 size-2.5 fill-current" aria-hidden />
        <span className="sr-only">Undo AI</span>
      </Button>
      {redo && (
        <Button
          variant="ghost"
          size="icon"
          className="text-ai hover:bg-ai-soft hover:text-ai"
          aria-label="Redo AI change"
          title={`Redo ${redo}`}
          onClick={() => agentUndo(true)}
        >
          <Redo2 className="size-4" />
        </Button>
      )}
    </span>
  );
}

/** The actions row: on top of the right panel, or floating when it's hidden (`floating`). */
export function PanelActions({ floating = false }: { floating?: boolean }) {
  const role = useEditor((s) => s.me?.role);
  const chat = useEditor((s) => s.features.chat);
  const chatOpen = useEditor((s) => s.chatOpen);
  const commentsOpen = useEditor((s) => s.commentsOpen);
  const hosted = useEditor((s) => s.hosted);
  const unread = useUnreadCount();
  const editable = role !== "view";
  const st = useEditor.getState();
  return (
    <div
      className={cn(
        "panel-actions flex min-w-0 items-center gap-0.5 [&_svg:not([class*='size-'])]:size-4",
        floating ? "h-10 rounded-xl border bg-popover p-1 shadow-overlay" : "window-drag h-11 flex-none border-b px-1.5",
      )}
      role="group"
      aria-label="File actions"
    >
      <Avatars />
      <Button
        variant="ghost"
        size="icon"
        className={cn("relative", PRESSED)}
        aria-pressed={commentsOpen}
        aria-label={unread ? `Comments, ${unread} unread` : "Comments"}
        title={unread ? `Comments (${unread} unread)` : "Comments"}
        onClick={() => st.set({ commentsOpen: !commentsOpen, draftComment: null })}
      >
        <MessageSquare />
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
          className="aria-pressed:bg-ai-soft aria-pressed:text-ai"
          aria-pressed={chatOpen}
          aria-label="AI chat"
          title={withKeys("AI chat", chatKeys)}
          onClick={toggleChat}
        >
          <Sparkle />
        </Button>
      )}
      <span className="min-w-1 flex-1" />
      <AgentUndo />
      <Button variant="ghost" size="icon" aria-label="Preview" title={withKeys("Preview", "Mod+Alt+Enter")} onClick={preview}>
        <Play />
      </Button>
      {hosted?.user && fileId && (
        <Button className="mx-0.5" onClick={() => st.set({ dialog: "share" })} title="Share">
          <Share2 aria-hidden /> Share
        </Button>
      )}
      {floating && <ZoomMenu />}
      <Button
        variant="ghost"
        size="icon"
        aria-label={floating ? "Show right panel" : "Hide right panel"}
        title={withKeys(floating ? "Show right panel" : "Hide right panel", "Mod+\\")}
        onClick={() => setPanels({ right: floating })}
      >
        <PanelRight />
      </Button>
    </div>
  );
}
