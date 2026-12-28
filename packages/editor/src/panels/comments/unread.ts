/**
 * Unread comment threads and reply notifications, per viewer and per design.
 * Read state lives in localStorage as the id of the last message seen in each
 * thread: ids rather than timestamps, so clock differences between browsers,
 * the server and agents can't hide a reply. Your own messages never count.
 */
import { create } from "zustand";
import { commentsOf, listComments, listPages, readComment, type Comment } from "@forma/core";
import { fileId } from "../../lib/api";
import { isPhone } from "../../lib/phone";
import { zoomToSelection } from "../../commands/editing";
import { doc } from "../../state/doc";
import { goToPage } from "../../state/page";
import { isMe, shownName } from "../../state/me";
import { useEditor } from "../../state/store";
import { useChanges } from "../../state/changes";

type Message = { id: string; author: string; text: string; ai: boolean };
/** Thread id → id of the last message this viewer has seen. */
type Seen = Record<string, string>;

/** null until the first sync, when there is nothing to compare against yet. */
const useSeen = create<{ seen: Seen | null }>(() => ({ seen: null }));

const messagesOf = (c: Comment): Message[] => [{ id: c.id, author: c.author, text: c.text, ai: c.ai }, ...c.replies];
const isMine = (m: Message) => !m.ai && isMe(m.author);
const allThreads = () => listComments(doc, { includeResolved: true });

export function isUnread(c: Comment, seen = useSeen.getState().seen): boolean {
  if (!seen) return false;
  const messages = messagesOf(c);
  const last = seen[c.id];
  const from = last === undefined ? 0 : messages.findIndex((m) => m.id === last) + 1;
  // The seen message is gone (a version was restored): don't guess, treat it as read.
  if (last !== undefined && from === 0) return false;
  return messages.slice(from).some((m) => !isMine(m));
}

/** Is this thread unread? Re-renders when read state changes. */
export function useUnread(c: Comment): boolean {
  const seen = useSeen((s) => s.seen);
  useEditor((s) => s.me?.user.name);
  return isUnread(c, seen);
}

const countUnread = (seen = useSeen.getState().seen) => (seen ? allThreads().filter((c) => isUnread(c, seen)).length : 0);

/** Unread threads in the whole design (for a badge on the Comments button). */
export function useUnreadCount(): number {
  useChanges(["comments"]);
  useEditor((s) => s.me?.user.name);
  const seen = useSeen((s) => s.seen);
  return countUnread(seen);
}

const storageKey = () => {
  const st = useEditor.getState();
  return st.me ? `design.comments-read:${fileId ?? `local:${st.server?.name ?? ""}`}:${st.me.user.id}` : null;
};

function load(): Seen | null {
  const key = storageKey();
  if (!key) return null;
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? "null") as { seen?: unknown } | null;
    return parsed && typeof parsed.seen === "object" && parsed.seen ? (parsed.seen as Seen) : null;
  } catch {
    return null; // storage blocked or garbled: start fresh
  }
}

function save(seen: Seen) {
  useSeen.setState({ seen });
  const key = storageKey();
  if (!key) return;
  const live = commentsOf(doc);
  // Forget deleted threads so the record doesn't grow forever.
  const kept = Object.fromEntries(Object.entries(seen).filter(([id]) => live.has(id)));
  try {
    localStorage.setItem(key, JSON.stringify({ seen: kept }));
  } catch {
    // Unavailable (private mode, quota): read state lasts for this tab only.
  }
}

const lastId = (c: Comment) => (c.replies.length ? c.replies[c.replies.length - 1].id : c.id);

function markThreads(threads: Comment[]) {
  const seen = useSeen.getState().seen;
  if (!seen || !threads.some((c) => seen[c.id] !== lastId(c))) return;
  save({ ...seen, ...Object.fromEntries(threads.map((c) => [c.id, lastId(c)])) });
}

export function markRead(id: string) {
  const c = readComment(doc, id);
  if (c) markThreads([c]);
}

export const markAllRead = () => markThreads(allThreads());

/** Go to a thread's page, open it on the canvas and mark it read. */
export function openThread(id: string) {
  const c = readComment(doc, id);
  if (!c) return;
  const st = useEditor.getState();
  if (c.page && c.page !== st.page) goToPage(c.page);
  st.set({ commentsOpen: true, activeComment: id, draftComment: null });
  markRead(id);
  // (A phone's sheet finds the pin itself, and a selection would be what's left when it closes.)
  if (c.frame && !isPhone()) {
    st.select(c.frame);
    requestAnimationFrame(() => zoomToSelection());
  }
}

// ---------- notifications ----------

/** Message ids already in the doc; null until the first sync has been read. */
let known: Set<string> | null = null;
/** A notification that arrived while the tab was hidden, shown when it's back. */
let pending: { text: string; id: string } | null = null;
let titlePrefix = "";

const clip = (text: string, max = 60) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};

/** The first full sync: everything already there counts as known, and as read for a first-time viewer. */
function init() {
  if (known || !useEditor.getState().me) return;
  const threads = allThreads();
  known = new Set(threads.flatMap((c) => messagesOf(c).map((m) => m.id)));
  const stored = load();
  if (stored) useSeen.setState({ seen: stored });
  else save(Object.fromEntries(threads.map((c) => [c.id, lastId(c)])));
}

/** The open thread is on screen: whatever arrives in it is read. */
function markVisibleRead() {
  const st = useEditor.getState();
  if (st.activeComment && !document.hidden) markRead(st.activeComment);
}

function show(note: { text: string; id: string }) {
  pending = null;
  useEditor.getState().notify(note.text, { label: "View", run: () => openThread(note.id) });
}

function onComments() {
  if (!known) return;
  const fresh: { c: Comment; m: Message }[] = [];
  for (const c of allThreads()) {
    for (const m of messagesOf(c)) {
      if (known.has(m.id)) continue;
      known.add(m.id);
      // Only threads you started or replied in, and not your own messages.
      if (!isMine(m) && messagesOf(c).some((x) => isMine(x))) fresh.push({ c, m });
    }
  }
  markVisibleRead();
  const news = fresh.filter(({ c }) => isUnread(c));
  if (news.length) {
    const { c, m } = news[news.length - 1];
    const st = useEditor.getState();
    const where = c.page && c.page !== st.page ? ` on ${listPages(doc).find((p) => p.id === c.page)?.name ?? "another page"}` : "";
    const text = news.length > 1 ? `${news.length} new replies` : `${shownName(m.author)} replied${where}: ${clip(m.text)}`;
    if (document.hidden) pending = { text, id: c.id };
    else show({ text, id: c.id });
  }
  updateTitle();
}

/** "(2) Name · Forma" while the tab is hidden and there's something unread. */
function updateTitle() {
  const current = document.title;
  const base = titlePrefix && current.startsWith(titlePrefix) ? current.slice(titlePrefix.length) : current;
  const n = document.hidden ? countUnread() : 0;
  titlePrefix = n ? `(${n}) ` : "";
  if (current !== titlePrefix + base) document.title = titlePrefix + base;
}

function onVisibility() {
  markVisibleRead();
  if (!document.hidden && pending) {
    const c = readComment(doc, pending.id);
    if (c && isUnread(c)) show(pending);
    else pending = null;
  }
  updateTitle();
}

let running = 0;
let stopWatching = () => {};

const stopOnce = () => {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (--running === 0) stopWatching();
  };
};

/** Watch comments for this viewer (reference counted, so one live watcher); returns a stop function. */
export function startNotifier() {
  if (running++ > 0) return stopOnce();
  const comments = commentsOf(doc);
  comments.observeDeep(onComments);
  if (useEditor.getState().loaded) init();
  const offEditor = useEditor.subscribe((s, prev) => {
    if (s.loaded && (!prev.loaded || s.me !== prev.me)) init();
    if (s.activeComment !== prev.activeComment || s.commentsOpen !== prev.commentsOpen || s.tool !== prev.tool) markVisibleRead();
    // The hello message sets the title right after this store update.
    if (s.server !== prev.server) queueMicrotask(updateTitle);
  });
  const offSeen = useSeen.subscribe(updateTitle);
  document.addEventListener("visibilitychange", onVisibility);
  stopWatching = () => {
    comments.unobserveDeep(onComments);
    offEditor();
    offSeen();
    document.removeEventListener("visibilitychange", onVisibility);
    if (titlePrefix && document.title.startsWith(titlePrefix)) document.title = document.title.slice(titlePrefix.length);
    titlePrefix = "";
  };
  return stopOnce();
}
