/**
 * Windows: one per open design (the editor, from the app's design server), and the start window
 * (recent designs, new, open) when no design is open. Also the New and Open dialogs.
 */
import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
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
import { designId, type DesignHost, type OpenDesign } from "designhtml/src/host";
import { LockedError } from "designhtml/src/lock";
import { copyExample } from "./library";
import { type Bounds, designName, isDesign, type State } from "./state";

const mac = process.platform === "darwin";
const here = dirname(fileURLToPath(import.meta.url));
const PRELOAD = join(here, "preload.cjs");
export const ICON = join(here, "icon.png");
/** Where macOS draws the window's buttons. The editor's top row makes room there (editor styles/index.css). */
const TRAFFIC_LIGHTS = { x: 16, y: 15 };

const secure = { preload: PRELOAD, sandbox: true, contextIsolation: true, nodeIntegration: false } as const;

/** No title bar on a Mac (the buttons sit in the page's top row); the system's frame elsewhere, without its menu bar. */
function frame(): BrowserWindowConstructorOptions {
  return mac ? { titleBarStyle: "hidden", trafficLightPosition: TRAFFIC_LIGHTS } : { icon: ICON };
}

/** The canvas color while the page loads (editor styles: --of-canvas), so a window doesn't flash white. */
const canvasColor = () => (nativeTheme.shouldUseDarkColors ? "#141416" : "#ececec");
const panelColor = () => (nativeTheme.shouldUseDarkColors ? "#1f1f22" : "#ffffff");

type Kind = "design" | "start";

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
      backgroundColor: canvasColor(),
      ...frame(),
      webPreferences: secure,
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
      this.designs.delete(design.id);
      void this.host.closeDesign(design.id);
      if (!this.quitting) this.rememberSession();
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
      defaultPath: join(app.getPath("documents"), "Untitled.design"),
      buttonLabel: "Create",
      nameFieldLabel: "Name:",
      properties: ["createDirectory" as const, "showOverwriteConfirmation" as const],
    };
    const { canceled, filePath } = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
    if (canceled || !filePath) return;
    const dir = /\.design$/i.test(filePath) ? filePath : `${filePath}.design`;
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
      // A Mac shows .design folders as documents (the app registers them); elsewhere they're folders.
      properties: mac ? ["openFile", "openDirectory", "createDirectory"] : ["openDirectory"],
      ...(mac ? { filters: [{ name: "Designs", extensions: ["design"] }] } : {}),
    };
    const { canceled, filePaths } = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
    if (canceled || !filePaths[0]) return;
    await this.openChecked(filePaths[0]);
  }

  /** Open a folder someone picked or passed in: a design, an empty folder (a new design), or a new name ending in .design. */
  async openChecked(dir: string): Promise<boolean> {
    const path = resolve(dir);
    const fresh = !existsSync(path) ? /\.design$/i.test(path) : statSync(path).isDirectory() && readdirSync(path).length === 0;
    if (isDesign(path) || fresh) return this.open(path);
    await dialog.showMessageBox({
      type: "error",
      message: `“${basename(path)}” isn't a design`,
      detail: "Open a design folder (it has a design.json in it), or an empty folder to start a new design.",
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
      title: "Design",
      backgroundColor: panelColor(),
      ...frame(),
      webPreferences: secure,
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

  /** Every window this app made (for telling pages about changes). */
  all(): BrowserWindow[] {
    return [...this.designs.values()].map((d) => d.win).concat(this.start ? [this.start] : []);
  }
}
