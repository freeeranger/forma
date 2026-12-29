/**
 * The chat as this editor shows it. Conversations live on the server (packages/server/src/chat/chats.ts),
 * where a reply runs until it's done whether or not anyone is watching. This keeps a copy of the one on
 * screen: it attaches to the conversation, gets all of it, applies the reply's events as they come
 * (core/chat.ts), and attaches again when the connection drops (a phone that locked, a network that changed).
 */
import { create } from "zustand";
import {
  applyChatEvent,
  type ChatErrorCode,
  type ChatEvent,
  type ChatItem,
  type ChatMessage,
  type ChatPart,
  type ChatSummary,
  messageLine,
  settleItems,
} from "@forma/core";
import { api, ApiError, apiUrl } from "../../lib/api";
import { agentUndo } from "../../state/doc";
import { canEdit, useEditor } from "../../state/store";
import { switchDraft } from "./draft";
import type { Attachment } from "./images";
import { nextAnswer, useAiSettings } from "./settings";

export type Part = ChatPart;
export type Item = ChatItem;
export type ErrorCode = ChatErrorCode;

/** A message waiting to be sent after the reply under way (or handed over from elsewhere in the editor). */
export type Queued = { id: string; text: string; images?: Attachment[] };

/** A past conversation, for the History list. */
export type PastChat = ChatSummary & { current: boolean };

type ChatState = {
  items: Item[];
  /** The conversation on screen. It exists on the server once something is sent. */
  chatId: string;
  busy: boolean;
  /** Fetching a conversation to show. */
  loading: boolean;
  /** The message whose images the server still has in full. */
  resend: string | null;
  /** Past conversations on this design, newest first (the current one included, marked). */
  history: PastChat[];
  send: (text: string, images?: Attachment[]) => Promise<void>;
  /** Send the last message again, e.g. after fixing the key; `withoutImages` after the model refused them. */
  retry: (withoutImages?: boolean) => Promise<void>;
  /** "Try again" on the latest reply: undo its changes if they're still the AI's latest, then ask again. */
  regenerate: () => Promise<void>;
  /** Whether a message can be sent again as it was: its images, if it had any, are still on the server. */
  canResend: (userId: string) => boolean;
  stop: () => void;
  /** Answer Claude Code's question (allow or deny what it asked to do). */
  answer: (id: string, allow: boolean) => Promise<void>;
  /** Start a new conversation; the current one stays in History (and its reply goes on). */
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

/** Which conversation this browser has open on this design, and when it was last picked or used here. */
const CURRENT = `forma-chat-current:${location.pathname}`;
/** Browsers kept the conversations themselves before the server did: they move over once. */
const LEGACY = [`forma-chats:${location.pathname}`, `forma-chat:${location.pathname}`];
const uid = () => crypto.getRandomValues(new Uint32Array(3)).reduce((s, n) => s + n.toString(36).padStart(7, "0"), "");

type Current = { id: string; at: number };
function readCurrent(): Current | null {
  try {
    const saved = JSON.parse(localStorage.getItem(CURRENT) ?? "null") as Current | null;
    return saved && typeof saved.id === "string" ? saved : null;
  } catch {
    return null;
  }
}
function saveCurrent(id: string) {
  try {
    localStorage.setItem(CURRENT, JSON.stringify({ id, at: Date.now() } satisfies Current));
  } catch {
    // not remembered: the newest conversation opens next time
  }
}

/** The undo label the server gives a chat turn (server/src/chat/chats.ts: AgentOrigin("Chat", first 60 characters)). */
const turnLabel = (message: string) => `Chat: ${messageLine(message).slice(0, 60)}`;

// ---------- the connection to a conversation ----------

/** The server didn't take a request: what it said, for the transcript. */
class Refused extends Error {
  constructor(
    message: string,
    /** Another device's message got there first: its reply is running. */
    readonly busy = false,
  ) {
    super(message);
  }
}
/** The server sends something at least every 15 seconds: longer than this means the connection is gone. */
const SILENCE = 35_000;
/** How long sending a message is tried when the server can't be reached. */
const SEND_FOR = 20_000;

/** Resolves after `ms`, or as soon as trying again makes sense (the network or the person came back). */
const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const wake = () => {
      if (document.visibilityState !== "visible" && !signal.aborted) return;
      clearTimeout(timer);
      removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
      signal.removeEventListener("abort", wake);
      resolve();
    };
    const timer = setTimeout(wake, ms);
    addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    signal.addEventListener("abort", wake);
  });

/** Read an event stream to its end. A silent connection, or one a sleeping phone left behind, counts as ended. */
async function readStream(res: Response, abort: () => void, onMessage: (m: ChatMessage) => void) {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let heard = Date.now();
  const check = () => Date.now() - heard > SILENCE && abort();
  const timer = setInterval(check, 5000);
  document.addEventListener("visibilitychange", check);
  try {
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      heard = Date.now();
      buf += value;
      for (let i = buf.indexOf("\n\n"); i >= 0; i = buf.indexOf("\n\n")) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (block.startsWith("data:")) onMessage(JSON.parse(block.slice(5)) as ChatMessage);
      }
    }
  } finally {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", check);
  }
}

let link: AbortController | null = null;
/** The queues of conversations that aren't on screen: a message waits for the one it was written in. */
const queues = new Map<string, Pick<ChatState, "queue" | "queuePaused">>();
/** Messages this editor steered replies with: ones the model didn't read come back to its queue (and no other device's). */
const steers = new Set<string>();

export const useChat = create<ChatState>((set, get) => {
  const show = (e: ChatEvent) => set((s) => ({ items: applyChatEvent(s.items, e) }));

  /** Handle what the server sent. True: the conversation is up to date and nothing runs in it. */
  const receive = (m: ChatMessage): boolean => {
    if (m.type === "chat") {
      set({ items: m.items, busy: m.running, resend: m.resend, loading: false });
      return !m.running;
    }
    if (m.type === "unsteered") {
      // The reply ended before the model read them: back to the front of the queue, in order.
      const back = get().items.flatMap((it) =>
        it.role === "assistant"
          ? it.parts.flatMap((p) => (p.kind === "steer" && m.ids.includes(p.id) && steers.has(p.id) ? [{ id: p.id, text: p.text }] : []))
          : [],
      );
      if (back.length) set((s) => ({ queue: [...back, ...s.queue] }));
    }
    // The server says the chat isn't set up: refresh settings so the panel shows the setup card.
    if (m.type === "error" && m.code === "setup") void useAiSettings.getState().load();
    show(m);
    if (m.type !== "end") return false;
    set({ busy: false });
    return true;
  };

  /**
   * Follow a conversation until its reply ends (at once if none runs). `post` sends the message that starts
   * one; the server takes it once however often it's sent, so it's sent until there's an answer. Resolves
   * to "busy" when the conversation has another reply running already.
   */
  const follow = async (id: string, post?: (signal: AbortSignal) => Promise<Response>): Promise<"busy" | undefined> => {
    link?.abort();
    const mine = new AbortController();
    link = mine;
    const began = Date.now();
    let sent = !post;
    try {
      for (let tries = 0; ; tries++) {
        const attempt = new AbortController();
        const stop = () => attempt.abort();
        mine.signal.addEventListener("abort", stop);
        let settled = false;
        try {
          const res = sent ? await fetch(apiUrl(`/api/chats/${id}/live`), { signal: attempt.signal }) : await post!(attempt.signal);
          if (!res.ok) {
            const error = ((await res.json().catch(() => null)) as { error?: string } | null)?.error;
            // A proxy in front of a server that's restarting: try again.
            if (res.status < 502) throw new Refused(error ?? res.statusText, res.status === 409);
          } else {
            sent = true;
            await readStream(res, stop, (m) => {
              if (link !== mine) return;
              tries = 0;
              settled = receive(m) || settled;
            });
          }
        } catch (e) {
          if (e instanceof Refused) throw e;
        } finally {
          mine.signal.removeEventListener("abort", stop);
        }
        if (link !== mine || settled) return;
        if (!sent && Date.now() - began > SEND_FOR) throw new Refused("Couldn't reach the server. Check your connection, then try again.");
        await pause(Math.min(8000, 400 * 2 ** tries), mine.signal);
        if (link !== mine) return;
      }
    } catch (e) {
      if (link !== mine) return;
      if (!sent && e instanceof Refused && e.busy) return "busy";
      // Reading a conversation that isn't there (deleted elsewhere): an empty one. Sending: say what's wrong.
      set((s) => ({ items: settleItems(sent ? [] : s.items), busy: false, loading: false }));
      if (!sent) show({ type: "error", id: uid(), message: (e as Error).message });
    } finally {
      if (link === mine) link = null;
    }
  };

  const post = (body: object) => (signal: AbortSignal) =>
    fetch(apiUrl("/api/chat"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });

  const refresh = async () => {
    const { chats } = await api<{ chats: ChatSummary[] }>("/api/chats");
    set({ history: chats.map((c) => ({ ...c, current: c.id === get().chatId })) });
    return chats;
  };

  /** Show another conversation (its reply, if one runs there, streams in), with what's written and waiting in it. */
  const go = (id: string) => {
    const { chatId, queue, queuePaused } = get();
    saveCurrent(id);
    switchDraft(chatId, id);
    queues.set(chatId, { queue, queuePaused });
    set((s) => ({
      chatId: id,
      history: s.history.map((c) => ({ ...c, current: c.id === id })),
      ...(queues.get(id) ?? { queue: [], queuePaused: false }),
    }));
  };

  const run = async (
    text: string,
    opts: {
      images?: Attachment[];
      again?: { how: "retry" | "fresh"; withoutImages?: boolean; undone?: boolean };
      /** The transcript up to this turn. */
      items?: Item[];
    } = {},
  ) => {
    const message = text.trim();
    if (get().busy || !message) return;
    const { chatId } = get();
    const [userId, replyId] = [uid(), uid()];
    const images = opts.images ?? [];
    const { settings } = useAiSettings.getState();
    saveCurrent(chatId);
    // On screen at once; the server's transcript (with the same ids) takes over when it answers.
    set((s) => ({
      busy: true,
      items: [
        ...(opts.items ?? s.items),
        ...(opts.again
          ? []
          : [{ id: userId, role: "user" as const, text: message, ...(images.length ? { images: images.map((i) => i.thumb) } : {}) }]),
        { id: replyId, role: "assistant" as const, parts: [], ...nextAnswer(settings) },
      ],
    }));
    const got = await follow(
      chatId,
      post({
        chatId,
        userId,
        replyId,
        profile: settings?.profile,
        ...(opts.again ? { again: opts.again } : { message }),
        ...(images.length ? { images: images.map(({ mediaType, data, thumb }) => ({ mediaType, data, thumb })) } : {}),
      }),
    );
    if (got !== "busy") return;
    if (!opts.again) set((s) => ({ queue: [{ id: userId, text: message, ...(images.length ? { images } : {}) }, ...s.queue] }));
    await follow(chatId);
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

  /** Conversations an earlier version kept in this browser. */
  const importLegacy = async () => {
    const chats: { id: string; at: number; items: Item[] }[] = [];
    try {
      for (const key of LEGACY) {
        const saved = JSON.parse(localStorage.getItem(key) ?? "null") as {
          chats?: { id: string; at: number; items: Item[] }[];
          items?: Item[];
        } | null;
        if (Array.isArray(saved?.chats)) chats.push(...saved.chats.map(({ id, at, items }) => ({ id, at, items })));
        else if (Array.isArray(saved?.items)) chats.push({ id: uid(), at: Date.now(), items: saved.items });
      }
    } catch {
      // private mode or bad data: nothing to bring
    }
    if (chats.length) {
      try {
        await api("/api/chats/import", { body: { chats } });
      } catch (e) {
        // Unreachable: next time. Not chats: they'd never import.
        if (!(e instanceof ApiError) || e.status !== 400) return;
      }
    }
    for (const key of LEGACY) localStorage.removeItem(key);
  };

  /** Once connected: the list, and the conversation this person was last in (here, or since then on another device). */
  const start = async () => {
    await importLegacy();
    const chats = await refresh();
    if (get().items.length || link) return; // something was sent already
    const here = readCurrent();
    const newest = chats.find((c) => c.running) ?? chats[0];
    const id = newest && (!here || newest.at > here.at || newest.running) ? newest.id : here?.id;
    if (!id) return;
    set((s) => ({ chatId: id, history: s.history.map((c) => ({ ...c, current: c.id === id })) }));
    if (!chats.some((c) => c.id === id)) return;
    set({ loading: true });
    void follow(id);
  };
  const unsubscribe = useEditor.subscribe((s) => {
    if (!s.me) return;
    unsubscribe();
    if (canEdit() && s.features.chat) void start().catch(() => {});
  });

  // Another of this person's devices started a reply, or deleted a conversation.
  useEditor.subscribe((s, prev) => {
    const news = s.chatNews;
    if (!news || news === prev.chatNews) return;
    const { deleted, ...chat } = news;
    const { chatId, items } = get();
    set((c) => ({
      history: [...c.history.filter((h) => h.id !== chat.id), ...(deleted ? [] : [{ ...chat, current: chat.id === chatId }])].sort(
        (a, b) => b.at - a.at,
      ),
    }));
    if (deleted || link) return;
    // The conversation on screen; or nothing is on screen (and the chat is closed): the one that just started.
    if (chat.id === chatId) void follow(chatId);
    else if (chat.running && !items.length && !s.chatOpen) {
      set((c) => ({ chatId: chat.id, history: c.history.map((h) => ({ ...h, current: h.id === chat.id })) }));
      void follow(chat.id);
    }
  });

  return {
    items: [],
    chatId: uid(),
    history: [],
    busy: false,
    loading: false,
    resend: null,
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
      // Steering takes text.
      if (images?.length) return get().enqueue(message, images);
      const id = uid();
      steers.add(id);
      show({ type: "steer", id, text: message });
      try {
        await api("/api/chat/steer", { body: { chatId, id, message } });
      } catch {
        // The reply just ended (or the server is gone): send it next instead.
        if (get().items.some((it) => it.role === "assistant" && it.parts.some((p) => p.kind === "steer" && p.id === id)))
          receive({ type: "unsteered", ids: [id] });
      }
    },
    setUndone(id, undone) {
      set((s) => ({ items: s.items.map((it) => (it.id === id && it.role === "assistant" ? { ...it, undone } : it)) }));
      void api(`/api/chats/${get().chatId}/undone`, { body: { item: id, undone } }).catch(() => {});
    },
    async retry(withoutImages = false) {
      const { items } = get();
      const last = items.findLastIndex((it) => it.role === "user");
      const user = items[last];
      if (user?.role !== "user") return;
      // Drop the failed attempt's error; keep the question.
      const kept = items
        .filter((it, i) => i <= last || it.role !== "error")
        .map((it) => (it === user && withoutImages ? { ...user, images: undefined } : it));
      await run(user.text, { again: { how: "retry", withoutImages }, items: kept });
    },
    canResend: (userId) => {
      const user = get().items.find((it) => it.id === userId);
      return user?.role === "user" && (!user.images?.length || get().resend === userId);
    },
    async regenerate() {
      const { items, busy } = get();
      const last = items.findLastIndex((it) => it.role === "user");
      if (busy || last < 0) return;
      const user = items[last] as Extract<Item, { role: "user" }>;
      const reply = items.findLast((it, i) => i > last && it.role === "assistant") as Extract<Item, { role: "assistant" }> | undefined;
      // Its changes go first, but only while they're still the AI's latest step (never someone else's).
      let undone = !!reply?.undone;
      if (reply?.changed?.length && !undone && useEditor.getState().agentHistory.undo === turnLabel(user.text)) {
        agentUndo();
        await historyChange();
        undone = true;
      }
      await run(user.text, { again: { how: "fresh", undone }, items: items.slice(0, last + 1) });
    },
    stop() {
      if (!get().busy) return;
      set({ queuePaused: true });
      // The reply's stream says when it stopped. If it can't be reached, stop following it.
      void api(`/api/chats/${get().chatId}/stop`, { method: "POST" }).catch(() => {
        link?.abort();
        link = null;
        set((s) => ({ busy: false, items: settleItems(s.items) }));
      });
    },
    async answer(id, allow) {
      show({ type: "answered", id, status: allow ? "allowed" : "denied" });
      // The reply ended meanwhile (or the server restarted): nothing is waiting for this answer.
      await api("/api/chat/permission", { body: { id, allow } }).catch(() => show({ type: "answered", id, status: "expired" }));
    },
    reset() {
      link?.abort();
      link = null;
      set({ items: [], busy: false, loading: false, resend: null });
      go(uid());
    },
    open(id) {
      if (id === get().chatId) return;
      set({ items: [], busy: false, loading: true, resend: null });
      go(id);
      void follow(id);
    },
    remove(id) {
      const target = get().history.find((c) => c.id === id);
      if (!target) return;
      if (id === get().chatId) get().reset();
      set((s) => ({ history: s.history.filter((c) => c.id !== id) }));
      const deleted = api(`/api/chats/${id}`, { method: "DELETE" });
      deleted.catch(() => void refresh().catch(() => {}));
      useEditor.getState().notify("Chat deleted", {
        label: "Undo",
        run: () =>
          void deleted
            .then(() => api(`/api/chats/${id}/restore`, { method: "POST" }))
            .then(refresh)
            .catch(() => useEditor.getState().notify("Couldn't bring the chat back")),
      });
    },
  };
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
  if (prev.busy && !s.busy && s.chatId === prev.chatId && !useEditor.getState().chatOpen) useEditor.getState().set({ chatUnseen: true });
});
