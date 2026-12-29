/**
 * A chat with the AI as people see it: the transcript's items, the events a reply streams, and how
 * events change the transcript. The server keeps each conversation (packages/server/src/chat/chats.ts)
 * and applies every event as it happens; each editor attached to it applies the same events to its copy,
 * so all of a person's devices show the same conversation, whichever of them started the reply.
 */
import type * as Y from "yjs";
import { attrsOf, frameOf, getNode, isFrame, layerName, nodesOf, parentOf, textContent } from "./doc";
import { FIRST_PROFILE, type ProfileName } from "./profiles";

export type ChatPart =
  | { kind: "text"; text: string }
  /** `start` / `ms`: when thinking began and how long it took ("Thought for 4s"). */
  | { kind: "thinking"; text: string; start?: number; ms?: number }
  /**
   * A tool call in plain words (server/src/chat/steps.ts): `title` when done, `doing` while it runs,
   * `failed`; `look`: it only looked around (shown quietly, runs of them folded together).
   */
  | {
      kind: "tool";
      id: string;
      name?: string;
      title: string;
      doing?: string;
      failed?: string;
      look?: boolean;
      status: "running" | "ok" | "error";
      summary?: string;
    }
  /** Claude Code (full access) asks before using a tool: `title` "Run this command?", `detail` the command. */
  | { kind: "ask"; id: string; title: string; detail: string; status: "waiting" | "allowed" | "denied" | "expired" }
  /** A message the person sent while the reply ran (steering): on its way, or read by the model. */
  | { kind: "steer"; id: string; text: string; status: "sending" | "read" };

/** "auth": the key was rejected; "setup": no key or model yet; "images": the model can't read images. */
export type ChatErrorCode = "auth" | "setup" | "images";

/** Who a reply is from: the model ("Opus 5.5"), where that's known, and the profile it was asked with, by someone who has several. */
export type AnsweredBy = { model?: string; profile?: ProfileName };

export type ChatItem =
  /** `images`: thumbnails of the images attached to it. */
  | { id: string; role: "user"; text: string; images?: string[] }
  /**
   * `changed`: layers this turn's edits touched (for "Show" and "Undo" under the reply); `made`: which of
   * them are new; `removed`: names of layers it deleted; `summary`: "Made Landing"; `undone`: undone from here.
   */
  | ({
      id: string;
      role: "assistant";
      parts: ChatPart[];
      changed?: string[];
      made?: string[];
      removed?: string[];
      summary?: string;
      undone?: boolean;
    } & AnsweredBy)
  | { id: string; role: "notice"; text: string }
  /** From the model that failed. */
  | ({ id: string; role: "error"; text: string; code?: ChatErrorCode } & AnsweredBy);

/** A tool call in plain words (server/src/chat/steps.ts). */
export type ChatStep = { title: string; doing?: string; failed?: string; look?: boolean };

/** What a running reply streams. Every one changes the transcript through `applyChatEvent`. */
export type ChatEvent =
  | { type: "text" | "thinking"; delta: string }
  | ({ type: "tool"; id: string; name: string } & ChatStep)
  | { type: "tool-result"; id: string; ok: boolean; summary: string }
  /** Claude Code with full access asks before using one of its tools… */
  | { type: "permission"; id: string; title: string; detail: string }
  /** …and a device of the person's answered. */
  | { type: "answered"; id: string; status: "allowed" | "denied" | "expired" }
  | { type: "notice"; id: string; text: string }
  /** The person sent this while the reply ran, to steer it. */
  | { type: "steer"; id: string; text: string }
  /** The model read these messages (`steered`), or the reply ended before it could, so they go back to the person's queue. */
  | { type: "steered" | "unsteered"; ids: string[] }
  /** Layers the turn's edits touched. */
  | { type: "changed"; ids: string[] }
  | { type: "error"; id: string; message: string; code?: ChatErrorCode }
  /** The reply ended: what it did, now that it's done. */
  | ({ type: "end"; stop: string } & TurnResult);

/** A conversation, whole: what a device gets when it attaches to one (events follow while it runs). */
export type ChatView = {
  id: string;
  items: ChatItem[];
  at: number;
  running: boolean;
  /** The message whose images the server still has in full, so it can be sent again. */
  resend: string | null;
};

/** A row of the past-chats list. */
export type ChatSummary = { id: string; title: string; at: number; running: boolean };

/** What the stream of a conversation carries: first all of it, then each event while a reply runs. */
export type ChatMessage = ({ type: "chat" } & ChatView) | ChatEvent;

/** The message that hands an @ai comment to the AI: it says which thread to answer. */
export const commentRequest = (id: string, text: string) =>
  `Handle comment #${id}: "${text}". Make the change, then reply to the comment and resolve it.`;
const COMMENT = /^Handle comment #(\S+): "([\s\S]*)"\. Make the change, then reply to the comment and resolve it\.$/;
/** The comment such a message is about, which is what people see of it; null for any other message. */
export function commentAsked(message: string): { id: string; text: string } | null {
  const m = COMMENT.exec(message.trim());
  return m && { id: m[1], text: m[2] };
}

/** A message in one line, to name something by: a chat, a step to undo. (Of a comment, what it asks.) */
export function messageLine(message: string): string {
  const said = commentAsked(message)?.text ?? message;
  return (said === message ? said : said.replace(/^\s*@ai\b[\s,:]*/i, "") || said).replace(/\s+/g, " ").trim();
}

const sameProfile = (a: AnsweredBy, b: AnsweredBy) => (a.profile?.id ?? FIRST_PROFILE) === (b.profile?.id ?? FIRST_PROFILE);

/** What to call who goes on, when that isn't who answered last: another model, or the same one of another profile. */
export function takeover(last: AnsweredBy, next: AnsweredBy): string | null {
  if (sameProfile(last, next)) return last.model && next.model && last.model !== next.model ? next.model : null;
  return [next.profile?.name, next.model].filter(Boolean).join(" · ") || null;
}

/**
 * Where someone else took over the conversation: their name, by the id of the message they were first asked (or of
 * their reply, when they went on with a message another one had started on). `last`: who the conversation is with now.
 */
export function takeovers(items: ChatItem[]): { at: Map<string, string>; last?: AnsweredBy } {
  const at = new Map<string, string>();
  let last: AnsweredBy | undefined;
  let asked: string | undefined;
  for (const it of items) {
    if (it.role === "user") asked = it.id;
    else if (it.role === "assistant" || it.role === "error") {
      const name = last && takeover(last, it);
      if (name) at.set(asked ?? it.id, name);
      // (One whose model wasn't known counts as the one before it.)
      last = { model: it.model ?? (last && sameProfile(last, it) ? last.model : undefined), profile: it.profile };
      asked = undefined;
    }
  }
  return { at, last };
}

export const chatTitle = (items: ChatItem[]): string =>
  messageLine((items.find((it) => it.role === "user") as { text: string } | undefined)?.text ?? "") || "New chat";

// ---------- events ----------

/** Thinking ends when anything else starts (or the turn ends): record how long it took. */
const open = (p: ChatPart) => p.kind === "thinking" && !!p.start && p.ms === undefined;
const seal = (parts: ChatPart[], now: number): ChatPart[] =>
  parts.some(open) ? parts.map((p) => (p.kind === "thinking" && open(p) ? { ...p, ms: Math.max(0, now - p.start!) } : p)) : parts;

type Assistant = Extract<ChatItem, { role: "assistant" }>;

/** The latest reply, changed (events always belong to it). */
function patchReply(items: ChatItem[], fn: (it: Assistant) => Assistant): ChatItem[] {
  const i = items.findLastIndex((it) => it.role === "assistant");
  if (i < 0) return items;
  const next = [...items];
  next[i] = fn(items[i] as Assistant);
  return next;
}

/** The transcript after an event. Pure: the same events give the same transcript everywhere. */
export function applyChatEvent(items: ChatItem[], e: ChatEvent, now = Date.now()): ChatItem[] {
  const parts = (fn: (p: ChatPart[]) => ChatPart[]) => patchReply(items, (it) => ({ ...it, parts: fn(it.parts) }));
  switch (e.type) {
    case "text":
    case "thinking":
      return parts((list) => {
        const last = list[list.length - 1];
        if (last?.kind === e.type) return [...list.slice(0, -1), { ...last, text: last.text + e.delta }];
        return [
          ...seal(list, now),
          e.type === "thinking" ? { kind: "thinking", text: e.delta, start: now } : { kind: "text", text: e.delta },
        ];
      });
    case "tool":
      return parts((list) => [
        ...seal(list, now),
        { kind: "tool", id: e.id, name: e.name, title: e.title, doing: e.doing, failed: e.failed, look: e.look, status: "running" },
      ]);
    case "tool-result":
      return parts((list) =>
        list.map((p) => (p.kind === "tool" && p.id === e.id ? { ...p, status: e.ok ? "ok" : "error", summary: e.summary } : p)),
      );
    case "permission":
      return parts((list) => [...seal(list, now), { kind: "ask", id: e.id, title: e.title, detail: e.detail, status: "waiting" }]);
    case "answered":
      return parts((list) => list.map((p) => (p.kind === "ask" && p.id === e.id ? { ...p, status: e.status } : p)));
    case "steer":
      // Sent from this device: it's there already.
      if (items.some((it) => it.role === "assistant" && it.parts.some((p) => p.kind === "steer" && p.id === e.id))) return items;
      return parts((list) => [...seal(list, now), { kind: "steer", id: e.id, text: e.text, status: "sending" }]);
    case "steered":
      return parts((list) => list.map((p) => (p.kind === "steer" && e.ids.includes(p.id) ? { ...p, status: "read" } : p)));
    case "unsteered":
      return parts((list) => list.filter((p) => !(p.kind === "steer" && e.ids.includes(p.id))));
    case "changed":
      return patchReply(items, (it) => ({ ...it, changed: [...new Set([...(it.changed ?? []), ...e.ids])] }));
    case "notice":
      return [...items, { id: e.id, role: "notice", text: e.text }];
    case "error": {
      const { model, profile } = items.findLast((it) => it.role === "assistant") ?? {};
      return [...items, { id: e.id, role: "error", text: e.message, code: e.code, model, ...(profile ? { profile } : {}) }];
    }
    case "end":
      return settleItems(
        patchReply(items, (it) => ({ ...it, ...(e.summary ? { made: e.made, removed: e.removed, summary: e.summary } : {}) })),
        now,
      );
  }
}

/** A transcript nothing runs in: no reply without content, no thinking still counting, no question that can't be answered. */
export function settleItems(items: ChatItem[], now = Date.now()): ChatItem[] {
  return items
    .filter((it) => it.role !== "assistant" || it.parts.length > 0)
    .map((it) => {
      if (it.role !== "assistant") return it;
      if (!it.parts.some((p) => open(p) || (p.kind === "ask" && p.status === "waiting"))) return it;
      return {
        ...it,
        parts: seal(it.parts, now).map((p) => (p.kind === "ask" && p.status === "waiting" ? { ...p, status: "expired" as const } : p)),
      };
    });
}

// ---------- what a turn did ----------

/** Every layer at the start of a turn: its name and parent (for what the turn deletes). */
export type LayerSnapshot = Map<string, { name: string; parent: string | null }>;
export type TurnResult = { made?: string[]; removed?: string[]; summary?: string };

export function layerSnapshot(doc: Y.Doc): LayerSnapshot {
  const out: LayerSnapshot = new Map();
  for (const [id, n] of nodesOf(doc)) {
    if (n.get("type") === "text") continue;
    out.set(id, { name: nameOf(doc, id) ?? "", parent: parentOf(n) });
  }
  return out;
}

const clip = (s: string, n = 28) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** A layer as a person names it: its name, else its text in quotes, else nothing. */
function nameOf(doc: Y.Doc, id: string): string | null {
  const n = getNode(doc, id);
  if (!n) return null;
  const name = attrsOf(n)?.get("data-name");
  if (name) return clip(name);
  const text = textContent(doc, id, 28);
  return text ? `“${text}”` : null;
}

/** "Landing", "Landing and Pricing", or "3 frames": names only when they're few and all known. */
function list(names: (string | null)[], what: string): string {
  if (names.length === 1 && names[0]) return names[0];
  if (names.length === 2 && names[0] && names[1]) return `${names[0]} and ${names[1]}`;
  return `${names.length} ${what}${names.length === 1 ? "" : "s"}`;
}

type Turn = { changed?: string[]; made?: string[] };

/** New layers at the top of what the turn made (not their insides). */
export function madeRoots(doc: Y.Doc, turn: Turn): string[] {
  const made = new Set(turn.made ?? []);
  return [...made].filter((id) => {
    const n = getNode(doc, id);
    if (!n) return false;
    const parent = parentOf(n);
    return !parent || !made.has(parent);
  });
}

/** Layers that existed before and were changed (not just given new children). */
export function editedLayers(doc: Y.Doc, turn: Turn): string[] {
  const made = new Set(turn.made ?? []);
  const hosts = new Set(madeRoots(doc, turn).map((id) => parentOf(getNode(doc, id)!)));
  return (turn.changed ?? []).filter((id) => !made.has(id) && !hosts.has(id) && !!getNode(doc, id));
}

/**
 * When a turn ends: which of its changed layers are new, which layers it deleted (top-most, with their
 * names, since they're gone), and the sentence for the row under the reply. `deletes`: it ran a step that
 * can delete, so layers the person deleted meanwhile aren't taken for the AI's doing.
 */
export function turnResult(doc: Y.Doc, changed: string[], before: LayerSnapshot, deletes: boolean): TurnResult {
  const alive = (id: string) => !!getNode(doc, id);
  const made = changed.filter((id) => !before.has(id));
  const removed: string[] = [];
  const removedParents = new Set<string>();
  if (deletes) {
    for (const [id, b] of before) {
      if (alive(id)) continue;
      if (b.parent && before.has(b.parent) && !alive(b.parent)) continue; // inside something else that went
      removed.push(b.name || "");
      if (b.parent) removedParents.add(b.parent);
    }
  }
  const turn = { changed, made };
  const roots = madeRoots(doc, turn);
  const names = (ids: string[]) => ids.map((id) => nameOf(doc, id));
  const frames = roots.filter((id) => isFrame(getNode(doc, id)));
  const added = roots.filter((id) => !isFrame(getNode(doc, id)));
  const edited = editedLayers(doc, turn).filter((id) => !removedParents.has(id));
  const phrases: string[] = [];
  if (frames.length) phrases.push(`made ${list(names(frames), "frame")}`);
  if (added.length) phrases.push(`added ${list(names(added), "layer")}`);
  if (edited.length) {
    const inFrames = new Set(edited.map((id) => frameOf(doc, id)));
    const [frame] = inFrames;
    const where = edited.length > 2 && inFrames.size === 1 && frame && !edited.includes(frame) ? ` in ${clip(layerName(doc, frame))}` : "";
    phrases.push(`changed ${list(names(edited), "layer")}${where}`);
  }
  if (removed.length)
    phrases.push(
      `deleted ${list(
        removed.map((n) => n || null),
        "layer",
      )}`,
    );
  const sentence = phrases.join(", ");
  return { made, removed, summary: sentence ? sentence[0].toUpperCase() + sentence.slice(1) : undefined };
}
