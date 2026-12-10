/**
 * The editor's copy of the design, kept in sync with the local server.
 * Manual edits use the LOCAL origin so undo only undoes your own changes.
 */
import * as Y from "yjs";
import { framesOf, nodesOf } from "@design/core";
import { useEditor } from "./state";

export const doc = new Y.Doc();
export const LOCAL = "local";
const REMOTE = "remote";

export const undoManager = new Y.UndoManager([nodesOf(doc), framesOf(doc)], {
  trackedOrigins: new Set([LOCAL]),
  captureTimeout: 500,
});

doc.on("update", () => useEditor.getState().bumpVersion());

let socket: WebSocket | null = null;
let session: string | null = null;

export function connect() {
  const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
  const ws = new WebSocket(url);
  ws.binaryType = "arraybuffer";
  socket = ws;

  ws.onmessage = (e) => {
    if (typeof e.data === "string") {
      const msg = JSON.parse(e.data);
      if (msg.type === "hello") {
        // A restarted server has a fresh doc; merging our old state would duplicate everything.
        if (session && session !== msg.session) return location.reload();
        const reconnect = session !== null;
        session = msg.session;
        useEditor.getState().setServerInfo({ name: msg.name, mcpUrl: msg.mcpUrl });
        if (reconnect) ws.send(Y.encodeStateAsUpdate(doc) as Uint8Array<ArrayBuffer>);
      } else if (msg.type === "tokens") {
        useEditor.getState().setTokens(msg.css);
      }
      return;
    }
    Y.applyUpdate(doc, new Uint8Array(e.data), REMOTE);
    useEditor.getState().setLoaded();
  };
  ws.onopen = () => {
    useEditor.getState().setConnected(true);
    sendSelection(useEditor.getState().selection);
  };
  ws.onclose = () => {
    useEditor.getState().setConnected(false);
    setTimeout(connect, 1000);
  };
}

doc.on("update", (update: Uint8Array, origin: unknown) => {
  if (origin !== REMOTE && socket?.readyState === WebSocket.OPEN) socket.send(update as Uint8Array<ArrayBuffer>);
});

export function sendSelection(ids: string[]) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "selection", ids }));
}
