import { lazy, Suspense, useEffect, useState } from "react";
import { PanelLeftOpen, PanelRightOpen } from "lucide-react";
import { getNode, pasteHTML } from "@design/core";
import { api, fileId } from "../lib/api";
import { Canvas } from "../canvas/Canvas";
import { Minimap } from "../canvas/Minimap";
import { FollowIndicator } from "../canvas/FollowAI";
import { installFollowAI } from "../canvas/follow";
import { zoomToSelection } from "../commands/editing";
import { AskHost } from "../dialogs/ask";
import { BriefDialog } from "../dialogs/BriefDialog";
import { ImportDialog } from "../dialogs/ImportDialog";
import { QuickActions } from "../dialogs/QuickActions";
import { SettingsDialog } from "../dialogs/SettingsDialog";
import { ShareDialog } from "../dialogs/ShareDialog";
import { ShortcutsDialog } from "../dialogs/ShortcutsDialog";
import { VersionsDialog } from "../dialogs/VersionsDialog";
import { doc, LOCAL, sendPresence, sendSelection, undoManager } from "../state/doc";
import { withKeys } from "../commands/keys";
import { CommentNotifier } from "../panels/comments/CommentNotifier";
import { LeftPanel, LeftRail } from "../panels/LeftPanel";
import { PreviewDialog } from "../panels/preview/PreviewDialog";
import { RightPanel } from "../panels/RightPanel";
import { PluginPanel } from "../plugins/PluginPanel";
import { setPanels, useEditor, type Panels } from "../state/store";
import { Toast } from "./Toast";
import { TooltipHost } from "../ui/Tooltip";
import { clampToLimits, Dock } from "../ui/Dock";
import { Button } from "../ui/button";
import { cn } from "../lib/utils";
import { ContextMenuHost } from "../ui/Menu";

import { TopBar } from "./TopBar";
import { useShortcuts } from "./shortcuts";
import { useChanges } from "../state/changes";

// The chat (and its Markdown renderer) loads when it's first opened, not with the editor.
const ChatPanel = lazy(() => import("../panels/chat/ChatPanel").then((m) => ({ default: m.ChatPanel })));
/** Top bar icon buttons: 28px, 16px icons. */
const ICON = "size-4";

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
        <Button
          variant="ghost"
          size="icon-lg"
          className={cn(reveal, "left-2.5")}
          aria-label="Show left panel"
          title={withKeys("Show left panel", "Mod+\\")}
          onClick={() => setPanels({ left: true })}
        >
          <PanelLeftOpen className={ICON} />
        </Button>
      )}
      {!panels.right && !comments && (
        <Button
          variant="ghost"
          size="icon-lg"
          className={cn(reveal, "right-2.5")}
          aria-label="Show right panel"
          title={withKeys("Show right panel", "Mod+\\")}
          onClick={() => setPanels({ right: true })}
        >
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
      if (
        s.chatOpen !== prev.chatOpen ||
        s.commentsOpen !== prev.commentsOpen ||
        p.left !== q.left ||
        p.right !== q.right ||
        p.rightWidth !== q.rightWidth ||
        p.chatWidth !== q.chatWidth
      )
        check();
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
  useEffect(
    () =>
      useEditor.subscribe((s, prev) => {
        if (s.selection !== prev.selection) sendSelection(s.selection);
        if (s.page !== prev.page) sendPresence();
      }),
    [],
  );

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
  const version = useChanges(["structure"]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-checks the selection whenever layers are added or removed (version is the trigger)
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
        {panels.left &&
          (panels.leftRail ? (
            <LeftRail />
          ) : (
            <Dock which="left">
              <LeftPanel />
            </Dock>
          ))}
        <main className="canvas-area relative flex min-w-0 flex-1" aria-label="Canvas">
          <Canvas />
          <PanelReveal />
          <FollowIndicator />
          {panels.minimap && <Minimap />}
          <PluginPanel />
          <ContextMenuHost />
        </main>
        {(panels.right || comments) && (
          <Dock which="right">
            <RightPanel />
          </Dock>
        )}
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
