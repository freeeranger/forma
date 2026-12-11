/**
 * The editor's copy of the design, kept in sync with the server.
 * Manual edits use the LOCAL origin so undo only undoes your own changes.
 * Alongside Yjs updates the socket carries presence (cursors, selections,
 * pages) and agent activity.
 */
import * as Y from "yjs";
import { frameOf, framesOf, framesOnPage, getNode, hasPage, listPages, nodesOf, pageOf, pagesOf, serializeForClipboard, tokensOf } from "@design/core";
import { wsUrl } from "./api";
import { confirmDialog } from "./dialogs/ask";
import { useEditor, type AgentActivity, type AgentStatus } from "./state";

export const doc = new Y.Doc();
export const LOCAL = "local";
const REMOTE = "remote";

export const undoManager = new Y.UndoManager([nodesOf(doc), framesOf(doc), pagesOf(doc), tokensOf(doc)], {
  trackedOrigins: new Set([LOCAL]),
  captureTimeout: 500,
});

doc.on("update", () => {
  useEditor.getState().bumpVersion();
  // Keep the current page valid (deleted by someone else, or the first load).
  const { page, set } = useEditor.getState();
  if ((!page || !hasPage(doc, page)) && pagesOf(doc).length) set({ page: listPages(doc)[0].id });
});

let socket: WebSocket | null = null;
let session: string | null = null;
let retry = 0;
/** Edits made while disconnected: they reach the server only when we reconnect to the same one. */
let unsent = false;
/** The server restarted under us: this doc must never be merged into its new one. */
let stale = false;

type ServerMessage =
  | { type: "hello"; session: string; name: string; mcpUrl: string; client: string; user: { id: string; name: string; color: string }; role: "edit" | "view"; features: { chat: boolean; hosted: boolean; figma: boolean } }
  | { type: "peers"; peers: ReturnType<typeof useEditor.getState>["peers"] }
  | { type: "agent-activity"; activity: Omit<AgentActivity, "at"> }
  | { type: "agent-history"; history: { undo: string | null; redo: string | null } }
  | { type: "notice"; text: string }
  | { type: "agent-status"; statuses: AgentStatus[] }
  | { type: "agent-focus"; agent: string; ids: string[]; note?: string };

export function connect() {
  const ws = new WebSocket(wsUrl());
  ws.binaryType = "arraybuffer";
  socket = ws;

  ws.onmessage = (e) => {
    const st = useEditor.getState();
    if (typeof e.data === "string") {
      const msg = JSON.parse(e.data) as ServerMessage;
      if (msg.type === "hello") {
        // A restarted server has a fresh doc; merging our old state would duplicate everything.
        if (session && session !== msg.session) {
          stale = true;
          ws.close();
          if (!unsent) return location.reload();
          return void recoverAfterRestart();
        }
        const reconnect = session !== null;
        session = msg.session;
        retry = 0;
        st.setServerInfo({ name: msg.name, mcpUrl: msg.mcpUrl });
        st.set({ me: { client: msg.client, user: msg.user, role: msg.role }, features: msg.features });
        if (msg.role === "view") st.set({ tool: "move" });
        if (reconnect && msg.role === "edit") {
          ws.send(Y.encodeStateAsUpdate(doc) as Uint8Array<ArrayBuffer>);
          unsent = false;
        }
        document.title = `${msg.name} · design`;
      } else if (msg.type === "peers") {
        st.set({ peers: msg.peers.filter((p) => p.client !== st.me?.client) });
      } else if (msg.type === "agent-activity") {
        const now = Date.now();
        st.set({ agentActivity: [...st.agentActivity.filter((a) => now - a.at < 4000), { ...msg.activity, at: now }] });
      } else if (msg.type === "agent-history") {
        st.set({ agentHistory: msg.history });
      } else if (msg.type === "notice") {
        st.notify(msg.text);
      } else if (msg.type === "agent-status") {
        st.set({ agentStatus: msg.statuses });
      } else if (msg.type === "agent-focus") {
        showLayers(msg.ids, msg.note ? `${msg.agent}: ${msg.note}` : undefined);
      }
      return;
    }
    if (stale) return;
    Y.applyUpdate(doc, new Uint8Array(e.data), REMOTE);
    st.setLoaded();
  };
  ws.onopen = () => {
    useEditor.getState().setConnected(true);
    sendSelection(useEditor.getState().selection);
    sendPresence();
  };
  ws.onclose = (e) => {
    useEditor.getState().setConnected(false);
    // Access was taken away (removed from the file, link revoked): start over from sign-in.
    if (e.code === 4403 && e.reason === "no access") return location.reload();
    if (stale) return;
    setTimeout(connect, Math.min(10_000, 1000 * 2 ** retry++));
  };
}

doc.on("update", (update: Uint8Array, origin: unknown) => {
  if (origin === REMOTE) return;
  if (socket?.readyState === WebSocket.OPEN && !stale) socket.send(update as Uint8Array<ArrayBuffer>);
  else unsent = true;
});

/**
 * The server restarted while this tab had edits it never received. They can't be merged into the
 * server's reloaded design, so offer them on the clipboard (paste after reloading), then reload.
 */
async function recoverAfterRestart() {
  const page = useEditor.getState().page;
  const frames = page ? framesOnPage(doc, page) : framesOf(doc).toArray();
  const keep = await confirmDialog({
    title: "The design server restarted",
    message:
      "It reloaded the design from its files, without the changes you made while it was unreachable. " +
      "Copy your version of this page's frames, reload, then paste (Ctrl/Cmd+V) to bring them back as new frames.",
    confirm: "Copy my version and reload",
    cancel: "Reload without them",
  });
  if (keep && frames.length) {
    const html = serializeForClipboard(doc, frames);
    try {
      await navigator.clipboard.write([new ClipboardItem({
        "text/html": new Blob([html], { type: "text/html" }),
        "text/plain": new Blob([html], { type: "text/plain" }),
      })]);
    } catch {
      // No clipboard access: keep a copy the reloaded page offers to paste.
      try {
        sessionStorage.setItem("design-recovered", html);
      } catch {
        // nothing more we can do
      }
    }
  }
  location.reload();
}

const send = (msg: object) => {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg));
};

export function sendSelection(ids: string[]) {
  send({ type: "selection", ids });
}

let cursor: { x: number; y: number } | null = null;
let presenceTimer: number | null = null;
/** Share the pointer (in canvas coordinates) and page, at most ~20 times a second. */
export function sendPresence(next?: { x: number; y: number } | null) {
  if (next !== undefined) cursor = next;
  if (presenceTimer !== null) return;
  presenceTimer = window.setTimeout(() => {
    presenceTimer = null;
    send({ type: "presence", cursor, page: useEditor.getState().page });
  }, 50);
}

export function agentUndo(redo = false) {
  send({ type: redo ? "agent-redo" : "agent-undo" });
}

/** An agent asked to show these layers: go to their page, select them and bring them into view. */
export function showLayers(ids: string[], note?: string) {
  const alive = ids.filter((id) => getNode(doc, id));
  if (!alive.length) return;
  const frame = frameOf(doc, alive[0]);
  const page = frame ? pageOf(doc, frame) : undefined;
  void import("./page").then(({ goToPage }) => {
    if (page) goToPage(page, { select: alive });
    else useEditor.getState().select(alive);
    void import("./commands").then(({ zoomToSelection }) => requestAnimationFrame(() => requestAnimationFrame(() => zoomToSelection())));
  });
  if (note) useEditor.getState().notify(note);
}
