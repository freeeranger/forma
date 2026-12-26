import { lazy, Suspense, useEffect, useState } from "react";
import { Rulers } from "../canvas/Rulers";
import { FindBar } from "./FindBar";
import { RenameDialog } from "../dialogs/RenameDialog";
import { getNode, pasteHTML } from "@forma/core";
import { api, fileId } from "../lib/api";
import { ownTitleBar } from "../lib/desktop";
import { Canvas } from "../canvas/Canvas";
import { Minimap } from "../canvas/Minimap";
import { FollowIndicator } from "../canvas/FollowAI";
import { installFollowAI } from "../canvas/follow";
import { zoomToSelection } from "../commands/editing";
import { AboutDialog } from "../dialogs/AboutDialog";
import { AskHost } from "../dialogs/ask";
import { BriefDialog } from "../dialogs/BriefDialog";
import { ImportDialog } from "../dialogs/ImportDialog";
import { QuickActions } from "../dialogs/QuickActions";
import { SettingsDialog } from "../dialogs/SettingsDialog";
import { ShareDialog } from "../dialogs/ShareDialog";
import { ShortcutsDialog } from "../dialogs/ShortcutsDialog";
import { VersionsDialog } from "../dialogs/VersionsDialog";
import { doc, LOCAL, sendPresence, sendSelection, undoManager } from "../state/doc";
import { CommentNotifier } from "../panels/comments/CommentNotifier";
import { LeftPanel, LeftRail } from "../panels/LeftPanel";
import { PreviewDialog } from "../panels/preview/PreviewDialog";
import { RightPanel } from "../panels/RightPanel";
import { PluginPanel } from "../plugins/PluginPanel";
import { rightShown, setPanels, useEditor, type Panels } from "../state/store";
import { Toast } from "./Toast";
import { TooltipHost } from "../ui/Tooltip";
import { clampToLimits, Dock } from "../ui/Dock";
import { textScale } from "../lib/fonts";
import { ContextMenuHost } from "../ui/Menu";

import { AgentBar } from "./AgentBar";
import { FileHeader } from "./FileMenu";
import { TitleBar } from "./TitleBar";
import { PanelActions } from "./PanelActions";
import { Tools } from "./Tools";
import { useShortcuts } from "./shortcuts";
import { PhonePreview } from "./phone/PhonePreview";
import { PhoneShell } from "./phone/PhoneShell";
import { isPhone, usePhone } from "../lib/phone";
import { useApp } from "./useApp";
import { useChanges } from "../state/changes";

// The chat (and its Markdown renderer) loads when it's first opened, not with the editor.
const ChatPanel = lazy(() => import("../panels/chat/ChatPanel").then((m) => ({ default: m.ChatPanel })));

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
      return isPhone() ? <PhonePreview /> : <PreviewDialog />;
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
    case "rename":
      return <RenameDialog />;
    case "about":
      return <AboutDialog />;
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

/** With a side panel hidden, its top row floats over the canvas: the file menu, or the actions. */
function FloatingChrome() {
  const panels = useEditor((s) => s.panels);
  const right = useEditor(rightShown);
  return (
    <>
      {!panels.left && !ownTitleBar && (
        <div className="floating-file-header absolute top-2.5 left-2.5 z-30 max-w-[min(18rem,calc(50%-1rem))]">
          <FileHeader floating />
        </div>
      )}
      {!right && (
        <div className="absolute top-2.5 right-2.5 z-30 max-w-[calc(50%-1rem)]">
          <PanelActions floating />
        </div>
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
  const w = (which: "left" | "right" | "chat", open: boolean) => (open ? clampToLimits(which, p[`${which}Width`]) * textScale() : 0);
  return innerWidth - w("left", p.left) - w("right", rightShown(s)) - w("chat", s.chatOpen);
}

/**
 * Keep the canvas usable: small windows start with fewer panels, and when the
 * canvas gets narrow (window resized, chat or right panel opened, a dock
 * widened) the left panel collapses to its icon rail. It expands again when
 * there's room, unless the person changed it themselves in the meantime. The
 * right panel and the chat are never hidden for room; docks shrink instead (Dock.tsx).
 */
function useRoomForCanvas(phone: boolean) {
  useEffect(() => {
    if (phone) return; // no side panels there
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
  }, [phone]);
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
  useApp();
  useEffect(() => installFollowAI(), []);
  const phone = usePhone();
  useRoomForCanvas(phone);
  const chatOpen = useEditor((s) => s.chatOpen);
  const panels = useEditor((s) => s.panels);
  const right = useEditor(rightShown);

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
      html = sessionStorage.getItem("forma-recovered");
      sessionStorage.removeItem("forma-recovered");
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

  const hosts = (
    <>
      <Dialogs />
      <AskHost />
      <CommentNotifier />
      <Toast />
    </>
  );
  if (phone)
    return (
      <div className="flex h-full flex-col">
        <PhoneShell />
        {hosts}
      </div>
    );

  return (
    <div className="flex h-full flex-col">
      {ownTitleBar && <TitleBar />}
      <div className="flex min-h-0 flex-1">
        {panels.left &&
          (panels.leftRail ? (
            <LeftRail />
          ) : (
            <Dock which="left">
              <LeftPanel />
            </Dock>
          ))}
        <main className="canvas-area @container relative flex min-w-0 flex-1" aria-label="Canvas">
          <Canvas />
          <Rulers />
          <FindBar />
          <FloatingChrome />
          <FollowIndicator />
          <AgentBar />
          <Tools />
          {panels.minimap && <Minimap />}
          <PluginPanel />
          <ContextMenuHost />
        </main>
        {right && (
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
      {/* In the desktop app on a Mac: the window's buttons sit here, and the corner moves the window. */}
      <div className="window-corner window-drag" aria-hidden />
      {hosts}
      <TooltipHost />
    </div>
  );
}
