/**
 * The top of the right panel (like Figma): who's here on the left; the AI's undo, preview, share, and
 * the panels (the AI chat, this panel) on the right. The toolbar has the tools, the comment tool too. Zoom sits at
 * the end of the tab row below; with the right panel hidden, this row floats at the canvas's top right
 * and has it too.
 */
import { ChevronDown, Minus, PanelRight, Play, Plus, Redo2, Share2, Sparkle, Undo2 } from "@/ui/icons";
import { item, preview, showRightPanel, toggleChat } from "../commands/actions";
import { fileId } from "../lib/api";
import { agentUndo, sendPresence } from "../state/doc";
import { withKeys } from "../commands/keys";
import { goToPage } from "../state/page";
import { chatOwnsUndo, useChat } from "../panels/chat/store";
import { useEditor } from "../state/store";
import { Button, buttonVariants } from "../ui/button";
import { cn } from "../lib/utils";
import { MenuButton, tidy, type MenuEntry } from "../ui/Menu";
import { useZoomReadout } from "../canvas/motion";
import { MAX_ZOOM, MIN_ZOOM } from "../canvas/wheel";
import { zoomBy, zoomTo } from "../commands/editing";
import { Slider } from "../ui/slider";

// The slider runs on a log scale (each step multiplies the zoom by the same amount), 2% to 1600%.
const MIN = Math.log(MIN_ZOOM);
const SPAN = Math.log(MAX_ZOOM) - MIN;
const STEPS = 1000;
const toStep = (zoom: number) => Math.round(((Math.log(zoom) - MIN) / SPAN) * STEPS);
const toZoom = (step: number) => Math.exp(MIN + (step / STEPS) * SPAN);
const AT_100 = toStep(1);

/** − slider + and the zoom, at the top of the zoom menu. Snaps to 100% (the tick) near it. */
function ZoomSlider() {
  const zoom = useZoomReadout();
  return (
    <div className="flex items-center gap-1">
      <Button variant="ghost" size="icon-sm" aria-label="Zoom out" title={withKeys("Zoom out", "Mod+-")} onClick={() => zoomBy(0.8)}>
        <Minus />
      </Button>
      <div className="relative flex-1">
        <span
          className="pointer-events-none absolute top-1/2 h-2.5 w-px -translate-x-1/2 -translate-y-1/2 bg-foreground/30"
          style={{ left: `${(AT_100 / STEPS) * 100}%` }}
          aria-hidden
        />
        <Slider
          label="Zoom"
          min={0}
          max={STEPS}
          value={toStep(zoom)}
          valueText={(v) => `${Math.round(toZoom(v) * 100)}%`}
          onValueChange={(v) => zoomTo(Math.abs(v - AT_100) <= 12 ? 1 : toZoom(v))}
          // Left/Right/Home/End move the slider, not the menu.
          onKeyDown={(e) => ["ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"].includes(e.key) && e.stopPropagation()}
        />
      </div>
      <Button variant="ghost" size="icon-sm" aria-label="Zoom in" title={withKeys("Zoom in", "Mod+=")} onClick={() => zoomBy(1.25)}>
        <Plus />
      </Button>
      <span className="w-10 flex-none pr-1 text-right text-xs text-muted-foreground tabular-nums">{Math.round(zoom * 100)}%</span>
    </div>
  );
}

export function ZoomMenu() {
  const zoom = useZoomReadout();
  // The slider; then jumps (100%, fit, selection); then what the canvas shows. Panels and Follow AI
  // live in the View menu.
  const items = (): MenuEntry[] => {
    const { rulers, guidesVisible, pixelGrid, outlines, panels } = useEditor.getState();
    return tidy([
      item("view.zoom100"),
      item("view.fit"),
      item("view.selection"),
      "separator",
      item("view.rulers", { checked: rulers }),
      item("view.guides", { checked: guidesVisible }),
      item("view.pixelGrid", { checked: pixelGrid }),
      item("view.outlines", { checked: outlines }),
      item("view.minimap", { checked: panels.minimap }),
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
      header={{ label: "Zoom level", content: <ZoomSlider /> }}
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

/** The AI chat (Mod+L), a column of its own: opened with the panels, beside the panel toggle. */
function AiToggle() {
  const show = useEditor((s) => s.features.chat && s.me?.role !== "view");
  const open = useEditor((s) => s.chatOpen);
  const unseen = useEditor((s) => s.chatUnseen);
  if (!show) return null;
  return (
    <Button
      variant="ghost"
      size="icon"
      className="relative aria-pressed:bg-ai-soft aria-pressed:text-ai"
      aria-pressed={open}
      aria-label={unseen ? "AI chat, new reply" : "AI chat"}
      title={withKeys("AI chat", "Mod+L")}
      onClick={toggleChat}
    >
      <Sparkle />
      {unseen && (
        <span className="pointer-events-none absolute top-1 right-1 size-2 rounded-full bg-ai ring-2 ring-background" aria-hidden />
      )}
    </Button>
  );
}

/** The actions row: on top of the right panel, or floating when it's hidden (`floating`). */
export function PanelActions({ floating = false }: { floating?: boolean }) {
  const hosted = useEditor((s) => s.hosted);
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
      <AiToggle />
      <Button
        variant="ghost"
        size="icon"
        aria-label={floating ? "Show right panel" : "Hide right panel"}
        title={withKeys(floating ? "Show right panel" : "Hide right panel", "Mod+\\")}
        onClick={() => showRightPanel(floating)}
      >
        <PanelRight />
      </Button>
    </div>
  );
}
