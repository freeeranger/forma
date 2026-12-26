/**
 * Windows: one per open design (the editor, from the app's design server), and the start window
 * (recent designs, new, open) when no design is open or when asked for. Also the New and Open dialogs,
 * and what you can do to a design as a whole: rename, duplicate, move to the trash.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { rename } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  app,
  BrowserWindow,
  dialog,
  nativeTheme,
  screen,
  shell,
  type BrowserWindowConstructorOptions,
  type OpenDialogOptions,
  type WebContents,
} from "electron";
import { designNameProblem } from "@forma/core";
import { designId, type DesignHost, type OpenDesign } from "@freeeranger/forma/src/host";
import { moveLocalChats } from "@freeeranger/forma/src/local";
import { LOCK_FILE, LockedError } from "@freeeranger/forma/src/lock";
import { copyExample } from "./library";
import { type Bounds, designName, isDesign, type State } from "./state";

const mac = process.platform === "darwin";
const here = dirname(fileURLToPath(import.meta.url));
const PRELOAD = join(here, "preload.cjs");
export const ICON = join(here, "icon.png");
/** Where macOS draws the window's buttons. The editor's top row makes room there (editor styles/index.css). */
const TRAFFIC_LIGHTS = { x: 16, y: 15 };

const secure = { preload: PRELOAD, sandbox: true, contextIsolation: true, nodeIntegration: false } as const;

type Kind = "design" | "start";

/**
 * On Windows and Linux the page draws the title bar, and the window's buttons are drawn over its right end
 * (Electron's title bar overlay), as tall as the page's top row at this scale: the editor's title bar (36px)
 * and the start window's header (48px). Clear, so the page shows through, a dialog's backdrop included.
 */
const BAR: Record<Kind, number> = { design: 36, start: 48 };
function overlay(kind: Kind, dark: boolean, scale: number) {
  return { color: "#00000000", symbolColor: dark ? "#ececf0" : "#1e1e1e", height: Math.round(BAR[kind] * scale) };
}

/** No title bar on a Mac (the buttons sit in the page's top row); elsewhere the page's own, with the window's buttons over it. */
function frame(kind: Kind, dark: boolean, scale: number): BrowserWindowConstructorOptions {
  return mac
    ? { titleBarStyle: "hidden", trafficLightPosition: TRAFFIC_LIGHTS }
    : { icon: ICON, titleBarStyle: "hidden", titleBarOverlay: overlay(kind, dark, scale) };
}

/** The canvas color while the page loads (editor styles: --of-canvas), so a window doesn't flash white. */
const canvasColor = (dark: boolean) => (dark ? "#141416" : "#ececec");
const panelColor = (dark: boolean) => (dark ? "#1f1f22" : "#ffffff");

export class Desk {
  private readonly designs = new Map<string, { win: BrowserWindow; design: OpenDesign }>();
  private readonly opening = new Map<string, Promise<boolean>>();
  private start: BrowserWindow | null = null;
  /** Set while quitting: windows closing then aren't the person closing designs. */
  quitting = false;

  constructor(
    private readonly host: DesignHost,
    private readonly state: State,
    /** Something the menus show changed (designs open, recent designs, focus). */
    private readonly changed: () => void,
  ) {}

  // ---------- who's who ----------

  kindOf(contents: WebContents): Kind | null {
    if (this.start?.webContents === contents) return "start";
    for (const { win } of this.designs.values()) if (win.webContents === contents) return "design";
    return null;
  }

  designOf(contents: WebContents): OpenDesign | undefined {
    for (const { win, design } of this.designs.values()) if (win.webContents === contents) return design;
    return undefined;
  }

  /** The focused design window (menus act on it). */
  focusedDesign(): BrowserWindow | null {
    const win = BrowserWindow.getFocusedWindow();
    return win && this.kindOf(win.webContents) === "design" ? win : null;
  }

  private idOf(win: BrowserWindow): string | undefined {
    for (const [id, d] of this.designs) if (d.win === win) return id;
    return undefined;
  }

  openDirs(): string[] {
    return [...this.designs.values()].map((d) => d.design.dir);
  }

  get hasWindows(): boolean {
    return this.designs.size > 0 || !!this.start;
  }

  // ---------- designs ----------

  /** Open a design folder in a window (or bring its window forward). False if it couldn't be opened. */
  open(dir: string): Promise<boolean> {
    const path = resolve(dir);
    const id = designId(path);
    const open = this.designs.get(id);
    if (open) {
      if (open.win.isMinimized()) open.win.restore();
      open.win.focus();
      return Promise.resolve(true);
    }
    const pending = this.opening.get(id);
    if (pending) return pending;
    const opening = this.openNew(path).finally(() => this.opening.delete(id));
    this.opening.set(id, opening);
    return opening;
  }

  private async openNew(dir: string): Promise<boolean> {
    let design: OpenDesign;
    try {
      design = await this.host.openDesign(dir);
    } catch (e) {
      const locked = e instanceof LockedError;
      await dialog.showMessageBox({
        type: locked ? "info" : "error",
        message: locked ? `“${designName(dir)}” is open somewhere else` : `Couldn't open “${designName(dir)}”`,
        detail: (e as Error).message,
      });
      return false;
    }
    const win = this.designWindow(design);
    this.designs.set(design.id, { win, design });
    this.state.opened(dir);
    app.addRecentDocument(dir);
    this.rememberSession();
    this.start?.close();
    this.changed();
    return true;
  }

  private designWindow(design: OpenDesign): BrowserWindow {
    const bounds = this.nextBounds();
    const win = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      minWidth: 640,
      minHeight: 420,
      show: false,
      title: design.name,
      backgroundColor: canvasColor(this.dark),
      ...frame("design", this.dark, this.state.scale),
      webPreferences: { ...secure, zoomFactor: this.state.scale },
    });
    // The editor has its own main menu; the app's menu still answers its shortcuts.
    if (!mac) win.setMenuBarVisibility(false);
    if (bounds.maximized) win.maximize();
    win.once("ready-to-show", () => win.show());

    const fullScreen = () => win.webContents.send("window:fullscreen", win.isFullScreen());
    win.on("enter-full-screen", fullScreen);
    win.on("leave-full-screen", fullScreen);
    win.webContents.on("did-finish-load", fullScreen);

    let timer: NodeJS.Timeout | null = null;
    const remember = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => this.rememberBounds(win), 400);
    };
    win.on("resize", remember);
    win.on("move", remember);
    win.on("close", () => this.rememberBounds(win));
    win.on("closed", () => {
      if (timer) clearTimeout(timer);
      // Looked up, not remembered: a renamed design moves to another id in the same window.
      const id = this.idOf(win);
      if (id) {
        this.designs.delete(id);
        void this.host.closeDesign(id);
      }
      if (!this.quitting) {
        this.rememberSession();
        // Closing the last design goes back to the start window (closing that one quits).
        if (!this.hasWindows) this.showStart();
      }
      this.changed();
    });
    void win.loadURL(design.url);
    return win;
  }

  /** Where a new window goes: the last size, a step down from the window in front if there is one. */
  private nextBounds(): Bounds {
    const work = screen.getPrimaryDisplay().workArea;
    const fallback = {
      width: Math.min(1440, Math.round(work.width * 0.9)),
      height: Math.min(920, Math.round(work.height * 0.9)),
    };
    const saved = this.state.bounds;
    const size = saved ? { width: saved.width, height: saved.height } : fallback;
    const front = this.focusedDesign() ?? [...this.designs.values()].at(-1)?.win;
    if (front) {
      const b = front.getNormalBounds();
      return this.onScreen({ ...size, x: b.x + 28, y: b.y + 28 });
    }
    if (saved) return this.onScreen(saved);
    return { ...size, x: Math.round(work.x + (work.width - size.width) / 2), y: Math.round(work.y + (work.height - size.height) / 2) };
  }

  /** Bounds moved onto a display if they'd be off every screen (a monitor unplugged since). */
  private onScreen(b: Bounds): Bounds {
    const area = screen.getDisplayMatching(b).workArea;
    const width = Math.min(b.width, area.width);
    const height = Math.min(b.height, area.height);
    const x = Math.min(Math.max(b.x, area.x), area.x + area.width - width);
    const y = Math.min(Math.max(b.y, area.y), area.y + area.height - height);
    return { x, y, width, height, maximized: b.maximized };
  }

  private rememberBounds(win: BrowserWindow) {
    if (win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
    this.state.bounds = { ...win.getNormalBounds(), maximized: win.isMaximized() };
  }

  private rememberSession() {
    this.state.session = this.openDirs();
  }

  // ---------- new, open, show ----------

  async newDesign(parent?: BrowserWindow | null): Promise<void> {
    const options = {
      title: "New design",
      defaultPath: join(app.getPath("documents"), "Untitled.forma"),
      buttonLabel: "Create",
      nameFieldLabel: "Name:",
      properties: ["createDirectory" as const, "showOverwriteConfirmation" as const],
    };
    const { canceled, filePath } = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
    if (canceled || !filePath) return;
    const dir = /\.forma$/i.test(filePath) ? filePath : `${filePath}.forma`;
    if (existsSync(dir)) {
      // Never replace a folder: open the design that's there, or say why not.
      if (isDesign(dir)) {
        const { response } = await dialog.showMessageBox({
          type: "question",
          message: `“${designName(dir)}” already exists`,
          detail: "Open that design?",
          buttons: ["Open", "Cancel"],
          defaultId: 0,
          cancelId: 1,
        });
        if (response === 0) await this.open(dir);
        return;
      }
      if (!statSync(dir).isDirectory() || readdirSync(dir).length) {
        await dialog.showMessageBox({ type: "error", message: `“${basename(dir)}” already exists`, detail: "Pick another name." });
        return;
      }
    }
    mkdirSync(dir, { recursive: true });
    await this.open(dir);
  }

  async openDialog(parent?: BrowserWindow | null): Promise<void> {
    const options: OpenDialogOptions = {
      title: "Open design",
      buttonLabel: "Open",
      // A Mac shows .forma folders as documents (the app registers them); elsewhere they're folders.
      properties: mac ? ["openFile", "openDirectory", "createDirectory"] : ["openDirectory"],
      ...(mac ? { filters: [{ name: "Designs", extensions: ["forma"] }] } : {}),
    };
    const { canceled, filePaths } = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
    if (canceled || !filePaths[0]) return;
    await this.openChecked(filePaths[0]);
  }

  /** Open a folder someone picked or passed in: a design, an empty folder (a new design), or a new name ending in .forma. */
  async openChecked(dir: string): Promise<boolean> {
    const path = resolve(dir);
    const fresh = !existsSync(path) ? /\.forma$/i.test(path) : statSync(path).isDirectory() && readdirSync(path).length === 0;
    if (isDesign(path) || fresh) return this.open(path);
    await dialog.showMessageBox({
      type: "error",
      message: `“${basename(path)}” isn't a design`,
      detail: "Open a design folder (it has a forma.json in it), or an empty folder to start a new design.",
    });
    return false;
  }

  /** Open a recent or pinned design, unless its folder is gone (then it leaves both lists). */
  async openRecent(dir: string): Promise<void> {
    if (!this.state.isRecent(dir) && !this.state.isPinned(dir)) return;
    if (!isDesign(dir)) {
      await dialog.showMessageBox({
        type: "warning",
        message: `“${designName(dir)}” isn't there anymore`,
        detail: `${dir}\n\nIt was moved or deleted, so it's been removed from your designs.`,
      });
      this.state.forget(dir);
      this.state.pin(dir, false);
      this.changed();
      return;
    }
    await this.open(dir);
  }

  // ---------- rename, duplicate, trash ----------

  private async alert(parent: BrowserWindow | null | undefined, message: string, detail?: string) {
    const options = { type: "error" as const, message, detail };
    if (parent) await dialog.showMessageBox(parent, options);
    else await dialog.showMessageBox(options);
  }

  /**
   * Rename a design, which renames its folder ("Old.forma" → "New.forma", next to it). An open design
   * moves along: its folder is let go, renamed, and opened again in the same window. False if it wasn't renamed.
   */
  async rename(dir: string, name: string, parent?: BrowserWindow | null): Promise<boolean> {
    const from = resolve(dir);
    const clean = name.trim();
    const problem = designNameProblem(clean);
    if (problem) {
      await this.alert(parent, `Couldn't rename “${designName(from)}”`, problem);
      return false;
    }
    const suffix = /\.forma$/i.test(from) ? from.slice(-".forma".length) : "";
    const to = join(dirname(from), clean + suffix);
    if (to === from) return true;
    // Only the case changes: on a Mac or Windows that's the same folder, and still a rename.
    if (existsSync(to) && !sameFolder(from, to)) {
      await this.alert(parent, `“${clean}” already exists`, `There's already a ${basename(to)} in ${dirname(to)}. Pick another name.`);
      return false;
    }
    const fromId = designId(from);
    const open = this.designs.get(fromId);
    if (open) {
      this.designs.delete(fromId);
      await this.host.closeDesign(fromId);
    }
    let moved = false;
    try {
      await renameFolder(from, to);
      moved = true;
    } catch (e) {
      await this.alert(parent, `Couldn't rename “${designName(from)}”`, (e as Error).message);
    }
    if (moved) {
      this.state.moved(from, to);
      await moveLocalChats(from, to).catch((e: Error) => console.error(`[design] couldn't move the chats of ${from}: ${e.message}`));
      app.addRecentDocument(to);
      await this.moveBrowserData(fromId, designId(to), designName(from), designName(to));
    }
    if (open) await this.reopen(open.win, moved ? to : from);
    this.changed();
    return moved;
  }

  /** The editor keeps a few things per design in the browser (which chat is open): they follow it to its new id. */
  private async moveBrowserData(fromId: string, toId: string, fromName: string, toName: string) {
    const page = this.all().find((w) => !w.isDestroyed())?.webContents;
    const args = JSON.stringify([`/d/${fromId}/`, `/d/${toId}/`, fromName, toName]);
    await page?.executeJavaScript(`window.designMoved?.(...${args})`).catch(() => {});
  }

  /** Open a design again in a window it was in (after its folder was renamed). */
  private async reopen(win: BrowserWindow, dir: string) {
    if (win.isDestroyed()) return;
    let design: OpenDesign;
    try {
      design = await this.host.openDesign(dir);
    } catch (e) {
      win.destroy();
      await this.alert(null, `Couldn't open “${designName(dir)}” again`, (e as Error).message);
      return;
    }
    this.designs.set(design.id, { win, design });
    this.rememberSession();
    win.setTitle(design.name);
    void win.loadURL(design.url);
  }

  /** Copy a design next to itself ("Name copy.forma", "Name copy 2.forma", …); it goes first in the recent list. */
  async duplicate(dir: string): Promise<void> {
    const from = resolve(dir);
    const suffix = /\.forma$/i.test(from) ? from.slice(-".forma".length) : "";
    const base = `${designName(from)} copy`;
    let to = join(dirname(from), base + suffix);
    for (let n = 2; existsSync(to); n++) to = join(dirname(from), `${base} ${n}${suffix}`);
    try {
      cpSync(from, to, { recursive: true, filter: (src) => basename(src) !== LOCK_FILE });
    } catch (e) {
      await this.alert(this.start, `Couldn't duplicate “${designName(from)}”`, (e as Error).message);
      return;
    }
    this.state.opened(to);
    this.changed();
  }

  /** Move a design's folder to the system's trash (closing it first if it's open); it leaves every list. */
  async trash(dir: string): Promise<void> {
    const path = resolve(dir);
    const id = designId(path);
    const open = this.designs.get(id);
    if (open) {
      this.designs.delete(id);
      open.win.destroy();
      await this.host.closeDesign(id);
    }
    try {
      await shell.trashItem(path);
    } catch (e) {
      await this.alert(this.start, `Couldn't move “${designName(path)}” to the trash`, (e as Error).message);
      return;
    }
    this.state.removed(path);
    this.changed();
  }

  /** Open your own copy of an example design (in Documents), leaving the app's copy as it is. */
  async openExample(key: string): Promise<void> {
    let dir: string | null;
    try {
      dir = copyExample(key, app.getPath("documents"));
    } catch (e) {
      await dialog.showMessageBox({ type: "error", message: "Couldn't copy the example", detail: (e as Error).message });
      return;
    }
    if (dir) await this.open(dir);
  }

  reveal(contents: WebContents) {
    const design = this.designOf(contents);
    if (design) shell.showItemInFolder(design.dir);
  }

  /** The app's About dialog, in the page of the window in front (the start window when there's none). */
  showAbout() {
    const focused = BrowserWindow.getFocusedWindow();
    const win = focused && this.kindOf(focused.webContents) ? focused : (this.focusedDesign() ?? this.all().at(-1));
    if (win) {
      win.focus();
      win.webContents.send("app:about");
      return;
    }
    this.showStart();
    this.start?.webContents.once("did-finish-load", () => this.start?.webContents.send("app:about"));
  }

  /** The start window: the editor's start page (recent, pinned and example designs, new, open). */
  showStart() {
    if (this.start) {
      this.start.focus();
      return;
    }
    const work = screen.getPrimaryDisplay().workArea;
    const win = new BrowserWindow({
      width: Math.min(1120, Math.round(work.width * 0.9)),
      height: Math.min(720, Math.round(work.height * 0.9)),
      minWidth: 640,
      minHeight: 420,
      fullscreenable: false,
      show: false,
      title: "Forma",
      backgroundColor: panelColor(this.dark),
      ...frame("start", this.dark, this.state.scale),
      webPreferences: { ...secure, zoomFactor: this.state.scale },
    });
    if (!mac) win.setMenuBarVisibility(false);
    win.once("ready-to-show", () => win.show());
    win.on("closed", () => {
      this.start = null;
      this.changed();
    });
    this.start = win;
    void win.loadURL(`${this.host.origin}/start`);
    this.changed();
  }

  // ---------- how windows look ----------

  /** Is the editor's theme dark (as a page last said, else the system's)? */
  private get dark(): boolean {
    return this.state.dark ?? nativeTheme.shouldUseDarkColors;
  }

  /** A page applied a theme: the windows' own buttons and colors follow. */
  setDark(dark: boolean) {
    if (this.state.dark === dark) return;
    this.state.dark = dark;
    this.restyle();
  }

  /** Zoom every window's interface (1 = 100%); the pages are told, so Settings shows it. */
  setScale(factor: number) {
    const scale = Math.min(2, Math.max(0.5, Math.round(factor * 100) / 100));
    if (scale === this.state.scale) return;
    this.state.scale = scale;
    for (const win of this.all()) {
      win.webContents.setZoomFactor(scale);
      win.webContents.send("app:scale-changed", scale);
    }
    this.restyle();
  }

  private restyle() {
    if (mac) return;
    for (const win of this.all()) {
      const kind = this.kindOf(win.webContents);
      if (kind) win.setTitleBarOverlay(overlay(kind, this.dark, this.state.scale));
    }
  }

  /** Every window this app made (for telling pages about changes). */
  all(): BrowserWindow[] {
    return [...this.designs.values()].map((d) => d.win).concat(this.start ? [this.start] : []);
  }
}

/** Do two paths name the same folder (one differing only in case, on a system that ignores case)? */
function sameFolder(a: string, b: string): boolean {
  try {
    const x = statSync(a);
    const y = statSync(b);
    return x.ino === y.ino && x.dev === y.dev;
  } catch {
    return false;
  }
}

/** Rename a folder. On Windows a file in it can stay busy a moment after it's closed (an indexer, a virus scan): try again. */
async function renameFolder(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(from, to);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      const busy = process.platform === "win32" && (code === "EPERM" || code === "EBUSY" || code === "EACCES");
      if (!busy || attempt >= 5) throw e;
      await new Promise((done) => setTimeout(done, 200 * (attempt + 1)));
    }
  }
}
