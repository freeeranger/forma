/**
 * The message being written. It's still there when the chat was closed in the meantime, and its text when the page was
 * too (a phone drops one it hasn't shown for a while). Pictures are too big to keep that long.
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

export const useDraft = create<{ text: string; images: Attachment[] }>(() => ({ text: saved(), images: [] }));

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
