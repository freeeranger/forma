/**
 * The editor on a phone (lib/phone.ts): the same canvas, chat, comments and layers as everywhere else, arranged for
 * a hand. One bar at the top (which design, undo, preview), one at the bottom (layers, comments, asking the AI),
 * and one sheet at a time over the canvas instead of panels beside it. What a phone is for: asking for changes,
 * looking, commenting and small edits; the drawing tools and the full list of properties stay on the computer.
 */
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Canvas } from "../../canvas/Canvas";
import { FollowIndicator } from "../../canvas/FollowAI";
import { setInsets, visibleArea } from "../../canvas/insets";
import { getNode } from "@forma/core";
import { leaveRoom, makeRoom, recenter, type Room, revealSelection, showEditing } from "../../commands/editing";
import { useKeyboard } from "../../lib/keyboard";
import { usePhoneLayout } from "../../lib/phone";
import { useChat } from "../../panels/chat/store";
import { doc } from "../../state/doc";
import { useEditor } from "../../state/store";
import { useChanges } from "../../state/changes";
import { ContextMenuHost } from "../../ui/Menu";
import { Sheet, type SheetView } from "../../ui/Sheet";
import { AgentBar } from "../AgentBar";
import { AskBar } from "./AskBar";
import { commentsSheet } from "./CommentsSheet";
import { EditBody, EditHeader } from "./EditSheet";
import { LayersBody, LayersHeader } from "./LayersSheet";
import { TopBar } from "./TopBar";

const loadChat = () => import("../../panels/chat/ChatPanel");
const ChatPanel = lazy(() => loadChat().then((m) => ({ default: m.ChatPanel })));

const set = (p: Parameters<ReturnType<typeof useEditor.getState>["set"]>[0]) => useEditor.getState().set(p);
export const closeComments = () => set({ commentsOpen: false, draftComment: null, activeComment: null });

/** One sheet at a time: opening one puts the others away. */
function useOneSheet() {
  useEffect(
    () =>
      useEditor.subscribe((s, prev) => {
        const commenting = s.commentsOpen || !!s.draftComment || !!s.activeComment;
        const was = prev.commentsOpen || !!prev.draftComment || !!prev.activeComment;
        if (s.chatOpen && !prev.chatOpen) {
          if (commenting || s.layersOpen) s.set({ commentsOpen: false, draftComment: null, activeComment: null, layersOpen: false });
        } else if (commenting && (!was || s.activeComment !== prev.activeComment || s.draftComment !== prev.draftComment)) {
          if (s.chatOpen || s.layersOpen) s.set({ chatOpen: false, layersOpen: false });
        } else if (s.layersOpen && !prev.layersOpen) {
          if (commenting || s.chatOpen) s.set({ commentsOpen: false, draftComment: null, activeComment: null, chatOpen: false });
        }
      }),
    [],
  );
}

/** Whether the selection's sheet was last pulled down to its top row: it opens like that the next time. */
let peeking = false;

/**
 * Asking from the canvas (the bar, a layer): with the keyboard up there's only the message box, and the design above
 * it. In the chat itself it's the conversation that you write under. Pulling the sheet switches between the two.
 */
function useAsking() {
  const [asking, setAsking] = useState(false);
  const keyboard = useKeyboard();
  useEffect(
    () =>
      useEditor.subscribe((s, prev) => {
        if (s.chatOpen !== prev.chatOpen) setAsking(s.chatOpen && s.chatFocusRequest !== prev.chatFocusRequest);
      }),
    [],
  );
  useEffect(() => {
    if (!keyboard) setAsking(false);
  }, [keyboard]);
  return [asking, setAsking] as const;
}

function useSheet(): SheetView | null {
  useChanges(["structure", "comments"]);
  const { chatOpen, commentsOpen, draftComment, activeComment, layersOpen, selection, editing, tool } = useEditor();
  const editable = useEditor((s) => s.me?.role !== "view");
  const [peek, setPeek] = useState(peeking);
  const said = useChat((s) => s.items.length > 0 || s.loading);
  const [asking, setAsking] = useAsking();
  if (editing) return null;
  if (chatOpen)
    return {
      id: "chat",
      label: "AI chat",
      // Before anything was said, only the box to say it in.
      rest: said ? [0.6, 0.96] : "content",
      fill: true,
      brief: !said || asking,
      onBrief: said ? setAsking : undefined,
      body: (
        <Suspense fallback={<div className="min-h-40 flex-1" aria-busy />}>
          <ChatPanel />
        </Suspense>
      ),
      onClose: () => set({ chatOpen: false }),
    };
  if (commentsOpen || draftComment || activeComment)
    return commentsSheet({ draft: draftComment, active: activeComment, listed: commentsOpen });
  if (layersOpen)
    return {
      id: "layers",
      label: "Pages and layers",
      rest: [0.6, 0.96],
      header: <LayersHeader />,
      body: <LayersBody />,
      onClose: () => set({ layersOpen: false }),
    };
  const ids = selection.filter((id) => getNode(doc, id));
  if (ids.length && editable && tool === "move")
    return {
      id: "edit",
      label: "Selection",
      rest: "content",
      peek: true,
      peeking: peek,
      onPeek: (on) => {
        peeking = on;
        setPeek(on);
      },
      header: <EditHeader ids={ids} />,
      body: <EditBody ids={ids} />,
      onClose: () => useEditor.getState().select(null),
    };
  return null;
}

/** The bottom bar and the gap under it, over the canvas. */
const BAR = 88;
/** With less of the canvas than this in view, there's no point in moving the design into it. */
const LEAST = 96;

export function PhoneShell() {
  const wide = usePhoneLayout() === "landscape";
  const view = useSheet();
  useOneSheet();
  const editing = useEditor((s) => s.editing);
  const selection = useEditor((s) => s.selection);
  const keyboard = useKeyboard();
  const [sheetHeight, setSheetHeight] = useState(0);
  const canvas = useRef<HTMLDivElement>(null);

  const covered = view && !wide ? sheetHeight : 0;
  const right = view && wide ? Math.min(480, innerWidth * 0.52) : 0;
  const bottom = editing ? 0 : covered || BAR;
  // What "fit" and "show this" aim for: the canvas that isn't covered.
  useEffect(() => {
    setInsets({ bottom: view && wide ? 0 : bottom, right });
    document.documentElement.style.setProperty("--covered", `${view && wide ? 0 : bottom}px`);
    return () => {
      setInsets(null);
      document.documentElement.style.removeProperty("--covered");
    };
  }, [view, wide, bottom, right]);

  // Turned: what was in view still is.
  const last = useRef({ wide, area: null as ReturnType<typeof visibleArea> | null });
  // biome-ignore lint/correctness/useExhaustiveDependencies: whenever the canvas that isn't covered changes
  useEffect(() => {
    const before = last.current;
    if (before.area && before.wide !== wide) recenter(before.area);
    last.current = { wide, area: visibleArea() };
  }, [view, wide, bottom, right]);

  // The design comes out from under the chat, the comments or the layers, and goes back when they do. The chat keeps
  // it in view while you write, too, above the keyboard. (Comments look for their pin then: CommentsSheet.tsx.)
  const over = !!view && view.id !== "edit";
  const chat = view?.id === "chat";
  const room = useRef<Room | null>(null);
  useEffect(() => {
    if (!over) {
      if (room.current) leaveRoom(room.current);
      room.current = null;
      return;
    }
    const make = () => {
      if ((room.current && !chat) || (!wide && !sheetHeight) || visibleArea().h < LEAST) return;
      room.current = makeRoom(room.current, chat && keyboard);
    };
    make();
    if (!chat) return;
    addEventListener("resize", make);
    return () => removeEventListener("resize", make);
  }, [over, chat, wide, sheetHeight, keyboard]);

  // The chat's code comes once the design is up, so the sheet slides up with the chat in it.
  useEffect(() => {
    const t = setTimeout(() => void loadChat(), 1200);
    return () => clearTimeout(t);
  }, []);

  // A layer picked near the bottom would be under its own sheet: the canvas moves up to show it. After the time a
  // double tap takes, so the second tap lands where the first one did.
  const editingSheet = view?.id === "edit";
  // biome-ignore lint/correctness/useExhaustiveDependencies: when the selection changes or its sheet settles at another height
  useEffect(() => {
    if (!editingSheet) return;
    const t = setTimeout(() => {
      if (!document.body.matches(".is-panning, .is-dragging")) revealSelection();
    }, 380);
    return () => clearTimeout(t);
  }, [selection, editingSheet, sheetHeight]);

  // The text being edited, above the keyboard: once that's up (it resizes the page), or soon if there's none.
  useEffect(() => {
    if (!editing) return;
    let t = window.setTimeout(() => showEditing(editing), 400);
    const show = () => {
      clearTimeout(t);
      t = window.setTimeout(() => showEditing(editing), 60);
    };
    addEventListener("resize", show);
    return () => {
      clearTimeout(t);
      removeEventListener("resize", show);
    };
  }, [editing]);

  return (
    // `--bar`: the top bar with its line, below the status bar.
    <div className="phone-shell relative flex min-h-0 flex-1 flex-col [--bar:calc(--spacing(11)+1px)]">
      <TopBar />
      <div ref={canvas} className="relative min-h-0 flex-1 overflow-hidden">
        <main className="canvas-area @container absolute inset-0 flex" aria-label="Canvas">
          <Canvas />
          <FollowIndicator />
          <AgentBar />
          <ContextMenuHost />
        </main>
        <AskBar shown={!view && !editing} />
      </div>
      {/* Its room goes on under the top bar, which it covers when there's little left. */}
      <div className="pointer-events-none absolute inset-x-0 top-(--safe-top) bottom-0 z-50 overflow-hidden">
        <Sheet view={view} side={wide} within={canvas} onHeight={setSheetHeight} />
      </div>
    </div>
  );
}
