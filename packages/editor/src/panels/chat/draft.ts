/**
 * The message being written. It's still there when the chat was closed in the meantime, and its text when the page was
 * too (a phone drops one it hasn't shown for a while). Pictures are too big to keep that long. Each conversation has
 * its own: another one starts with an empty box, and what was written waits where it was meant for.
 */
import { create } from "zustand";
import type { Attachment } from "./images";

const KEY = `forma-chat-draft:${location.pathname}`;

function saved(): string {
  try {
    return localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}

type Draft = { text: string; images: Attachment[] };

export const useDraft = create<Draft>(() => ({ text: saved(), images: [] }));

/** What's written in the conversations that aren't on screen, while the page is open. */
const elsewhere = new Map<string, Draft>();

export function switchDraft(from: string, to: string) {
  if (from === to) return;
  elsewhere.set(from, useDraft.getState());
  useDraft.setState(elsewhere.get(to) ?? { text: "", images: [] });
  elsewhere.delete(to);
}

useDraft.subscribe(({ text }, prev) => {
  if (text === prev.text) return;
  try {
    if (text) localStorage.setItem(KEY, text);
    else localStorage.removeItem(KEY);
  } catch {
    // private mode: only while the page is open
  }
});

export const setText = (to: string | ((text: string) => string)) =>
  useDraft.setState((d) => ({ text: typeof to === "string" ? to : to(d.text) }));
export const setImages = (to: (images: Attachment[]) => Attachment[]) => useDraft.setState((d) => ({ images: to(d.images) }));
