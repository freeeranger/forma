/**
 * The chat transcript and the streaming connection to the server's agent.
 * The server keeps the model-side conversation; this keeps what's shown, per
 * design in localStorage: the current conversation and a few past ones
 * (History), so a reload or "New chat" loses nothing. Attached images are
 * kept in full only in memory (for "Try again"); the transcript stores
 * thumbnails.
 */
import { create } from "zustand";
import { api, apiUrl } from "../../lib/api";
import { agentUndo } from "../../state/doc";
import { useEditor } from "../../state/store";
import type { Attachment } from "./images";
import { useAiSettings } from "./settings";
import { settle, snapshot } from "./turn";

export type Part =
  | { kind: "text"; text: string }
  /** `start` / `ms`: when thinking began and how long it took, measured here ("Thought for 4s"). */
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
export type Item =
  /** `images`: thumbnails of the images attached to it. */
  | { id: string; role: "user"; text: string; images?: string[] }
  /**
   * `changed`: layers this turn's edits touched (for "Show" and "Undo" under the reply); `made`: which of
   * them are new; `removed`: names of layers it deleted; `summary`: "Made Landing"; `undone`: undone from here.
   */
  | {
      id: string;
      role: "assistant";
      parts: Part[];
      changed?: string[];
      made?: string[];
      removed?: string[];
      summary?: string;
      undone?: boolean;
    }
  | { id: string; role: "notice"; text: string }
  /** code "auth": the key was rejected; "setup": no key or model yet; "images": the model can't read images. */
  | { id: string; role: "error"; text: string; code?: ErrorCode };
export type ErrorCode = "auth" | "setup" | "images";

type ServerEvent =
  | { type: "text" | "thinking"; delta: string }
  | { type: "tool"; id: string; name: string; title: string; doing?: string; failed?: string; look?: boolean }
  | { type: "tool-result"; id: string; ok: boolean; summary: string }
  | { type: "permission"; id: string; title: string; detail: string }
  | { type: "notice"; text: string }
  | { type: "steered" | "unsteered"; ids: string[] }
  | { type: "chat"; id: string }
  | { type: "done"; stop: string }
  | { type: "error"; message: string; code?: ErrorCode };

/** A message waiting to be sent after the reply under way (or handed over from elsewhere in the editor). */
export type Queued = { id: string; text: string; images?: Attachment[] };

/** A past conversation, for the History list. */
export type PastChat = { id: string; title: string; at: number; current: boolean };

type ChatState = {
  items: Item[];
  chatId: string | null;
  busy: boolean;
  /** Past conversations on this design, newest first (the current one included, marked). */
  history: PastChat[];
  send: (text: string, images?: Attachment[]) => Promise<void>;
  /** Send the last message again, e.g. after fixing the key; `withoutImages` after the model refused them. */
  retry: (withoutImages?: boolean) => Promise<void>;
  /** "Try again" on the latest reply: undo its changes if they're still the AI's latest, then ask again. */
  regenerate: () => Promise<void>;
  /** The latest message's images are still here in full (lost on reload): "Try again" can resend them. */
  canResend: (userId: string) => boolean;
  stop: () => void;
  /** Answer Claude Code's question (allow or deny what it asked to do). */
  answer: (id: string, allow: boolean) => Promise<void>;
  /** Start a new conversation; the current one stays in History. */
  reset: () => void;
  open: (id: string) => void;
  remove: (id: string) => void;
  /**
   * Messages waiting their turn, sent in order as soon as the chat can: after setup if it needs it, and
   * after the reply under way. Queued from the message box (Alt+Enter while it works), or handed over from
   * elsewhere (the empty canvas, an @ai comment, Variations).
   */
  queue: Queued[];
  /** After Stop, the queue waits until the person sends something (or one of them) themselves. */
  queuePaused: boolean;
  enqueue: (text: string, images?: Attachment[]) => void;
  /** Take a message out of the queue (to edit it, or not send it). */
  unqueue: (id: string) => Queued | undefined;
  /** Drop the prompts waiting to be sent. */
  clearQueue: () => void;
  /**
   * Steer the reply under way with this message: the model reads it at its next step. Without a reply
   * running it's sent as usual. A message with images is queued instead (steering takes text).
   */
  steer: (text: string, images?: Attachment[]) => Promise<void>;
  /** Mark the latest turn's changes as undone or redone (the AI undo itself goes through the server). */
  setUndone: (id: string, undone: boolean) => void;
};

type Saved = { id: string; chatId: string | null; items: Item[]; at: number };
type Stored = { current: string; chats: Saved[] };

const KEY = `forma-chats:${location.pathname}`;
/** Before History: one conversation per design. */
const OLD_KEY = `forma-chat:${location.pathname}`;
const MAX_CHATS = 20;
const MAX_ITEMS = 200;
const uid = () => Math.random().toString(36).slice(2, 10);

function read(): Stored {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as Stored | null;
    if (saved && Array.isArray(saved.chats)) return saved;
    const old = JSON.parse(localStorage.getItem(OLD_KEY) ?? "null") as { items?: Item[]; chatId?: string | null } | null;
    if (old && Array.isArray(old.items) && old.items.length) {
      const id = uid();
      return { current: id, chats: [{ id, chatId: old.chatId ?? null, items: old.items, at: Date.now() }] };
    }
  } catch {
    // private mode or bad data: start empty
  }
  return { current: uid(), chats: [] };
}

/** Save, dropping the oldest conversations if storage is full. */
function write(stored: Stored) {
  const chats = [...stored.chats].sort((a, b) => b.at - a.at).slice(0, MAX_CHATS);
  for (let keep = chats.length; keep >= 0; keep--) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ current: stored.current, chats: chats.slice(0, keep) }));
      localStorage.removeItem(OLD_KEY);
      return chats.slice(0, keep);
    } catch {
      // storage full: try with fewer
    }
  }
  return chats;
}

/** A conversation's name: its first message. */
const titleOf = (items: Item[]) =>
  (items.find((it) => it.role === "user") as { text: string } | undefined)?.text.replace(/\s+/g, " ").trim() || "New chat";
const listOf = (stored: Stored): PastChat[] =>
  [...stored.chats]
    .sort((a, b) => b.at - a.at)
    .map((c) => ({ id: c.id, title: titleOf(c.items), at: c.at, current: c.id === stored.current }));

let controller: AbortController | null = null;
/** Full images of messages sent in this session, by message id (for "Try again"). */
const sentImages = new Map<string, Attachment[]>();

type SteerPart = Extract<Part, { kind: "steer" }>;
/** Set the status of these steering messages wherever they are in the transcript. */
const markSteer = (it: Item, ids: string[], status: SteerPart["status"]): Item =>
  it.role === "assistant" && it.parts.some((p) => p.kind === "steer" && ids.includes(p.id))
    ? { ...it, parts: it.parts.map((p) => (p.kind === "steer" && ids.includes(p.id) ? { ...p, status } : p)) }
    : it;

/** Thinking ends when anything else starts (or the turn ends): record how long it took. */
const open = (p: Part) => p.kind === "thinking" && !!p.start && p.ms === undefined;
const seal = (parts: Part[]): Part[] =>
  parts.some(open) ? parts.map((p) => (p.kind === "thinking" && open(p) ? { ...p, ms: Date.now() - p.start! } : p)) : parts;

/** Steps that can delete layers: only then does a turn's summary count layers that went missing. */
const DELETING = new Set(["remove", "edit_pages", "restore_version", "undo"]);

/** The undo label the server gives a chat turn (server/src/chat/agent.ts: AgentOrigin("Chat", first 60 characters)). */
const turnLabel = (message: string) => `Chat: ${message.replace(/\s+/g, " ").trim().slice(0, 60)}`;

export const useChat = create<ChatState>((set, get) => {
  const initial = read();
  const current = initial.chats.find((c) => c.id === initial.current);
  let convId = initial.current;
  let at = current?.at ?? Date.now();

  const persist = () => {
    const { items, chatId } = get();
    const stored = read();
    const others = stored.chats.filter((c) => c.id !== convId);
    // An empty conversation isn't worth a row in History.
    const chats = items.length ? [{ id: convId, chatId, items: items.slice(-MAX_ITEMS), at }, ...others] : others;
    const kept = write({ current: convId, chats });
    set({ history: listOf({ current: convId, chats: kept }) });
  };

  /** Update the assistant message being streamed. */
  const patchLast = (fn: (parts: Part[]) => Part[]) =>
    set((s) => {
      const items = [...s.items];
      const last = items[items.length - 1];
      if (last?.role !== "assistant") items.push({ id: uid(), role: "assistant", parts: fn([]) });
      else items[items.length - 1] = { ...last, parts: fn(last.parts) };
      return { items };
    });
  const appendText = (kind: "text" | "thinking", delta: string) =>
    patchLast((parts) => {
      const last = parts[parts.length - 1];
      if (last?.kind === kind) return [...parts.slice(0, -1), { ...last, text: last.text + delta }];
      return [...seal(parts), kind === "thinking" ? { kind, text: delta, start: Date.now() } : { kind, text: delta }];
    });

  const handle = (e: ServerEvent) => {
    switch (e.type) {
      case "text":
      case "thinking":
        return appendText(e.type, e.delta);
      case "tool":
        return patchLast((parts) => [
          ...seal(parts),
          { kind: "tool", id: e.id, name: e.name, title: e.title, doing: e.doing, failed: e.failed, look: e.look, status: "running" },
        ]);
      case "tool-result":
        return patchLast((parts) =>
          parts.map((p) => (p.kind === "tool" && p.id === e.id ? { ...p, status: e.ok ? "ok" : "error", summary: e.summary } : p)),
        );
      case "permission":
        return patchLast((parts) => [...seal(parts), { kind: "ask", id: e.id, title: e.title, detail: e.detail, status: "waiting" }]);
      case "notice":
        return set((s) => ({ items: [...s.items, { id: uid(), role: "notice", text: e.text }] }));
      case "error":
        // The server says the chat isn't set up: refresh settings so the panel shows the setup card.
        if (e.code === "setup") void useAiSettings.getState().load();
        return set((s) => ({ items: [...s.items, { id: uid(), role: "error", text: e.message, code: e.code }] }));
      case "steered":
        return set((s) => ({ items: s.items.map((it) => markSteer(it, e.ids, "read")) }));
      case "unsteered": {
        // The reply ended before the model read them: back to the front of the queue, in order.
        const back: Queued[] = [];
        set((s) => ({
          items: s.items.map((it) => {
            if (it.role !== "assistant") return it;
            const gone = it.parts.filter((p): p is SteerPart => p.kind === "steer" && e.ids.includes(p.id));
            back.push(...gone.map((p) => ({ id: p.id, text: p.text })));
            return gone.length ? { ...it, parts: it.parts.filter((p) => !gone.includes(p as SteerPart)) } : it;
          }),
          queue: [...back, ...s.queue],
        }));
        return;
      }
      case "chat":
        return set({ chatId: e.id });
      case "done":
        return;
    }
  };

  /** Stream one turn. `again`: the user message is already in the transcript (a retry). */
  const run = async (text: string, opts: { again?: boolean; images?: Attachment[]; retry?: "undone" | "again" } = {}) => {
    if (get().busy || !text.trim()) return;
    const mine = new AbortController();
    controller = mine;
    const images = opts.images ?? [];
    const before = snapshot();
    const userId = uid();
    if (!opts.again && images.length) sentImages.set(userId, images);
    at = Date.now();
    set((s) => ({
      busy: true,
      items: [
        ...s.items,
        ...(opts.again
          ? []
          : [{ id: userId, role: "user" as const, text: text.trim(), ...(images.length ? { images: images.map((i) => i.thumb) } : {}) }]),
        { id: uid(), role: "assistant" as const, parts: [] },
      ],
    }));
    const start = get().items.findLastIndex((it) => it.role === "user");
    try {
      const res = await fetch(apiUrl("/api/chat"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          chatId: get().chatId,
          message: text.trim(),
          ...(images.length ? { images: images.map((i) => ({ mediaType: i.mediaType, data: i.data })) } : {}),
          ...(opts.retry ? { retry: opts.retry } : {}),
        }),
        signal: mine.signal,
      });
      if (!res.ok || !res.body)
        throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? res.statusText);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        for (let i = buf.indexOf("\n\n"); i >= 0; i = buf.indexOf("\n\n")) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const data = block
            .split("\n")
            .filter((l) => l.startsWith("data:"))
            .map((l) => l.slice(5).trim())
            .join("");
          if (data) handle(JSON.parse(data) as ServerEvent);
        }
      }
    } catch (e) {
      if (!mine.signal.aborted) handle({ type: "error", message: (e as Error).message });
      else if (mine.signal.reason === "stop") handle({ type: "notice", text: "Stopped." });
    } finally {
      // A reset may have started a newer request meanwhile: only clean up after this one.
      if (controller === mine) {
        controller = null;
        // Steering the model never read (the reply was stopped, or the stream broke): back to the queue.
        const unread = get().items.flatMap((it) =>
          it.role === "assistant"
            ? it.parts.filter((p) => p.kind === "steer" && p.status === "sending").map((p) => (p as SteerPart).id)
            : [],
        );
        if (unread.length) handle({ type: "unsteered", ids: unread });
        set((s) => ({
          busy: false,
          items: s.items
            // Drop an assistant bubble that never got content (an error or a stop came first).
            .filter((it) => it.role !== "assistant" || it.parts.length > 0)
            .map((it, i) => {
              if (it.role !== "assistant") return it;
              // Questions left unanswered when the reply ended (stopped, or failed) can't be answered anymore.
              const parts = it.parts.map((p) => (p.kind === "ask" && p.status === "waiting" ? { ...p, status: "expired" as const } : p));
              const sealed = { ...it, parts: seal(parts) };
              // This turn's reply: say what it did, now that it's done.
              if (i < start || !it.changed?.length || it.summary) return sealed;
              const deletes = it.parts.some((p) => p.kind === "tool" && !!p.name && DELETING.has(p.name));
              return { ...sealed, ...settle(it, before, deletes) };
            }),
        }));
        persist();
      }
    }
  };

  /** Wait (briefly) for the server to confirm an AI undo. */
  const historyChange = () =>
    new Promise<void>((resolve) => {
      const stop = () => {
        clearTimeout(timer);
        unsub();
        resolve();
      };
      const timer = setTimeout(stop, 3000);
      const unsub = useEditor.subscribe((s, prev) => s.agentHistory !== prev.agentHistory && stop());
    });

  /** Stop the turn under way and leave the transcript tidy, before switching conversations. */
  const detach = () => {
    if (!controller) return;
    controller.abort();
    controller = null;
    set((s) => ({
      busy: false,
      items: s.items
        .filter((it) => it.role !== "assistant" || it.parts.length > 0)
        .map((it) => (it.role === "assistant" && it.parts.some(open) ? { ...it, parts: seal(it.parts) } : it)),
    }));
  };

  return {
    items: current?.items ?? [],
    chatId: current?.chatId ?? null,
    history: listOf(initial),
    busy: false,
    queue: [],
    queuePaused: false,
    clearQueue: () => set({ queue: [] }),
    enqueue: (text, images) => {
      if (!text.trim()) return;
      set((s) => ({ queue: [...s.queue, { id: uid(), text: text.trim(), ...(images?.length ? { images } : {}) }] }));
    },
    unqueue: (id) => {
      const item = get().queue.find((q) => q.id === id);
      if (item) set((s) => ({ queue: s.queue.filter((q) => q !== item) }));
      return item;
    },
    send: (text, images) => {
      set({ queuePaused: false });
      return run(text, { images });
    },
    async steer(text, images) {
      const message = text.trim();
      if (!message) return;
      const { busy, chatId } = get();
      if (!busy) return get().send(message, images);
      // Steering takes text; the conversation's id comes as the reply starts (a moment after sending).
      if (images?.length || !chatId) return get().enqueue(message, images);
      const id = uid();
      patchLast((parts) => [...seal(parts), { kind: "steer", id, text: message, status: "sending" }]);
      const res = await fetch(apiUrl("/api/chat/steer"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chatId, id, message }),
      }).catch(() => null);
      if (res?.ok) return;
      // The reply just ended (or the server is gone): send it next instead.
      handle({ type: "unsteered", ids: [id] });
    },
    setUndone(id, undone) {
      set((s) => ({ items: s.items.map((it) => (it.id === id && it.role === "assistant" ? { ...it, undone } : it)) }));
      persist();
    },
    async retry(withoutImages = false) {
      const { items, busy } = get();
      const last = items.findLastIndex((it) => it.role === "user");
      if (busy || last < 0) return;
      const user = items[last] as Extract<Item, { role: "user" }>;
      // Drop the failed attempt's error and empty bubble; keep the question.
      set({
        items: items
          .filter((it, i) => i <= last || (it.role !== "error" && !(it.role === "assistant" && it.parts.length === 0)))
          .map((it) => (it === user && withoutImages ? { ...user, images: undefined } : it)),
      });
      if (withoutImages) sentImages.delete(user.id);
      await run(user.text, { again: true, images: sentImages.get(user.id) });
    },
    canResend: (userId) => {
      const user = get().items.find((it) => it.id === userId);
      return user?.role === "user" && (!user.images?.length || sentImages.has(userId));
    },
    async regenerate() {
      const { items, busy } = get();
      const last = items.findLastIndex((it) => it.role === "user");
      if (busy || last < 0) return;
      const user = items[last] as Extract<Item, { role: "user" }>;
      const reply = items.findLast((it, i) => i > last && it.role === "assistant") as Extract<Item, { role: "assistant" }> | undefined;
      // Its changes go first, but only while they're still the AI's latest step (never someone else's).
      let retry: "undone" | "again" = reply?.undone ? "undone" : "again";
      if (reply?.changed?.length && !reply.undone && useEditor.getState().agentHistory.undo === turnLabel(user.text)) {
        agentUndo();
        await historyChange();
        retry = "undone";
      }
      set({ items: items.slice(0, last + 1) });
      await run(user.text, { again: true, images: sentImages.get(user.id), retry });
    },
    stop() {
      if (controller) set({ queuePaused: true });
      controller?.abort("stop");
    },
    async answer(id, allow) {
      const mark = (status: "allowed" | "denied" | "expired") =>
        set((s) => ({
          items: s.items.map((it) =>
            it.role === "assistant" && it.parts.some((p) => p.kind === "ask" && p.id === id)
              ? { ...it, parts: it.parts.map((p) => (p.kind === "ask" && p.id === id ? { ...p, status } : p)) }
              : it,
          ),
        }));
      mark(allow ? "allowed" : "denied");
      const res = await fetch(apiUrl("/api/chat/permission"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, allow }),
      }).catch(() => null);
      // The reply ended meanwhile (or the server restarted): nothing is waiting for this answer.
      if (!res?.ok) mark("expired");
    },
    reset() {
      detach();
      persist();
      convId = uid();
      at = Date.now();
      set({ items: [], chatId: null, busy: false });
      persist();
    },
    open(id) {
      if (id === convId) return;
      const target = read().chats.find((c) => c.id === id);
      if (!target) return;
      detach();
      persist();
      convId = target.id;
      at = target.at;
      set({ items: target.items, chatId: target.chatId, busy: false });
      persist();
    },
    remove(id) {
      const stored = read();
      const target = stored.chats.find((c) => c.id === id);
      if (!target) return;
      if (id === convId) {
        detach();
        convId = uid();
        at = Date.now();
        set({ items: [], chatId: null, busy: false });
      }
      const kept = write({ current: convId, chats: stored.chats.filter((c) => c.id !== id) });
      set({ history: listOf({ current: convId, chats: kept }) });
      // The server forgets it only once the undo is no longer offered.
      const forget = setTimeout(() => {
        if (target.chatId) void api(`/api/chat/${encodeURIComponent(target.chatId)}`, { method: "DELETE" }).catch(() => {});
      }, 10_000);
      useEditor.getState().notify("Chat deleted", {
        label: "Undo",
        run: () => {
          clearTimeout(forget);
          const now = read();
          const back = write({ current: now.current, chats: [...now.chats.filter((c) => c.id !== id), target] });
          set({ history: listOf({ current: convId, chats: back }) });
        },
      });
    },
  };
});

// The layers each turn changes: the server reports agent edits as activity labeled "Chat" with the
// turn's message (its first 60 characters, as in server/src/chat/agent.ts).
useEditor.subscribe((s, prev) => {
  if (s.agentActivity === prev.agentActivity) return;
  const { busy, items } = useChat.getState();
  if (!busy) return;
  const question = (items.findLast((it) => it.role === "user") as { text: string } | undefined)?.text
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  const ids = s.agentActivity
    .filter((a) => !prev.agentActivity.includes(a) && a.agent === "Chat" && a.label === question)
    .flatMap((a) => a.ids);
  if (!ids.length) return;
  useChat.setState((c) => {
    const list = [...c.items];
    const i = list.findLastIndex((it) => it.role === "assistant");
    const turn = list[i];
    if (turn?.role !== "assistant") return c;
    list[i] = { ...turn, changed: [...new Set([...(turn.changed ?? []), ...ids])] };
    return { items: list };
  });
});

/**
 * Whether the AI's latest change (or the one to redo) is this conversation's latest reply that changed
 * the design: then that reply offers Undo (or Redo), and the canvas's AI undo button stays out of the
 * way. Anything else (an agent over MCP, an older chat, someone else's) is undone from the canvas.
 */
export function chatOwnsUndo(items: Item[], history: { undo: string | null; redo: string | null }) {
  const i = items.findLastIndex((it) => it.role === "assistant" && !!it.changed?.length);
  const reply = items[i] as Extract<Item, { role: "assistant" }> | undefined;
  const user = items.slice(0, Math.max(i, 0)).findLast((it) => it.role === "user") as Extract<Item, { role: "user" }> | undefined;
  if (!reply || !user) return { id: null, undo: false, redo: false };
  const label = turnLabel(user.text);
  return { id: reply.id, undo: !reply.undone && history.undo === label, redo: !!reply.undone && history.redo === label };
}

/**
 * Open the chat and send a prompt from elsewhere in the editor (the empty canvas, an @ai comment,
 * Variations). It waits its turn: after setup if the chat needs it, after the reply under way.
 */
export function askChat(text: string) {
  if (!text.trim()) return;
  useChat.getState().enqueue(text);
  useChat.setState({ queuePaused: false });
  useEditor.getState().set({ chatOpen: true });
}

// A reply that finishes while the AI chat is closed (a quick ask at the selection) leaves a dot on the AI button (in the right panel's header).
useChat.subscribe((s, prev) => {
  if (prev.busy && !s.busy && !useEditor.getState().chatOpen) useEditor.getState().set({ chatUnseen: true });
});
