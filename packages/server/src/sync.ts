/**
 * Live sync between the server's doc and open editors.
 *
 * Binary messages are Yjs updates (both directions). Text messages are JSON
 * control messages: hello, tokens, and the editor's current selection (which
 * AI agents read via get_selection).
 */
import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import * as Y from "yjs";
import type { DesignStore } from "./store";

export type ClientMessage = { type: "selection"; ids: string[] };
export type ServerMessage =
  | { type: "hello"; session: string; name: string; mcpUrl: string }
  | { type: "tokens"; css: string };

export class SyncServer {
  private wss = new WebSocketServer({ noServer: true });
  private clients = new Set<WebSocket>();
  /** Session id changes on every server start, so editors know to reload instead of merging stale state. */
  readonly session = randomUUID();
  selection: { ids: string[]; at: number } = { ids: [], at: 0 };

  constructor(private store: DesignStore, private mcpUrl: string) {
    store.doc.on("update", (update: Uint8Array, origin: unknown) => {
      for (const ws of this.clients) if (ws !== origin && ws.readyState === ws.OPEN) ws.send(update);
    });
    store.on("tokens", (css) => this.broadcast({ type: "tokens", css }));
    this.wss.on("connection", (ws) => this.onConnection(ws));
  }

  get editorCount() {
    return this.clients.size;
  }

  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    this.wss.handleUpgrade(req, socket, head, (ws) => this.wss.emit("connection", ws, req));
  }

  private broadcast(msg: ServerMessage) {
    const text = JSON.stringify(msg);
    for (const ws of this.clients) if (ws.readyState === ws.OPEN) ws.send(text);
  }

  private onConnection(ws: WebSocket) {
    this.clients.add(ws);
    const send = (msg: ServerMessage) => ws.send(JSON.stringify(msg));
    send({ type: "hello", session: this.session, name: this.store.name, mcpUrl: this.mcpUrl });
    send({ type: "tokens", css: this.store.tokens });
    ws.send(Y.encodeStateAsUpdate(this.store.doc));

    ws.on("message", (data, isBinary) => {
      try {
        if (isBinary) {
          const buf = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
          Y.applyUpdate(this.store.doc, new Uint8Array(buf), ws);
          return;
        }
        const msg = JSON.parse(String(data)) as ClientMessage;
        if (msg.type === "selection" && Array.isArray(msg.ids)) {
          this.selection = { ids: msg.ids.map(String), at: Date.now() };
        }
      } catch (e) {
        console.warn("[design] bad message from editor:", (e as Error).message);
      }
    });
    ws.on("close", () => this.clients.delete(ws));
  }
}
