/**
 * The conversations people have with the built-in AI on one design. They live here, not in a browser: a
 * reply runs until it's done whoever is watching, and all of a person's devices see the same chats. A device
 * attaches to a conversation, gets all of it, and then every event of the reply under way (core/chat.ts);
 * losing the connection (a phone that locks) only means attaching again.
 *
 * Each conversation is two files in the person's folder for the design: `<id>.json`, the transcript, and
 * `<id>.model.json`, what the models that took part need to carry on (each provider's own message history, or Claude
 * Code's session) with the last message's images. Never in the design's folder: chats are private, and designs get shared.
 */
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  applyChatEvent,
  type ChatEvent,
  type ChatItem,
  type ChatMessage,
  type ChatSummary,
  type ChatView,
  chatTitle,
  messageLine,
  layerSnapshot,
  settleItems,
  turnResult,
} from "@forma/core";
import { AgentOrigin } from "../agent";
import type { Workspace } from "../workspace";
import { modelNow, type ModelState, readModelState, runTurn, type TurnOptions } from "./agent";
import { answerPermission } from "./claudeCode";
import { type ChatImage, describeError, Steering } from "./shared";

/** Kept per person and design; the oldest go first. */
const MAX_CHATS = 50;
const MAX_ITEMS = 400;
/** A deleted chat can be brought back this long. */
const UNDO_MS = 30_000;
/** While a reply runs, its transcript is saved this often (a crash loses no more than this). */
const SAVE_EVERY = 3000;
export const CHAT_ID = /^[\w-]{4,64}$/;

/** Steps that can delete layers: only then does a turn's summary count layers that went missing. */
const DELETING = new Set(["remove", "edit_pages", "restore_version", "undo"]);

type Listener = (m: ChatMessage) => void;
type Run = { abort: AbortController; steering: Steering; done: Promise<void> };
type SentImages = { userId: string; images: ChatImage[] };

type Chat = {
  id: string;
  owner: string;
  at: number;
  items: ChatItem[];
  deleted?: ReturnType<typeof setTimeout>;
  /** Read from its file when first needed. */
  model?: ModelState;
  /** The latest reply asked for, so a device that asks again (its connection dropped) gets that one. */
  replyId?: string;
  images: SentImages | null;
  run: Run | null;
  listeners: Set<Listener>;
  /** Its writes, one after the other. */
  writing: Promise<void>;
};

/** What a phone's notification says about a reply. */
export type ChatStatus = {
  title: string;
  state: "running" | "asking" | "done" | "failed";
  /** The question, the error, or what the reply did and how it starts. */
  text: string;
};

export type SendRequest = {
  chatId: string;
  /** Ids for the message and its reply, so the device that sent it can show both at once. */
  userId: string;
  replyId: string;
  message: string;
  images: ChatImage[];
  /** Thumbnails of the images, for the transcript. */
  thumbs: string[];
  /**
   * Send the last message again: "retry" after a failure (what came before stays), "fresh" instead of the
   * reply it got ("undone": whose changes were undone).
   */
  again?: { how: "retry" | "fresh"; withoutImages?: boolean; undone?: boolean };
};

/** A request that doesn't fit the conversation's state (HTTP 409). */
export class ChatConflict extends Error {}

/** A reply without its Markdown, as a notification shows it. */
export const plainText = (markdown: string) =>
  markdown
    .replace(/^```.*$/gm, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^ {0,3}(#{1,6}|>) +/gm, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/(^|[^\w*])\*(\S(?:[^*\n]*\S)?)\*(?![\w*])/g, "$1$2")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

export class Chats {
  private owners = new Map<string, Promise<Map<string, Chat>>>();

  constructor(
    private ws: Workspace,
    /** Where a person's chats on this design are kept. */
    private dirFor: (owner: string) => string,
  ) {
    ws.beforeClose.push(() => this.close());
  }

  // ---------- reading ----------

  private chats(owner: string): Promise<Map<string, Chat>> {
    let found = this.owners.get(owner);
    if (!found) {
      found = this.load(owner);
      this.owners.set(owner, found);
      found.catch(() => this.owners.delete(owner));
    }
    return found;
  }

  private async load(owner: string): Promise<Map<string, Chat>> {
    const dir = this.dirFor(owner);
    const chats = new Map<string, Chat>();
    if (!existsSync(dir)) return chats;
    for (const name of await readdir(dir)) {
      const id = /^([\w-]+)\.json$/.exec(name)?.[1];
      if (!id) continue;
      try {
        const saved = JSON.parse(await readFile(join(dir, name), "utf8")) as { at: number; items: ChatItem[]; running?: boolean };
        if (!Array.isArray(saved.items)) continue;
        const chat = this.make(owner, id, saved.at || Date.now(), saved.items);
        chats.set(id, chat);
        // It was cut off: the server stopped (or crashed) while it ran.
        if (saved.running) {
          chat.items = [
            ...settleItems(chat.items),
            { id: randomUUID(), role: "notice", text: "The server stopped before this reply was finished." },
          ];
          this.save(chat);
        }
      } catch (e) {
        console.warn(`[design] couldn't read a chat (${name}): ${(e as Error).message}`);
      }
    }
    return chats;
  }

  private make(owner: string, id: string, at: number, items: ChatItem[]): Chat {
    return { id, owner, at, items, images: null, run: null, listeners: new Set(), writing: Promise.resolve() };
  }

  private async find(owner: string, id: string): Promise<Chat | undefined> {
    const chat = (await this.chats(owner)).get(id);
    return chat?.deleted ? undefined : chat;
  }

  async list(owner: string): Promise<ChatSummary[]> {
    return [...(await this.chats(owner)).values()]
      .filter((c) => !c.deleted && c.items.length)
      .sort((a, b) => b.at - a.at)
      .map((c) => this.summary(c));
  }

  private summary(c: Chat): ChatSummary {
    return { id: c.id, title: chatTitle(c.items), at: c.at, running: !!c.run };
  }

  private view(c: Chat): ChatView {
    return { id: c.id, items: c.items, at: c.at, running: !!c.run, resend: c.images?.userId ?? null };
  }

  /**
   * Everything about a conversation, then its reply's events as they come. Returns how to stop listening
   * (undefined: no such conversation). When nothing runs, the first message is the only one.
   */
  async attach(owner: string, id: string, listener: Listener): Promise<{ running: boolean; detach: () => void } | undefined> {
    const chat = await this.find(owner, id);
    if (!chat) return undefined;
    await this.modelOf(chat); // whether its images are still here
    listener({ type: "chat", ...this.view(chat) });
    if (!chat.run) return { running: false, detach: () => {} };
    chat.listeners.add(listener);
    return { running: true, detach: () => void chat.listeners.delete(listener) };
  }

  /** How a reply is going, for a notification. With `unlike`, waits (up to `ms`) until it's something else. */
  async status(owner: string, id: string, unlike?: string, ms = 25_000): Promise<ChatStatus | undefined> {
    const chat = await this.find(owner, id);
    if (!chat) return undefined;
    if (chat.run && unlike && this.statusOf(chat).state === unlike) {
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          chat.listeners.delete(listener);
          resolve();
        };
        const listener: Listener = () => {
          if (this.statusOf(chat).state !== unlike) done();
        };
        const timer = setTimeout(done, ms);
        chat.listeners.add(listener);
        // The end reaches listeners while the run is still being put away.
        void chat.run?.done.then(done);
      });
    }
    return this.statusOf(chat);
  }

  private statusOf(chat: Chat): ChatStatus {
    const title = chatTitle(chat.items);
    const reply = chat.items.findLast((it) => it.role === "assistant");
    if (chat.run) {
      const ask = reply?.parts.find((p) => p.kind === "ask" && p.status === "waiting") as { title: string; detail: string } | undefined;
      return ask ? { title, state: "asking", text: `${ask.title}\n${ask.detail}`.trim() } : { title, state: "running", text: "" };
    }
    const last = chat.items.at(-1);
    if (last?.role === "error") return { title, state: "failed", text: last.text };
    const text = reply?.parts.findLast((p) => p.kind === "text")?.text ?? "";
    return { title, state: "done", text: plainText(text) || reply?.summary || "" };
  }

  // ---------- a reply ----------

  /** Send a message (or the last one again): its reply runs from here on, whoever listens. */
  async send(
    owner: string,
    req: SendRequest,
    turn: Pick<TurnOptions, "settings" | "lists" | "ctx" | "claudeCodeUrl">,
    listener: Listener,
  ): Promise<() => void> {
    const chats = await this.chats(owner);
    const by = await modelNow(turn.settings, turn.lists);
    let chat = chats.get(req.chatId);
    if (chat?.deleted) this.undelete(chat);
    // Sent already, but the device didn't hear back: this is about the reply it got.
    if (chat && chat.replyId === req.replyId) return (await this.attach(owner, chat.id, listener))!.detach;
    if (chat?.run) throw new ChatConflict("The assistant is still working on the previous message.");
    if (!chat) {
      if (req.again) throw new ChatConflict("That conversation is gone.");
      chat = this.make(owner, req.chatId, Date.now(), []);
      chats.set(chat.id, chat);
    }
    const model = await this.modelOf(chat);

    let userId = req.userId;
    let message = req.message;
    let images = req.images;
    if (req.again) {
      const last = chat.items.findLastIndex((it) => it.role === "user");
      const user = chat.items[last];
      if (user?.role !== "user") throw new ChatConflict("There's no message to send again.");
      userId = user.id;
      message = user.text;
      if (req.again.withoutImages) chat.images = null;
      images = chat.images?.userId === user.id ? chat.images.images : [];
      const asked: ChatItem = req.again.withoutImages ? { ...user, images: undefined } : user;
      // After a failure its error and empty reply go; for a fresh try, everything after the question.
      const after = req.again.how === "retry" ? chat.items.slice(last + 1).filter((it) => it.role !== "error") : [];
      chat.items = [...chat.items.slice(0, last), asked, ...after];
    } else {
      chat.items = [...chat.items, { id: req.userId, role: "user", text: message, ...(req.thumbs.length ? { images: req.thumbs } : {}) }];
      chat.images = images.length ? { userId: req.userId, images } : null;
    }
    chat.items = [...chat.items, { id: req.replyId, role: "assistant" as const, parts: [], ...(by ? { model: by } : {}) }].slice(
      -MAX_ITEMS,
    );
    chat.at = Date.now();
    chat.replyId = req.replyId;
    this.start(chat, {
      ...turn,
      model,
      userId,
      replyId: req.replyId,
      message,
      images,
      retry: req.again?.how === "fresh" ? (req.again.undone ? "undone" : "again") : undefined,
    });
    listener({ type: "chat", ...this.view(chat) });
    chat.listeners.add(listener);
    this.prune(chats);
    return () => void chat.listeners.delete(listener);
  }

  private start(chat: Chat, turn: Omit<TurnOptions, "emit" | "signal" | "steering" | "origin" | "transcript">) {
    const { ws } = this;
    const abort = new AbortController();
    const steering = new Steering();
    const origin = new AgentOrigin("Chat", messageLine(turn.message).slice(0, 60));
    const before = layerSnapshot(ws.doc);
    const emit = (e: ChatEvent) => {
      chat.items = applyChatEvent(chat.items, e);
      for (const listener of chat.listeners) listener(e);
    };
    const changed = ({ ids }: { ids: string[] }, by: AgentOrigin) => by === origin && emit({ type: "changed", ids });

    const work = async () => {
      let stop = "end_turn";
      const saver = setInterval(() => this.save(chat), SAVE_EVERY);
      ws.agents.on("activity", changed);
      try {
        stop = await runTurn({
          ...turn,
          transcript: () => chat.items,
          origin,
          steering,
          signal: abort.signal,
          emit: (e) => emit(e.type === "notice" ? { ...e, id: randomUUID() } : e),
        });
      } catch (e) {
        if (!abort.signal.aborted) emit({ type: "error", id: randomUUID(), ...describeError(e) });
      } finally {
        clearInterval(saver);
        ws.agents.off("activity", changed);
      }
      // What the model didn't get to read goes back to the person's queue, to be sent next.
      const left = steering.take();
      if (left.length) emit({ type: "unsteered", ids: left.map((m) => m.id) });
      if (abort.signal.aborted) emit({ type: "notice", id: randomUUID(), text: String(abort.signal.reason) });
      const reply = chat.items.findLast((it) => it.role === "assistant");
      const deletes = !!reply?.parts.some((p) => p.kind === "tool" && !!p.name && DELETING.has(p.name));
      const result = reply?.changed?.length ? turnResult(ws.doc, reply.changed, before, deletes) : {};
      chat.at = Date.now();
      chat.run = null;
      emit({ type: "end", stop: abort.signal.aborted ? "stopped" : stop, ...result });
      chat.listeners.clear();
      ws.holds.delete(chat);
      this.save(chat);
      this.saveModel(chat);
      this.tell(chat);
    };
    // The run is set before anything can end it.
    let finished = () => {};
    chat.run = { abort, steering, done: new Promise<void>((resolve) => (finished = resolve)) };
    ws.holds.add(chat);
    this.save(chat);
    this.tell(chat);
    void work()
      .catch((e) => console.error("[design] a chat reply failed:", e))
      .finally(finished);
  }

  async stop(owner: string, id: string): Promise<boolean> {
    const run = (await this.find(owner, id))?.run;
    run?.abort.abort("Stopped.");
    return !!run;
  }

  /** Pass a message to the reply running in a conversation. False when none is running. */
  async steer(owner: string, id: string, m: { id: string; text: string }): Promise<boolean> {
    const chat = await this.find(owner, id);
    if (!chat?.run || chat.run.abort.signal.aborted) return false;
    const e: ChatEvent = { type: "steer", id: m.id, text: m.text };
    chat.items = applyChatEvent(chat.items, e);
    for (const listener of chat.listeners) listener(e);
    chat.run.steering.add(m);
    return true;
  }

  /** The person's answer to Claude Code's question, from any of their devices. */
  async answer(owner: string, question: string, allow: boolean): Promise<boolean> {
    for (const chat of (await this.chats(owner)).values()) {
      if (!chat.run || !chat.items.some((it) => it.role === "assistant" && it.parts.some((p) => p.kind === "ask" && p.id === question)))
        continue;
      if (!answerPermission(question, allow)) return false;
      const e: ChatEvent = { type: "answered", id: question, status: allow ? "allowed" : "denied" };
      chat.items = applyChatEvent(chat.items, e);
      for (const listener of chat.listeners) listener(e);
      return true;
    }
    return false;
  }

  // ---------- changes ----------

  async setUndone(owner: string, id: string, itemId: string, undone: boolean): Promise<boolean> {
    const chat = await this.find(owner, id);
    if (!chat?.items.some((it) => it.id === itemId && it.role === "assistant")) return false;
    chat.items = chat.items.map((it) => (it.id === itemId && it.role === "assistant" ? { ...it, undone } : it));
    this.save(chat);
    return true;
  }

  /** Delete a conversation; `restore` brings it back for a while. */
  async remove(owner: string, id: string): Promise<boolean> {
    const chat = await this.find(owner, id);
    if (!chat) return false;
    chat.run?.abort.abort("Stopped.");
    chat.deleted = setTimeout(() => void this.erase(chat), UNDO_MS);
    chat.deleted.unref();
    this.tell(chat);
    return true;
  }

  async restore(owner: string, id: string): Promise<boolean> {
    const chat = (await this.chats(owner)).get(id);
    if (!chat?.deleted) return false;
    this.undelete(chat);
    this.save(chat);
    this.saveModel(chat);
    this.tell(chat);
    return true;
  }

  private undelete(chat: Chat) {
    clearTimeout(chat.deleted);
    chat.deleted = undefined;
  }

  private async erase(chat: Chat) {
    (await this.chats(chat.owner)).delete(chat.id);
    await chat.run?.done;
    await chat.writing;
    const dir = this.dirFor(chat.owner);
    for (const name of [`${chat.id}.json`, `${chat.id}.model.json`]) await rm(join(dir, name), { force: true });
  }

  /** Conversations a browser kept before they lived here. Ones that are here already stay as they are. */
  async import(owner: string, saved: { id: string; at: number; items: ChatItem[] }[]) {
    const chats = await this.chats(owner);
    for (const s of saved) {
      if (chats.has(s.id) || !s.items.length) continue;
      const chat = this.make(owner, s.id, s.at, settleItems(s.items).slice(-MAX_ITEMS));
      chats.set(s.id, chat);
      this.save(chat);
    }
    this.prune(chats);
  }

  private prune(chats: Map<string, Chat>) {
    const idle = [...chats.values()].filter((c) => !c.run).sort((a, b) => a.at - b.at);
    for (const c of idle.slice(0, Math.max(0, chats.size - MAX_CHATS))) void this.erase(c);
  }

  /** The person's other devices with this design open hear about it (their list, and what to attach to). */
  private tell(chat: Chat) {
    this.ws.sync.sendTo(chat.owner, { type: "chat", chat: { ...this.summary(chat), ...(chat.deleted ? { deleted: true } : {}) } });
  }

  // ---------- files ----------

  private async modelOf(chat: Chat): Promise<ModelState> {
    if (chat.model) return chat.model;
    let model: ModelState = { memories: [] };
    try {
      const saved = JSON.parse(await readFile(join(this.dirFor(chat.owner), `${chat.id}.model.json`), "utf8")) as {
        images?: SentImages | null;
      };
      model = readModelState(saved);
      chat.images ??= saved.images ?? null;
    } catch {
      // none yet, or unreadable: the model is told what was said (handoff.ts)
    }
    chat.model ??= model;
    return chat.model;
  }

  private save(chat: Chat) {
    if (chat.deleted) return;
    this.write(chat, `${chat.id}.json`, { id: chat.id, at: chat.at, running: !!chat.run, items: chat.items });
  }

  private saveModel(chat: Chat) {
    if (!chat.deleted && chat.model) this.write(chat, `${chat.id}.model.json`, { ...chat.model, images: chat.images });
  }

  private write(chat: Chat, name: string, data: unknown) {
    const text = JSON.stringify(data);
    const dir = this.dirFor(chat.owner);
    chat.writing = chat.writing
      .then(async () => {
        await mkdir(dir, { recursive: true, mode: 0o700 });
        const tmp = join(dir, `.${name}.${process.pid}.tmp`);
        await writeFile(tmp, text, { mode: 0o600 });
        await rename(tmp, join(dir, name));
      })
      .catch((e: Error) => console.error(`[design] couldn't save a chat: ${e.message}`));
  }

  /** The design is closing: replies stop, and everything is on disk. */
  private async close() {
    for (const [owner, loading] of this.owners) {
      const chats = await loading.catch(() => null);
      for (const chat of chats?.values() ?? []) {
        if (chat.run) {
          chat.run.abort.abort("Stopped: the design was closed.");
          await chat.run?.done;
        }
        if (chat.deleted) {
          clearTimeout(chat.deleted);
          await this.erase(chat);
        }
        await chat.writing;
      }
      this.owners.delete(owner);
    }
  }
}
