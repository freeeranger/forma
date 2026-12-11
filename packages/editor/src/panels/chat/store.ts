/**
 * The chat transcript and the streaming connection to the server's agent.
 * The server keeps the model-side conversation; this keeps what's shown
 * (per design, in localStorage, so a reload keeps the transcript).
 */
import { create } from "zustand";
import { api, apiUrl } from "../../api";
import { useEditor } from "../../state";
import { useAiSettings } from "./settings";

export type Part =
  | { kind: "text"; text: string }
  /** `start` / `ms`: when thinking began and how long it took, measured here ("Thought for 4s"). */
  | { kind: "thinking"; text: string; start?: number; ms?: number }
  | { kind: "tool"; id: string; title: string; status: "running" | "ok" | "error"; summary?: string };
export type Item =
  | { id: string; role: "user"; text: string }
  /** `changed`: layers this turn's edits touched (for "Show" and "Undo" under the reply); `undone`: it was undone from here. */
  | { id: string; role: "assistant"; parts: Part[]; changed?: string[]; undone?: boolean }
  | { id: string; role: "notice"; text: string }
  /** code "auth": the key was rejected; "setup": no key or model yet. */
  | { id: string; role: "error"; text: string; code?: ErrorCode };
export type ErrorCode = "auth" | "setup";

type ServerEvent =
  | { type: "text" | "thinking"; delta: string }
  | { type: "tool"; id: string; name: string; title: string }
  | { type: "tool-result"; id: string; ok: boolean; summary: string }
  | { type: "notice"; text: string }
  | { type: "chat"; id: string }
  | { type: "done"; stop: string }
  | { type: "error"; message: string; code?: ErrorCode };

type ChatState = {
  items: Item[];
  chatId: string | null;
  busy: boolean;
  send: (text: string) => Promise<void>;
  /** Send the last message again, e.g. after fixing the key. */
  retry: () => Promise<void>;
  stop: () => void;
  reset: () => void;
  /** Text handed over from elsewhere (the empty canvas) to put in the message box. */
  draft: string | null;
  /** Mark the latest turn's changes as undone or redone (the AI undo itself goes through the server). */
  setUndone: (id: string, undone: boolean) => void;
};

const KEY = `design-chat:${location.pathname}`;
const uid = () => Math.random().toString(36).slice(2, 10);

function load(): Pick<ChatState, "items" | "chatId"> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as Pick<ChatState, "items" | "chatId"> | null;
    if (saved && Array.isArray(saved.items)) return saved;
  } catch {
    // private mode or bad data: start empty
  }
  return { items: [], chatId: null };
}

let controller: AbortController | null = null;

/** Thinking ends when anything else starts (or the turn ends): record how long it took. */
const open = (p: Part) => p.kind === "thinking" && !!p.start && p.ms === undefined;
const seal = (parts: Part[]): Part[] =>
  parts.some(open) ? parts.map((p) => (p.kind === "thinking" && open(p) ? { ...p, ms: Date.now() - p.start! } : p)) : parts;

export const useChat = create<ChatState>((set, get) => {
  const persist = () => {
    try {
      const { items, chatId } = get();
      localStorage.setItem(KEY, JSON.stringify({ items: items.slice(-200), chatId }));
    } catch {
      // storage full or unavailable: the transcript just won't survive a reload
    }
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
        return patchLast((parts) => [...seal(parts), { kind: "tool", id: e.id, title: e.title, status: "running" }]);
      case "tool-result":
        return patchLast((parts) => parts.map((p) => (p.kind === "tool" && p.id === e.id ? { ...p, status: e.ok ? "ok" : "error", summary: e.summary } : p)));
      case "notice":
        return set((s) => ({ items: [...s.items, { id: uid(), role: "notice", text: e.text }] }));
      case "error":
        // The server says the chat isn't set up: refresh settings so the panel shows the setup card.
        if (e.code === "setup") void useAiSettings.getState().load();
        return set((s) => ({ items: [...s.items, { id: uid(), role: "error", text: e.message, code: e.code }] }));
      case "chat":
        return set({ chatId: e.id });
      case "done":
        return;
    }
  };

  /** Stream one turn. `again`: the user message is already in the transcript (a retry). */
  const run = async (text: string, again: boolean) => {
    if (get().busy || !text.trim()) return;
    const mine = new AbortController();
    controller = mine;
    set((s) => ({
      busy: true,
      items: [...s.items, ...(again ? [] : [{ id: uid(), role: "user" as const, text: text.trim() }]), { id: uid(), role: "assistant" as const, parts: [] }],
    }));
    try {
      const res = await fetch(apiUrl("/api/chat"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chatId: get().chatId, message: text.trim() }),
        signal: mine.signal,
      });
      if (!res.ok || !res.body) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? res.statusText);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        let i: number;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const data = block.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
          if (data) handle(JSON.parse(data) as ServerEvent);
        }
      }
    } catch (e) {
      if (!mine.signal.aborted) handle({ type: "error", message: (e as Error).message });
      else if (mine.signal.reason === "stop") handle({ type: "notice", text: "Stopped." });
    } finally {
      // A reset may have started a newer request meanwhile: only clean up after this one.
      if (controller !== mine) return;
      controller = null;
      // Drop an assistant bubble that never got content (an error or a stop came first).
      set((s) => ({
        busy: false,
        items: s.items.filter((it) => it.role !== "assistant" || it.parts.length > 0).map((it) => (it.role === "assistant" && it.parts.some(open) ? { ...it, parts: seal(it.parts) } : it)),
      }));
      persist();
    }
  };

  return {
    ...load(),
    busy: false,
    draft: null,
    send: (text) => run(text, false),
    setUndone(id, undone) {
      set((s) => ({ items: s.items.map((it) => (it.id === id && it.role === "assistant" ? { ...it, undone } : it)) }));
      persist();
    },
    async retry() {
      const { items, busy } = get();
      const last = items.findLastIndex((it) => it.role === "user");
      if (busy || last < 0) return;
      // Drop the failed attempt's error and empty bubble; keep the question.
      set({ items: items.filter((it, i) => i <= last || (it.role !== "error" && !(it.role === "assistant" && it.parts.length === 0))) });
      await run((items[last] as { text: string }).text, true);
    },
    stop() {
      controller?.abort("stop");
    },
    reset() {
      controller?.abort();
      const id = get().chatId;
      if (id) void api(`/api/chat/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {});
      set({ items: [], chatId: null, busy: false });
      persist();
    },
  };
});

// The layers each turn changes: the server reports agent edits as activity labeled "Chat" with the
// turn's message (its first 60 characters, as in server/src/chat/agent.ts).
useEditor.subscribe((s, prev) => {
  if (s.agentActivity === prev.agentActivity) return;
  const { busy, items } = useChat.getState();
  if (!busy) return;
  const question = (items.findLast((it) => it.role === "user") as { text: string } | undefined)?.text.replace(/\s+/g, " ").trim().slice(0, 60);
  const ids = s.agentActivity.filter((a) => !prev.agentActivity.includes(a) && a.agent === "Chat" && a.label === question).flatMap((a) => a.ids);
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

/** Open the chat panel and send a message (e.g. from a comment's "Ask AI"). */
export function askChat(text: string) {
  useEditor.getState().set({ chatOpen: true });
  void useChat.getState().send(text);
}
