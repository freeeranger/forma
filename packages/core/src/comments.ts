/**
 * Comments pinned to the canvas. A comment sits on a frame (at an offset in
 * frame pixels, so it moves with the frame) and optionally points at a layer.
 * Mentioning @ai addresses it to agents: they read open @ai comments with
 * comments, make the change, reply and resolve.
 */
import * as Y from "yjs";
import { framesOf, getNode } from "./doc";
import { newId } from "./ids";
import { pageOf } from "./pages";

export type Reply = { id: string; author: string; text: string; at: number; ai: boolean };
export type Comment = {
  id: string;
  /** Frame the pin sits on; null for a pin on the empty canvas (x/y are then canvas coordinates). */
  frame: string | null;
  /** Layer the comment is about, if any. */
  target: string | null;
  page: string | null;
  x: number;
  y: number;
  author: string;
  text: string;
  at: number;
  resolved: boolean;
  /** Written by an agent (shown with an AI badge). */
  ai: boolean;
  replies: Reply[];
};

type YComment = Y.Map<unknown>;
export const commentsOf = (doc: Y.Doc) => doc.getMap<YComment>("comments");

export const mentionsAI = (text: string) => /(^|[^\w@])@ai\b/i.test(text);

function toReply(m: Y.Map<unknown>): Reply {
  return {
    id: String(m.get("id")),
    author: String(m.get("author") ?? ""),
    text: String(m.get("text") ?? ""),
    at: Number(m.get("at") ?? 0),
    ai: m.get("ai") === true,
  };
}

export function readComment(doc: Y.Doc, id: string): Comment | undefined {
  const m = commentsOf(doc).get(id);
  if (!m) return undefined;
  const frame = (m.get("frame") as string | null) ?? null;
  return {
    id,
    frame,
    target: (m.get("target") as string | null) ?? null,
    // A pin on a frame is on that frame's page, wherever the frame has moved since.
    page: frame && getNode(doc, frame) ? (pageOf(doc, frame) ?? null) : ((m.get("page") as string | null) ?? null),
    x: Number(m.get("x") ?? 0),
    y: Number(m.get("y") ?? 0),
    author: String(m.get("author") ?? ""),
    text: String(m.get("text") ?? ""),
    at: Number(m.get("at") ?? 0),
    resolved: m.get("resolved") === true,
    ai: m.get("ai") === true,
    replies: ((m.get("replies") as Y.Array<Y.Map<unknown>> | undefined)?.toArray() ?? []).map(toReply),
  };
}

export type CommentFilter = { includeResolved?: boolean; page?: string; aiOnly?: boolean };

/** Comments oldest first. `aiOnly` keeps threads whose latest human message mentions @ai. */
export function listComments(doc: Y.Doc, filter: CommentFilter = {}): Comment[] {
  return [...commentsOf(doc).keys()]
    .map((id) => readComment(doc, id)!)
    .filter((c) => (filter.includeResolved || !c.resolved) && (!filter.page || c.page === filter.page))
    .filter((c) => !filter.aiOnly || needsAI(c))
    .sort((a, b) => a.at - b.at);
}

/** An open thread whose latest human message mentions @ai and has no agent reply after it. */
export function needsAI(c: Comment): boolean {
  if (c.resolved) return false;
  const messages = [{ text: c.text, ai: c.ai }, ...c.replies];
  const last = messages[messages.length - 1];
  return !last.ai && messages.some((m) => !m.ai && mentionsAI(m.text));
}

export type NewComment = {
  frame: string | null;
  target?: string | null;
  page?: string | null;
  x: number;
  y: number;
  author: string;
  text: string;
  ai?: boolean;
};

export function addComment(doc: Y.Doc, c: NewComment, origin: unknown): string {
  const text = c.text.trim();
  if (!text) throw new Error("A comment needs some text.");
  if (c.frame && !framesOf(doc).toArray().includes(c.frame)) throw new Error(`Unknown frame "${c.frame}".`);
  if (c.target && !getNode(doc, c.target)) throw new Error(`Unknown layer "${c.target}".`);
  const id = newId("c");
  doc.transact(() => {
    const m = new Y.Map<unknown>();
    m.set("id", id);
    m.set("frame", c.frame);
    m.set("target", c.target ?? null);
    m.set("page", c.page ?? (c.frame ? (pageOf(doc, c.frame) ?? null) : null));
    m.set("x", Math.round(c.x));
    m.set("y", Math.round(c.y));
    m.set("author", c.author);
    m.set("text", text);
    m.set("at", Date.now());
    m.set("resolved", false);
    m.set("ai", c.ai === true);
    m.set("replies", new Y.Array<Y.Map<unknown>>());
    commentsOf(doc).set(id, m);
  }, origin);
  return id;
}

function requireComment(doc: Y.Doc, id: string): YComment {
  const m = commentsOf(doc).get(id);
  if (!m) throw new Error(`Unknown comment "${id}". Call comments to see them.`);
  return m;
}

export function replyToComment(doc: Y.Doc, id: string, r: { author: string; text: string; ai?: boolean }, origin: unknown): string {
  const m = requireComment(doc, id);
  const text = r.text.trim();
  if (!text) throw new Error("A reply needs some text.");
  const rid = newId("r");
  doc.transact(() => {
    const reply = new Y.Map<unknown>();
    reply.set("id", rid);
    reply.set("author", r.author);
    reply.set("text", text);
    reply.set("at", Date.now());
    reply.set("ai", r.ai === true);
    (m.get("replies") as Y.Array<Y.Map<unknown>>).push([reply]);
  }, origin);
  return rid;
}

export function resolveComment(doc: Y.Doc, id: string, resolved: boolean, origin: unknown) {
  const m = requireComment(doc, id);
  doc.transact(() => m.set("resolved", resolved), origin);
}

export function moveComment(doc: Y.Doc, id: string, pos: { frame: string | null; x: number; y: number }, origin: unknown) {
  const m = requireComment(doc, id);
  doc.transact(() => {
    m.set("frame", pos.frame);
    if (pos.frame) m.set("page", pageOf(doc, pos.frame) ?? null);
    m.set("x", Math.round(pos.x));
    m.set("y", Math.round(pos.y));
  }, origin);
}

export function deleteComment(doc: Y.Doc, id: string, origin: unknown) {
  requireComment(doc, id);
  doc.transact(() => commentsOf(doc).delete(id), origin);
}

/** All comments as plain data (for comments.json). */
export function commentsToJSON(doc: Y.Doc): Comment[] {
  return listComments(doc, { includeResolved: true });
}

/** Replace all comments with saved ones. */
export function loadComments(doc: Y.Doc, comments: Comment[], origin: unknown) {
  doc.transact(() => {
    const map = commentsOf(doc);
    for (const k of [...map.keys()]) map.delete(k);
    for (const c of comments) {
      if (!c || typeof c.id !== "string") continue;
      const m = new Y.Map<unknown>();
      for (const k of ["id", "frame", "target", "page", "x", "y", "author", "text", "at", "resolved", "ai"] as const) {
        m.set(k, c[k] ?? null);
      }
      const replies = new Y.Array<Y.Map<unknown>>();
      replies.push(
        (c.replies ?? []).map((r) => {
          const rm = new Y.Map<unknown>();
          for (const k of ["id", "author", "text", "at", "ai"] as const) rm.set(k, r[k] ?? null);
          return rm;
        }),
      );
      m.set("replies", replies);
      map.set(c.id, m);
    }
  }, origin);
}
