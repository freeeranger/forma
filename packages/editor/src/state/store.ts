import type { ChatSummary, OverrideKey } from "@forma/core";
import type { SnapDraw } from "../canvas/snapping";
import { create } from "zustand";
import type { Features, Personal } from "../lib/api";

export type Camera = { x: number; y: number; zoom: number };
export type Tool =
  | "move"
  | "scale"
  | "hand"
  | "frame"
  | "rect"
  | "ellipse"
  | "line"
  | "arrow"
  | "polygon"
  | "star"
  | "pen"
  | "text"
  | "image"
  | "comment"
  | "shapeBuilder";
/** A vector being edited point by point (canvas/vector.ts): its id and the selected points ("subpath:node"). */
export type VectorEdit = { id: string; sel: string[] };
/** Where style edits go: the layer's base styles, or a breakpoint's or state's overrides (core/overrides.ts). */
export type StyleTarget = "base" | OverrideKey;
export type Rect = { x: number; y: number; w: number; h: number };
export type User = { id: string; name: string; color: string };
/** `was`: other names they had, on their own server. */
export type Account = User & { email: string; was?: string[] };
export type Peer = User & { client: string; cursor: { x: number; y: number } | null; page: string | null; selection: string[] };
export type AgentActivity = { ids: string[]; agent: string; label: string; at: number };
/** An agent's current task, as the server reports it. */
export type AgentStatus = { agent: string; label: string; working: boolean };
export type LeftTab = "layers" | "assets" | "variables";
export type RightTab = "design" | "prototype" | "code";
export type Dialog =
  "preview" | "versions" | "import" | "settings" | "share" | "shortcuts" | "palette" | "brief" | "rename" | "about" | null;
/** The page Settings opens at (null: the first one). */
export type SettingsSection = "appearance" | "general" | "ai" | "devices" | "agents" | "updates" | "figma";
/** Which side panels show, and their widths (remembered per browser). */
/**
 * `leftRail`: the left panel shown as a narrow icon rail (its tabs open as flyouts over the canvas).
 * `leftRailAuto`: the editor collapsed it to make room (App.tsx), so it may expand it again.
 */
export type Panels = {
  left: boolean;
  leftRail: boolean;
  leftRailAuto: boolean;
  right: boolean;
  minimap: boolean;
  leftWidth: number;
  rightWidth: number;
  chatWidth: number;
};
export const PANEL_DEFAULTS: Panels = {
  left: true,
  leftRail: false,
  leftRailAuto: false,
  right: true,
  minimap: true,
  leftWidth: 240,
  rightWidth: 268,
  chatWidth: 340,
};
export const PANEL_LIMITS = { left: [180, 480], right: [240, 480], chat: [280, 640] } as const;

const FOLLOW_KEY = "forma-follow-ai";
function loadFollowAI(): boolean {
  try {
    // On unless turned off: while prompting you almost always want to watch (it pauses when you move the view).
    return localStorage.getItem(FOLLOW_KEY) !== "0";
  } catch {
    return true;
  }
}
export function setFollowAI(on: boolean) {
  useEditor.getState().set({ followAI: on });
  try {
    localStorage.setItem(FOLLOW_KEY, on ? "1" : "0");
  } catch {
    // storage unavailable: for this session only
  }
}

/** View toggles that outlast a reload (outline mode is a quick check, so it doesn't). */
const VIEW_KEY = "forma-view";
type View = { rulers: boolean; pixelGrid: boolean };
function loadView(): View {
  const view = { rulers: false, pixelGrid: true };
  try {
    const saved = JSON.parse(localStorage.getItem(VIEW_KEY) ?? "null") as Partial<View> | null;
    if (saved && typeof saved === "object") {
      if (typeof saved.rulers === "boolean") view.rulers = saved.rulers;
      if (typeof saved.pixelGrid === "boolean") view.pixelGrid = saved.pixelGrid;
    }
  } catch {
    // storage unavailable: defaults
  }
  return view;
}

const PANELS_KEY = "forma-panels";
function loadPanels(): Panels {
  try {
    const saved = JSON.parse(localStorage.getItem(PANELS_KEY) ?? "null") as Partial<Panels> | null;
    if (saved && typeof saved === "object") return { ...PANEL_DEFAULTS, ...saved };
  } catch {
    // storage unavailable: defaults
  }
  return PANEL_DEFAULTS;
}
export type ToastAction = { label: string; run: () => void };
export type Toast = { text: string; at: number; action?: ToastAction };
/** A comment being written: where its pin goes. */
export type DraftComment = { frame: string | null; target: string | null; x: number; y: number };

type EditorState = {
  camera: Camera;
  selection: string[];
  hover: string | null;
  tool: Tool;
  /** Layer whose text is being edited in place. */
  editing: string | null;
  /** Bumped on every doc change so views re-read the doc. */
  version: number;
  connected: boolean;
  loaded: boolean;
  server: { name: string; mcpUrl: string } | null;
  toast: Toast | null;

  /** The page on screen (per editor, not shared). */
  page: string | null;
  /** This editor's identity and rights, from the server's hello. */
  me: { client: string; user: User; role: "edit" | "view" } | null;
  features: Features;
  /** Hosted mode details (null when running locally). `personal`: one person's own server, not a team's. */
  hosted: { publicUrl: string; personal: Personal | null; user: Account | null } | null;
  peers: Peer[];
  agentHistory: { undo: string | null; redo: string | null };
  agentActivity: AgentActivity[];
  agentStatus: AgentStatus[];

  leftTab: LeftTab;
  rightTab: RightTab;
  panels: Panels;
  /** Layer being renamed in the Layers panel (from a menu or F2). */
  renaming: string | null;
  chatOpen: boolean;
  /** Bumped to ask the chat panel to focus its message box (opening it first). */
  chatFocusRequest: number;
  /** The one-line AI prompt under the selection (Mod+Enter, or the "Ask AI" pill) is open. */
  quickAsk: boolean;
  /** A chat reply finished while the AI chat was closed (after a quick ask): a dot on its button. */
  chatUnseen: boolean;
  /** What the server last said about one of this person's chats (another device may have started a reply). */
  chatNews: (ChatSummary & { deleted?: true }) | null;
  /** Follow AI: the view follows the layers agents change (canvas/follow.ts). Remembered per browser. */
  followAI: boolean;
  /** Following is paused for a moment because the person moved the view. */
  followPaused: boolean;
  commentsOpen: boolean;
  /** On a phone: the sheet with the pages and layers. */
  layersOpen: boolean;
  activeComment: string | null;
  draftComment: DraftComment | null;
  dialog: Dialog;
  /** Where Settings opens; set with `dialog: "settings"`. */
  settingsSection: SettingsSection | null;
  /** Which way in the import dialog opens on; set with `dialog: "import"`. */
  importFrom: "url" | "figma";
  /** The page it was opened for (a link shared to the Android app). */
  importUrl: string;
  /** Frame shown by the preview dialog. */
  previewFrame: string | null;
  /** Plugin running in the floating plugin panel. */
  plugin: { id: string; name: string; main: string; width?: number; height?: number } | null;
  /** What style edits change: all sizes (base), one breakpoint, or one state. */
  styleTarget: StyleTarget;
  /** The frame drawn at the breakpoint's width while a breakpoint is the target. */
  breakpointFrame: string | null;
  vectorEdit: VectorEdit | null;
  /** Layout guides on frames are drawn (Shift+G). */
  guidesVisible: boolean;
  /** Rulers along the canvas's top and left edges (Shift+R); drag guides out of them. */
  rulers: boolean;
  /** The pixel grid at high zoom (Shift+'). */
  pixelGrid: boolean;
  /** Outline view (Mod+Y): every layer as a thin outline, no fills. */
  outlines: boolean;
  /** The find and replace bar (Mod+F). */
  findOpen: boolean;
  /** The path the pen is drawing: the vector and which of its subpaths. */
  pen: { id: string; si: number } | null;

  setCamera: (c: Camera) => void;
  select: (ids: string[] | string | null) => void;
  setHover: (id: string | null) => void;
  setTool: (t: Tool) => void;
  setEditing: (id: string | null) => void;
  bumpVersion: () => void;
  setConnected: (v: boolean) => void;
  setLoaded: () => void;
  setServerInfo: (s: { name: string; mcpUrl: string }) => void;
  /** Show a short message, optionally with one action button ("View", "Undo"). */
  notify: (text: string, action?: ToastAction) => void;
  set: (p: Partial<EditorState>) => void;
};

const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export const useEditor = create<EditorState>((set) => ({
  camera: { x: 80, y: 80, zoom: 0.5 },
  selection: [],
  hover: null,
  tool: "move",
  editing: null,
  version: 0,
  connected: false,
  loaded: false,
  server: null,
  toast: null,

  page: null,
  me: null,
  features: { chat: true, hosted: false, figma: true },
  hosted: null,
  peers: [],
  agentHistory: { undo: null, redo: null },
  agentActivity: [],
  agentStatus: [],

  leftTab: "layers",
  rightTab: "design",
  panels: loadPanels(),
  renaming: null,
  chatOpen: false,
  chatFocusRequest: 0,
  quickAsk: false,
  chatUnseen: false,
  chatNews: null,
  followAI: loadFollowAI(),
  followPaused: false,
  commentsOpen: false,
  layersOpen: false,
  activeComment: null,
  draftComment: null,
  dialog: null,
  settingsSection: null,
  importFrom: "url",
  importUrl: "",
  previewFrame: null,
  plugin: null,
  styleTarget: "base",
  breakpointFrame: null,
  vectorEdit: null,
  guidesVisible: true,
  ...loadView(),
  outlines: false,
  findOpen: false,
  pen: null,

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
  setConnected: (connected) => set({ connected }),
  setLoaded: () => set((s) => (s.loaded ? s : { loaded: true })),
  setServerInfo: (server) => set({ server }),
  notify: (text, action) => set({ toast: { text, at: Date.now(), action } }),
  // Opening the AI chat counts as seeing its reply.
  set: (p) => set(p.chatOpen ? { ...p, chatUnseen: false } : p),
}));

/** The right panel is on screen: turned on, or showing the comments in comment mode (even if it's turned off). */
export const rightShown = (s: Pick<EditorState, "panels" | "commentsOpen">) => s.panels.right || s.commentsOpen;

/**
 * Comment mode, as in Figma: the comment tool (a click on the canvas places a comment) and the
 * comments list (it takes the right panel's place) are one state. Turning on either turns on the
 * other; picking another tool or closing the list ends both. The AI chat is separate and stays as it is.
 */
useEditor.subscribe((s, prev) => {
  const commenting = s.tool === "comment";
  if (commenting && prev.tool !== "comment" && !s.commentsOpen) s.set({ commentsOpen: true });
  else if (s.commentsOpen && !prev.commentsOpen && !commenting) s.setTool("comment");
  else if (!commenting && prev.tool === "comment" && s.commentsOpen) s.set({ commentsOpen: false, draftComment: null });
  else if (!s.commentsOpen && prev.commentsOpen && commenting) {
    s.set({ draftComment: null });
    s.setTool("move");
  }
});

useEditor.subscribe((s, prev) => {
  if (s.rulers === prev.rulers && s.pixelGrid === prev.pixelGrid) return;
  try {
    localStorage.setItem(VIEW_KEY, JSON.stringify({ rulers: s.rulers, pixelGrid: s.pixelGrid }));
  } catch {
    // not remembered: fine
  }
});

useEditor.subscribe((s, prev) => {
  if (s.panels === prev.panels) return;
  try {
    localStorage.setItem(PANELS_KEY, JSON.stringify(s.panels));
  } catch {
    // not remembered: fine
  }
});

export const setPanels = (p: Partial<Panels>) => useEditor.getState().set({ panels: { ...useEditor.getState().panels, ...p } });

/** Can this editor change the design? (View-only share links can't.) */
export const canEdit = () => useEditor.getState().me?.role !== "view";

/** Transient visuals drawn during gestures, in viewport (screen) coordinates. */
export type Guide = { x1: number; y1: number; x2: number; y2: number; label?: string };
type OverlayState = {
  guides: Guide[];
  /** Smart guides while moving, resizing or drawing (snapping.ts). */
  snap: SnapDraw | null;
  insertion: Rect | null;
  dropTarget: string | null;
  marquee: Rect | null;
  draft: Rect | null;
  /** A line being drawn (line and arrow tools). */
  draftLine: { x1: number; y1: number; x2: number; y2: number; arrow: boolean } | null;
  /** A layer being turned: its angle, shown by the pointer. */
  angle: { x: number; y: number; deg: number } | null;
  set: (p: Partial<Omit<OverlayState, "set" | "clear">>) => void;
  clear: () => void;
};

export const useOverlay = create<OverlayState>((set) => ({
  guides: [],
  snap: null,
  insertion: null,
  dropTarget: null,
  marquee: null,
  draft: null,
  draftLine: null,
  angle: null,
  set: (p) => set(p),
  clear: () => set({ guides: [], snap: null, insertion: null, dropTarget: null, marquee: null, draft: null, draftLine: null, angle: null }),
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
