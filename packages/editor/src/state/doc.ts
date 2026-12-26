/**
 * The editor's copy of the design, kept in sync with the server.
 * Manual edits use the LOCAL origin so undo only undoes your own changes.
 * Alongside Yjs updates the socket carries presence (cursors, selections,
 * pages) and agent activity.
 */
import * as Y from "yjs";
import {
  type ChatSummary,
  frameOf,
  framesOf,
  framesOnPage,
  getNode,
  hasPage,
  listPages,
  nodesOf,
  pageOf,
  pagesOf,
  serializeForClipboard,
  tokensOf,
} from "@forma/core";
import { wsUrl } from "../lib/api";
import { confirmDialog } from "../dialogs/ask";
import { BRAND } from "../ui/brand";
import { useEditor, type AgentActivity, type AgentStatus } from "./store";

export const doc = new Y.Doc();
export const LOCAL = "local";
const REMOTE = "remote";

export const undoManager = new Y.UndoManager([nodesOf(doc), framesOf(doc), pagesOf(doc), tokensOf(doc)], {
  trackedOrigins: new Set([LOCAL]),
  captureTimeout: 500,
});

/** Did a transaction change anything (what makes Yjs emit an update)? */
const hasContent = (tr: Y.Transaction) =>
  tr.deleteSet.clients.size > 0 || [...tr.afterState].some(([client, clock]) => tr.beforeState.get(client) !== clock);

// afterTransaction, not "update": Yjs encodes every transaction for "update" listeners (see applyRemote).
doc.on("afterTransaction", (tr: Y.Transaction) => {
  if (applyingRemote && tr.origin !== REMOTE && hasContent(tr)) missedLocal = true;
  if (!hasContent(tr)) return;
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
  | {
      type: "hello";
      session: string;
      name: string;
      mcpUrl: string;
      client: string;
      user: { id: string; name: string; color: string };
      role: "edit" | "view";
      features: { chat: boolean; hosted: boolean; figma: boolean };
    }
  | { type: "peers"; peers: ReturnType<typeof useEditor.getState>["peers"] }
  | { type: "agent-activity"; activity: Omit<AgentActivity, "at"> }
  | { type: "agent-history"; history: { undo: string | null; redo: string | null } }
  | { type: "notice"; text: string }
  | { type: "agent-status"; statuses: AgentStatus[] }
  | { type: "agent-focus"; agent: string; ids: string[]; note?: string }
  | { type: "chat"; chat: ChatSummary & { deleted?: true } }
  | { type: "pong"; id: number };

// ---------- settled: for tests (and anything that needs "the server and I agree now") ----------

const pongs = new Map<number, () => void>();
let pingId = 0;

/**
 * Resolves once the server has applied everything this editor sent, and this editor has what the server sent
 * before. False if that didn't happen (not connected, or no answer in time).
 */
export function roundTrip(timeoutMs = 5000): Promise<boolean> {
  return new Promise((resolve) => {
    if (socket?.readyState !== WebSocket.OPEN) return resolve(false);
    const id = ++pingId;
    const timer = setTimeout(() => {
      pongs.delete(id);
      resolve(false);
    }, timeoutMs);
    pongs.set(id, () => {
      clearTimeout(timer);
      resolve(true);
    });
    socket.send(JSON.stringify({ type: "ping", id }));
  });
}

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/**
 * Settled: in sync with the server, and the view has stopped moving (the camera unchanged over
 * two frames, so glides and Follow AI moves are done). End-to-end tests wait on this instead of sleeping.
 */
async function settled(): Promise<void> {
  await roundTrip();
  let last = "";
  for (let i = 0; i < 120; i++) {
    await frame();
    const c = JSON.stringify(useEditor.getState().camera);
    if (c === last) break;
    last = c;
  }
  await frame();
}
(window as unknown as { __formaSettled: () => Promise<void> }).__formaSettled = settled;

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
        document.title = `${msg.name} · ${BRAND}`;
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
      } else if (msg.type === "chat") {
        st.set({ chatNews: msg.chat });
      } else if (msg.type === "pong") {
        pongs.get(msg.id)?.();
        pongs.delete(msg.id);
      } else if (msg.type === "agent-focus") {
        showLayers(msg.ids, msg.note ? `${msg.agent}: ${msg.note}` : undefined);
      }
      return;
    }
    if (stale) return;
    applyRemote(new Uint8Array(e.data));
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
    reconnecting = window.setTimeout(connect, Math.min(10_000, 1000 * 2 ** retry++));
  };
}

let reconnecting = 0;
/**
 * Back from sleep, another app or another network: connect again now rather than when the timer gets to it.
 * A phone's connection may be gone without anyone having said so, so an open one has to answer.
 */
async function comeBack() {
  if (document.visibilityState !== "visible" || stale || !session) return;
  const was = socket;
  if (was?.readyState === WebSocket.CONNECTING) return;
  if (was?.readyState === WebSocket.OPEN) {
    if ((await roundTrip(4000)) || socket !== was || was.readyState !== WebSocket.OPEN) return;
    // Closing a dead connection takes a while to be noticed: leave it behind.
    was.onclose = null;
    was.close();
    useEditor.getState().setConnected(false);
  }
  clearTimeout(reconnecting);
  retry = 0;
  connect();
}
addEventListener("online", () => void comeBack());
document.addEventListener("visibilitychange", () => void comeBack());

const sendUpdate = (update: Uint8Array, origin: unknown) => {
  if (origin === REMOTE) return;
  if (socket?.readyState === WebSocket.OPEN && !stale) socket.send(update as Uint8Array<ArrayBuffer>);
  else unsent = true;
};
doc.on("update", sendUpdate);

let applyingRemote = false;
/** A local edit made while a remote update was applied (by an observer): it wasn't sent on its own. */
let missedLocal = false;
/**
 * Apply an update from the server. Nothing is sent back for it, so the "update" listener is off
 * meanwhile: Yjs would otherwise encode the whole update again just to hand it to us (for a big
 * design's first load, a third of a second).
 */
function applyRemote(update: Uint8Array) {
  applyingRemote = true;
  missedLocal = false;
  doc.off("update", sendUpdate);
  try {
    Y.applyUpdate(doc, update, REMOTE);
  } finally {
    doc.on("update", sendUpdate);
    applyingRemote = false;
  }
  if (missedLocal) sendUpdate(Y.encodeStateAsUpdate(doc), LOCAL);
}

/**
 * The server restarted while this tab had edits it never received. They can't be merged into the
 * server's reloaded design, so offer them on the clipboard (paste after reloading), then reload.
 */
async function recoverAfterRestart() {
  const page = useEditor.getState().page;
  const frames = page ? framesOnPage(doc, page) : framesOf(doc).toArray();
  const keep = await confirmDialog({
    title: "The Forma server restarted",
    message:
      "It reloaded the design from its files, without the changes you made while it was unreachable. " +
      "Copy your version of this page's frames, reload, then paste (Ctrl/Cmd+V) to bring them back as new frames.",
    confirm: "Copy my version and reload",
    cancel: "Reload without them",
  });
  if (keep && frames.length) {
    const html = serializeForClipboard(doc, frames);
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([html], { type: "text/plain" }),
        }),
      ]);
    } catch {
      // No clipboard access: keep a copy the reloaded page offers to paste.
      try {
        sessionStorage.setItem("forma-recovered", html);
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
    void import("../commands/editing").then(({ zoomToSelection }) =>
      requestAnimationFrame(() => requestAnimationFrame(() => zoomToSelection())),
    );
  });
  if (note) useEditor.getState().notify(note);
}
