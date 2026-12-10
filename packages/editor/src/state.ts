import { create } from "zustand";

export type Camera = { x: number; y: number; zoom: number };
export type Tool = "move" | "hand" | "frame" | "rect" | "text" | "image";
export type Rect = { x: number; y: number; w: number; h: number };

type EditorState = {
  camera: Camera;
  selection: string[];
  hover: string | null;
  tool: Tool;
  /** Layer whose text is being edited in place. */
  editing: string | null;
  /** Bumped on every doc change so views re-read the doc. */
  version: number;
  tokens: string;
  connected: boolean;
  loaded: boolean;
  server: { name: string; mcpUrl: string } | null;
  toast: { text: string; at: number } | null;

  setCamera: (c: Camera) => void;
  select: (ids: string[] | string | null) => void;
  setHover: (id: string | null) => void;
  setTool: (t: Tool) => void;
  setEditing: (id: string | null) => void;
  bumpVersion: () => void;
  setTokens: (css: string) => void;
  setConnected: (v: boolean) => void;
  setLoaded: () => void;
  setServerInfo: (s: { name: string; mcpUrl: string }) => void;
  notify: (text: string) => void;
};

const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export const useEditor = create<EditorState>((set) => ({
  camera: { x: 80, y: 80, zoom: 0.5 },
  selection: [],
  hover: null,
  tool: "move",
  editing: null,
  version: 0,
  tokens: "",
  connected: false,
  loaded: false,
  server: null,
  toast: null,

  setCamera: (camera) => set({ camera }),
  select: (ids) =>
    set((s) => {
      const next = ids === null ? [] : typeof ids === "string" ? [ids] : [...new Set(ids)];
      return sameIds(s.selection, next) ? s : { selection: next };
    }),
  setHover: (hover) => set((s) => (s.hover === hover ? s : { hover })),
  setTool: (tool) => set({ tool }),
  setEditing: (editing) => set({ editing }),
  bumpVersion: () => set((s) => ({ version: s.version + 1 })),
  setTokens: (tokens) => set({ tokens }),
  setConnected: (connected) => set({ connected }),
  setLoaded: () => set((s) => (s.loaded ? s : { loaded: true })),
  setServerInfo: (server) => set({ server }),
  notify: (text) => set({ toast: { text, at: Date.now() } }),
}));

/** Transient visuals drawn during gestures, in viewport (screen) coordinates. */
export type Guide = { x1: number; y1: number; x2: number; y2: number; label?: string };
type OverlayState = {
  guides: Guide[];
  insertion: Rect | null;
  dropTarget: string | null;
  marquee: Rect | null;
  draft: Rect | null;
  set: (p: Partial<Omit<OverlayState, "set" | "clear">>) => void;
  clear: () => void;
};

export const useOverlay = create<OverlayState>((set) => ({
  guides: [],
  insertion: null,
  dropTarget: null,
  marquee: null,
  draft: null,
  set: (p) => set(p),
  clear: () => set({ guides: [], insertion: null, dropTarget: null, marquee: null, draft: null }),
}));

/**
 * Is this key/clipboard event meant for a text field (or the text being edited)?
 * Uses the event's own target: a field may blur itself on Enter before the
 * event reaches the window, so document.activeElement isn't reliable.
 */
export const isTyping = (e: Event) => {
  if (useEditor.getState().editing) return true;
  const target = e.composedPath()[0];
  if (!(target instanceof Element)) return false;
  if (target.closest("input, textarea, select, [contenteditable]")) return true;
  // Enter/Space on a focused button activates the button, nothing else.
  return e instanceof KeyboardEvent && (e.key === "Enter" || e.key === " ") && !!target.closest("button, a[href], summary");
};
