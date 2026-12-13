/** The page on screen and switching between pages (each page keeps its own camera). */
import { framesOnPage } from "@design/core";
import { doc, sendPresence } from "./doc";
import { useEditor, type Camera } from "./store";

/** Frames on the current page, in order. */
export function currentFrames(): string[] {
  const page = useEditor.getState().page;
  return page ? framesOnPage(doc, page) : [];
}

const cameras = new Map<string, Camera>();

export function goToPage(id: string, opts: { select?: string[] } = {}) {
  const st = useEditor.getState();
  if (st.page === id) {
    if (opts.select) st.select(opts.select);
    return;
  }
  if (st.page) cameras.set(st.page, st.camera);
  st.set({ page: id, selection: opts.select ?? [], hover: null, editing: null, activeComment: null, draftComment: null });
  const saved = cameras.get(id);
  if (saved) st.setCamera(saved);
  sendPresence();
  return !saved; // true: caller may want to zoom to fit
}
