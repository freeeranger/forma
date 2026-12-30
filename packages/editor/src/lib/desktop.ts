/**
 * The desktop app (packages/desktop): its preload script gives the editor `window.formaDesktop`.
 * In a browser there's no bridge and none of this runs.
 *
 * Its menus run editor commands by id. A key press goes to the page first and reaches the menu only if
 * the page didn't handle it (a shortcut that doesn't prevent the default, like Shift+1, still gets
 * there), so a command from a menu shortcut runs only when the editor didn't already run it for that
 * key press, and not while typing. Undo, redo and select all in a text field are the field's own: on a
 * Mac they come through the menu, and are done natively.
 */
import { ranShortcut } from "../app/shortcuts";
import { runAction } from "../commands/actions";
import { modalOpen } from "../dialogs/Dialog";
import { useEditor } from "../state/store";

export type RecentDesign = { dir: string; name: string };
/** A design the start page lists (packages/desktop/src/library.ts). */
export type LibraryItem = {
  key: string;
  dir: string;
  name: string;
  openedAt: number | null;
  folder: string;
  exists: boolean;
  pinned: boolean;
};
export type Library = { recent: LibraryItem[]; pinned: LibraryItem[]; examples: LibraryItem[] };
/** "nightly" is what phone apps from before 0.5.0 call canary. */
export type UpdateChannel = "stable" | "canary" | "nightly";
export type UpdateMode = "auto" | "ask" | "off";
export type UpdatePrefs = { channel: UpdateChannel; mode: UpdateMode };
export type UpdateStatus = {
  current: string;
  prefs: UpdatePrefs;
  phase: "idle" | "checking" | "available" | "downloading" | "ready" | "installing";
  /** `page`: what's new in it, when that's written down somewhere. */
  update: { version: string; channel: UpdateChannel; commit: string | null; date: string | null; page: string | null } | null;
  progress: number | null;
  checkedAt: number | null;
  error: string | null;
  /** Why this copy can't install updates itself. */
  manual: string | null;
  /** On a phone, while "installing": it's downloaded, and waits for the AI, which it would cut off. */
  waiting?: boolean;
  /** On a phone: Android still asks before each install. Once it has let one through, they can go in by themselves. */
  asks?: boolean;
};
export type DesktopPlatform = "darwin" | "win32" | "linux";
type TextCommand = "undo" | "redo" | "selectAll";

type Bridge = {
  platform: DesktopPlatform;
  newDesign(): void;
  openDesign(): void;
  openRecent(dir: string): void;
  recent(): Promise<RecentDesign[]>;
  /** The start page's lists (null anywhere else). */
  library(): Promise<Library | null>;
  forgetRecent(dir: string): void;
  pin(dir: string, on: boolean): void;
  revealDir(dir: string): void;
  openExample(key: string): void;
  version(): Promise<string>;
  /** Updates: the version running, which ones you get, and what's under way (packages/desktop/src/updates.ts). */
  updates(): Promise<UpdateStatus | null>;
  onUpdates(fn: (status: UpdateStatus) => void): () => void;
  setUpdatePrefs(prefs: Partial<UpdatePrefs>): void;
  /** Install the update and restart (downloading it first), or open its download page if this copy can't. */
  installUpdate(): void;
  onRecentChanged(fn: () => void): () => void;
  /** Show this design's folder in Finder / Explorer / the file manager. */
  reveal(): void;
  /** Rename a design (its folder): this one with `dir` null, else one the start page lists. False if it wasn't renamed. */
  rename(dir: string | null, name: string): Promise<boolean>;
  duplicate(dir: string): void;
  /** Move a design the start page lists to the system's trash. */
  trash(dir: string): void;
  /** Close this design's window (the last one closed shows the start window). */
  close(): void;
  /** Show the start window (recent, pinned and example designs). */
  showStart(): void;
  /** The theme in use is dark (the window's own buttons follow). */
  setDark(dark: boolean): void;
  /** The interface scale (1 = 100%), for every window of the app. */
  scale(): Promise<number>;
  setScale(factor: number): void;
  onScaleChanged(fn: (factor: number) => void): () => void;
  quit(): void;
  /** The app menu's About: show the About dialog. */
  onAbout(fn: () => void): () => void;
  /** Check now. From a menu it answers in a dialog; `quiet` leaves the answer to Settings. */
  checkForUpdates(quiet?: boolean): void;
  /** Undo, redo or select all in whatever has the focus (a text field, a plugin's frame). */
  native(command: TextCommand): void;
  onCommand(fn: (id: string, viaKey: boolean) => void): () => void;
  onFullScreen(fn: (on: boolean) => void): () => void;
};

export const desktop: Bridge | undefined = (window as unknown as { formaDesktop?: Bridge }).formaDesktop;

/** On Windows and Linux the desktop app's windows have no title bar of the system's: the editor draws one (TitleBar.tsx). */
export const ownTitleBar = !!desktop && desktop.platform !== "darwin";

const TEXT: Record<string, TextCommand> = { "edit.undo": "undo", "edit.redo": "redo", "edit.selectAll": "selectAll" };

/** The focused element, through shadow roots (text being edited on the canvas is inside one). */
function focused(): Element | null {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

/** Is the person typing somewhere (a field, text on the canvas, a plugin's frame)? */
function typing(): boolean {
  if (useEditor.getState().editing) return true;
  const el = focused();
  return !!el && (el.tagName === "IFRAME" || !!el.closest("input, textarea, select, [contenteditable]"));
}

/**
 * A design was renamed, so its folder and its id changed (the app calls this in any of its pages: they share
 * one origin). What the editor keeps per design in the browser moves along: keys with its path (which chat
 * is open), and the comments read, kept by name.
 */
function designMoved(fromPath: string, toPath: string, fromName: string, toName: string) {
  const byName = `design.comments-read:local:${fromName}:`;
  for (const key of Object.keys(localStorage)) {
    const next = key.includes(fromPath)
      ? key.replace(fromPath, toPath)
      : key.startsWith(byName)
        ? `design.comments-read:local:${toName}:${key.slice(byName.length)}`
        : null;
    const value = localStorage.getItem(key);
    if (next === null || value === null) continue;
    localStorage.setItem(next, value);
    localStorage.removeItem(key);
  }
}

/** Set up the editor for the desktop app (once, at startup). */
export function installDesktop() {
  if (!desktop) return;
  (window as unknown as { designMoved: typeof designMoved }).designMoved = designMoved;
  const root = document.documentElement;
  root.dataset.desktop = desktop.platform;
  if (ownTitleBar) root.dataset.titlebar = "";
  // Over whatever else is open: About comes from the app's menu, wherever you are.
  desktop.onAbout(() => useEditor.getState().set({ dialog: "about" }));
  desktop.onFullScreen((on) => {
    if (on) root.dataset.fullscreen = "";
    else delete root.dataset.fullscreen;
  });

  let last: { e: KeyboardEvent; at: number } | null = null;
  window.addEventListener("keydown", (e) => (last = { e, at: performance.now() }), true);
  desktop.onCommand((id, viaKey) => {
    const text = TEXT[id];
    if (text && typing()) return desktop!.native(text);
    if (viaKey) {
      // The key press that got to the menu: the page saw it just now (unless the focus was elsewhere).
      const seen = last && performance.now() - last.at < 500 ? last.e : null;
      if (seen && (seen.defaultPrevented || ranShortcut(seen))) return;
      // Shortcuts wait while you type or a dialog is open, as they do in the page.
      if (typing() || useEditor.getState().dialog || modalOpen()) return;
    }
    runAction(id);
  });
}
