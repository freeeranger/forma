/**
 * Live sync between a design's doc and the editors that have it open.
 *
 * Binary messages are Yjs updates (both directions; ignored from viewers).
 * Text messages are JSON control messages (see ClientMessage/ServerMessage):
 * presence (cursor, selection, page), agent activity and the agent undo stack.
 */
import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import * as Y from "yjs";
import type { ChatSummary } from "@forma/core";
import type { AgentActivity, AgentHistoryState, AgentStatus } from "./agent";

export type Role = "edit" | "view";
export type User = { id: string; name: string; color: string };

export type ClientMessage =
  | { type: "selection"; ids: string[] }
  | { type: "presence"; cursor: { x: number; y: number } | null; page: string | null }
  | { type: "agent-undo" }
  | { type: "agent-redo" }
  /** Answered with a pong once everything sent before it is applied (messages are handled in order). */
  | { type: "ping"; id: number };

export type Peer = User & {
  client: string;
  cursor: { x: number; y: number } | null;
  page: string | null;
  selection: string[];
};

export type ServerMessage =
  | { type: "hello"; session: string; name: string; mcpUrl: string; client: string; user: User; role: Role; features: Features }
  | { type: "peers"; peers: Peer[] }
  | { type: "agent-activity"; activity: AgentActivity }
  | { type: "agent-history"; history: AgentHistoryState }
  | { type: "notice"; text: string }
  /** What each agent is working on right now (empty when none). */
  | { type: "agent-status"; statuses: AgentStatus[] }
  /** An agent asks editors to show these layers (select them and bring them into view). */
  | { type: "agent-focus"; agent: string; ids: string[]; note?: string }
  /** One of this person's chats started or finished a reply, or was deleted (only their devices hear it). */
  | { type: "chat"; chat: ChatSummary & { deleted?: true } };

export type Features = { chat: boolean; hosted: boolean; figma: boolean };

type Client = {
  ws: WebSocket;
  id: string;
  user: User;
  role: Role;
  selection: string[];
  cursor: Peer["cursor"];
  page: string | null;
  at: number;
  /** Re-checks this connection's access (hosted mode); null = no access any more. */
  recheck?: () => Role | null;
};
const MAX_CONTROL_MESSAGE = 64 * 1024;

const COLORS = ["#e8590c", "#0ca678", "#7048e8", "#d6336c", "#1c7ed6", "#f59f00", "#2f9e44", "#ae3ec9"];
let guestCount = 0;

export function guestUser(): User {
  guestCount++;
  return { id: `guest-${guestCount}`, name: `Guest ${guestCount}`, color: COLORS[(guestCount - 1) % COLORS.length] };
}
export const colorFor = (seed: string) => COLORS[[...seed].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORS.length];

export type SyncOptions = {
  name: () => string;
  mcpUrl: string;
  features: Features;
  history: () => AgentHistoryState;
  statuses?: () => AgentStatus[];
  onAgentUndo: () => void;
  onAgentRedo: () => void;
};

export class SyncHub {
  private wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024 });
  private clients = new Map<WebSocket, Client>();
  private peersTimer: NodeJS.Timeout | null = null;
  /** Changes on every server start, so editors reload instead of merging stale state. */
  readonly session = randomUUID();

  constructor(
    private doc: Y.Doc,
    private opts: SyncOptions,
  ) {
    doc.on("update", (update: Uint8Array, origin: unknown) => {
      for (const [ws] of this.clients) if (ws !== origin && ws.readyState === ws.OPEN) ws.send(update);
    });
  }

  get editorCount() {
    return this.clients.size;
  }

  /** The most recent selection: of `userId` when given, else of whoever acted last. */
  selection(userId?: string): string[] {
    const latest = this.latest(userId);
    return latest?.selection ?? [];
  }

  /** The page the most recently active editor (of `userId`) is looking at. */
  currentPage(userId?: string): string | null {
    return this.latest(userId)?.page ?? null;
  }

  /** When `userId` last did something in this design (0 if not connected). */
  lastActivity(userId: string): number {
    return this.latest(userId)?.at ?? 0;
  }

  private latest(userId?: string): Client | undefined {
    let best: Client | undefined;
    for (const c of this.clients.values()) {
      if (userId && c.user.id !== userId) continue;
      if (!best || c.at > best.at) best = c;
    }
    return best;
  }

  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, user: User, role: Role, recheck?: () => Role | null) {
    this.wss.handleUpgrade(req, socket, head, (ws) => this.onConnection(ws, user, role, recheck));
  }

  /**
   * After sharing changes: close connections that lost access, and ones whose
   * role changed (the editor reconnects and gets its new role).
   */
  revalidate() {
    for (const c of this.clients.values()) {
      if (!c.recheck) continue;
      const role = c.recheck();
      if (role !== c.role) c.ws.close(4403, role ? "access changed" : "no access");
    }
  }

  broadcast(msg: ServerMessage) {
    const text = JSON.stringify(msg);
    for (const [ws] of this.clients) if (ws.readyState === ws.OPEN) ws.send(text);
  }

  /** Only to the connections of one person. */
  sendTo(userId: string, msg: ServerMessage) {
    const text = JSON.stringify(msg);
    for (const [ws, c] of this.clients) if (c.user.id === userId && ws.readyState === ws.OPEN) ws.send(text);
  }

  /** Close every connection (the design is being unloaded or access changed). */
  closeAll(code = 1001, reason = "closing") {
    for (const [ws] of this.clients) ws.close(code, reason);
  }

  private schedulePeers() {
    if (this.peersTimer) return;
    this.peersTimer = setTimeout(() => {
      this.peersTimer = null;
      const peers: Peer[] = [...this.clients.values()].map((c) => ({
        ...c.user,
        client: c.id,
        cursor: c.cursor,
        page: c.page,
        selection: c.selection,
      }));
      this.broadcast({ type: "peers", peers });
    }, 40);
  }

  private onConnection(ws: WebSocket, user: User, role: Role, recheck?: () => Role | null) {
    const client: Client = {
      ws,
      id: randomUUID().slice(0, 8),
      user,
      role,
      selection: [],
      cursor: null,
      page: null,
      at: Date.now(),
      recheck,
    };
    this.clients.set(ws, client);
    // A protocol error from one client must not take the server down.
    ws.on("error", () => ws.terminate());
    const send = (msg: ServerMessage) => ws.send(JSON.stringify(msg));
    send({
      type: "hello",
      session: this.session,
      name: this.opts.name(),
      mcpUrl: this.opts.mcpUrl,
      client: client.id,
      user,
      role,
      features: this.opts.features,
    });
    send({ type: "agent-history", history: this.opts.history() });
    const statuses = this.opts.statuses?.() ?? [];
    if (statuses.length) send({ type: "agent-status", statuses });
    ws.send(Y.encodeStateAsUpdate(this.doc));
    this.schedulePeers();

    ws.on("message", (data, isBinary) => {
      try {
        if (isBinary) {
          if (role !== "edit") return; // viewers can't change the design
          const buf = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
          Y.applyUpdate(this.doc, new Uint8Array(buf), ws);
          client.at = Date.now();
          return;
        }
        const size = Array.isArray(data) ? data.reduce((n, b) => n + b.length, 0) : (data as Buffer | ArrayBuffer).byteLength;
        if (size > MAX_CONTROL_MESSAGE) return ws.close(1009, "message too large");
        const msg = JSON.parse(String(data)) as ClientMessage;
        if (msg.type === "selection" && Array.isArray(msg.ids)) {
          client.selection = msg.ids.slice(0, 1000).map((id) => String(id).slice(0, 64));
          client.at = Date.now();
          this.schedulePeers();
        } else if (msg.type === "presence") {
          const c = msg.cursor;
          client.cursor = c && Number.isFinite(c.x) && Number.isFinite(c.y) ? { x: c.x, y: c.y } : null;
          if (typeof msg.page === "string" && msg.page !== client.page) client.at = Date.now();
          client.page = typeof msg.page === "string" ? msg.page.slice(0, 64) : null;
          this.schedulePeers();
        } else if (msg.type === "agent-undo" && role === "edit") this.opts.onAgentUndo();
        else if (msg.type === "agent-redo" && role === "edit") this.opts.onAgentRedo();
        else if (msg.type === "ping" && Number.isFinite(msg.id)) ws.send(JSON.stringify({ type: "pong", id: msg.id }));
      } catch (e) {
        console.warn("[design] bad message from editor:", (e as Error).message);
      }
    });
    ws.on("close", () => {
      this.clients.delete(ws);
      this.schedulePeers();
    });
  }
}
