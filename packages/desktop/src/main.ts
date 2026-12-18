/**
 * The desktop app's main process. One Forma server (@freeeranger/forma's DesignHost) serves every open
 * design to its window, on 127.0.0.1 only, exactly as `forma <folder>` would (same editor, same MCP
 * endpoint for your own agents, same built-in chat, same settings). Designs are plain folders on disk.
 *
 * Opening: folders passed on the command line or from Finder / Explorer, else the designs that were
 * open at the last quit, else the start window.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { app, BrowserWindow, dialog, ipcMain, Menu, session, shell, type WebContents } from "electron";
import { DesignHost } from "@freeeranger/forma/src/host";
import { library, listedDir } from "./library";
import { buildMenu } from "./menu";
import { fixPath } from "./shellPath";
import { isDesign, State } from "./state";
import { type Prefs, Updates } from "./updates";
import { Desk } from "./windows";

// Tests run the app with their own data folder (and so their own single-instance lock).
if (process.env.FORMA_DESKTOP_DATA) app.setPath("userData", resolve(process.env.FORMA_DESKTOP_DATA));
// The headless Chromium for renders ships inside the app (scripts/browsers.ts).
if (app.isPackaged) process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(process.resourcesPath, "ms-playwright");

/** Design folders in a command line: not flags, the program, or the app's own folder (`electron <app> <design>`). */
function foldersIn(argv: string[], cwd: string): string[] {
  const own = new Set([resolve(app.getAppPath()), resolve(process.execPath)]);
  return argv
    .slice(1)
    .filter((a) => a && !a.startsWith("-"))
    .map((a) => resolve(cwd, a))
    .filter((p) => !own.has(p));
}

// macOS hands over documents (a .forma double-clicked in Finder) with open-file, maybe before ready.
const queued: string[] = [];
let desk: Desk | null = null;
app.on("open-file", (event, path) => {
  event.preventDefault();
  if (desk) void desk.openChecked(path);
  else queued.push(path);
});

if (!app.requestSingleInstanceLock()) {
  // Already running: that instance opens what we were given (second-instance below).
  app.quit();
} else {
  start().catch(async (e: Error) => {
    await app.whenReady();
    dialog.showErrorBox("Forma couldn't start", e.stack ?? e.message);
    app.exit(1);
  });
}

async function start() {
  const [host] = await Promise.all([
    DesignHost.start({ ports: Array.from({ length: 10 }, (_, i) => 7777 + i) }),
    app.whenReady(),
    fixPath(),
  ]);
  const state = new State(join(app.getPath("userData"), "state.json"));
  host.thumbnailDir = (key) => listedDir(state, key);

  const refreshMenu = () => Menu.setApplicationMenu(menu());
  const recentChanged = () => {
    refreshMenu();
    for (const win of d.all()) win.webContents.send("forma:recent-changed");
  };
  const d = new Desk(host, state, recentChanged);
  desk = d;
  const updates = new Updates({
    prefs: () => state.updates,
    setPrefs: (p) => (state.updates = p),
    notified: () => state.notifiedVersion,
    setNotified: (v) => (state.notifiedVersion = v),
    changed: (status) => {
      refreshMenu();
      for (const win of d.all()) win.webContents.send("app:updates", status);
    },
    quit: () => app.quit(),
  });
  const menu = () =>
    buildMenu({
      recent: state.recent,
      update: updates.state,
      installUpdate: () => void updates.installNow(),
      design: () => d.focusedDesign(),
      newDesign: () => void d.newDesign(BrowserWindow.getFocusedWindow()),
      openDesign: () => void d.openDialog(BrowserWindow.getFocusedWindow()),
      openRecent: (dir) => void d.openRecent(dir),
      clearRecent: () => {
        state.clearRecent();
        app.clearRecentDocuments();
        recentChanged();
      },
      reveal: () => {
        const win = d.focusedDesign();
        if (win) d.reveal(win.webContents);
      },
      checkForUpdates: () => void updates.check("menu"),
      about: () => d.showAbout(),
    });
  refreshMenu();
  app.on("browser-window-focus", refreshMenu);
  app.on("browser-window-blur", refreshMenu);

  secureContents(host.origin);
  ipc(d, state, updates);

  app.on("second-instance", (_e, argv, cwd) => {
    const dirs = foldersIn(argv, cwd);
    if (dirs.length) for (const dir of dirs) void d.openChecked(dir);
    else if (!d.hasWindows) d.showStart();
    else BrowserWindow.getAllWindows()[0]?.focus();
  });
  // A Mac app stays running with no windows; clicking it in the Dock brings the start window.
  app.on("activate", () => {
    if (!d.hasWindows) d.showStart();
  });
  // Closing the last design shows the start window; closing that one quits (except on a Mac).
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin" && !d.hasWindows) app.quit();
  });

  let stopped = false;
  app.on("before-quit", (event) => {
    if (stopped) return;
    event.preventDefault();
    // Quitting again while designs close (a second Cmd+Q) waits for the first.
    if (d.quitting) return;
    // Remember what's open (opened again next time), then close each design cleanly: its last
    // changes are written and its folder unlocked.
    d.quitting = true;
    state.session = d.openDirs();
    state.flush();
    updates.stop();
    for (const win of BrowserWindow.getAllWindows()) win.destroy();
    void host.stop().finally(() => {
      stopped = true;
      updates.applyOnQuit();
      app.quit();
    });
  });

  // What to open first.
  const asked = [...foldersIn(process.argv, process.cwd()), ...queued];
  let opened = 0;
  for (const dir of asked) if (await d.openChecked(dir)) opened++;
  if (!asked.length) for (const dir of state.session) if (isDesign(dir) && (await d.open(dir))) opened++;
  if (!opened) d.showStart();

  updates.start();
}

/** Calls from pages (preload.ts), each checked against who's asking. */
function ipc(d: Desk, state: State, updates: Updates) {
  const from = (contents: WebContents) => d.kindOf(contents);
  const window = (contents: WebContents) => BrowserWindow.fromWebContents(contents);

  ipcMain.on("forma:new", (e) => {
    if (from(e.sender)) void d.newDesign(window(e.sender));
  });
  ipcMain.on("forma:open", (e) => {
    if (from(e.sender)) void d.openDialog(window(e.sender));
  });
  // Only folders already in the recent list: a page can't make the app open arbitrary paths.
  ipcMain.on("forma:open-recent", (e, dir: unknown) => {
    if (from(e.sender) && typeof dir === "string") void d.openRecent(dir);
  });
  const listChanged = () => {
    for (const win of d.all()) win.webContents.send("forma:recent-changed");
  };
  ipcMain.on("forma:forget-recent", (e, dir: unknown) => {
    if (from(e.sender) !== "start" || typeof dir !== "string") return;
    state.forget(dir);
    listChanged();
  });
  // The start window's lists, and what it can do with them.
  ipcMain.handle("forma:library", (e) => (from(e.sender) === "start" ? library(state) : null));
  ipcMain.on("forma:pin", (e, dir: unknown, on: unknown) => {
    if (from(e.sender) !== "start" || typeof dir !== "string" || !(state.isRecent(dir) || state.isPinned(dir))) return;
    state.pin(dir, on === true);
    listChanged();
  });
  ipcMain.on("forma:reveal-dir", (e, dir: unknown) => {
    if (from(e.sender) === "start" && typeof dir === "string" && (state.isRecent(dir) || state.isPinned(dir))) shell.showItemInFolder(dir);
  });
  ipcMain.on("forma:open-example", (e, key: unknown) => {
    if (from(e.sender) === "start" && typeof key === "string") void d.openExample(key);
  });
  ipcMain.handle("forma:recent", (e) => {
    if (!from(e.sender)) return [];
    const own = d.designOf(e.sender)?.dir;
    const home = homedir();
    return state.recent
      .filter((r) => r.dir !== own)
      .map((r) => ({
        dir: r.dir,
        name: r.name,
        openedAt: r.openedAt,
        path: r.dir.startsWith(home) ? `~${r.dir.slice(home.length)}` : r.dir,
        exists: existsSync(r.dir),
      }));
  });
  // The start window lists designs; it acts only on those. A design window acts only on its own design.
  const listed = (dir: unknown): dir is string => typeof dir === "string" && (state.isRecent(dir) || state.isPinned(dir));
  ipcMain.handle("forma:rename", async (e, dir: unknown, name: unknown) => {
    if (typeof name !== "string") return false;
    const kind = from(e.sender);
    const target = kind === "design" ? d.designOf(e.sender)?.dir : kind === "start" && listed(dir) ? dir : undefined;
    return target ? d.rename(target, name, window(e.sender)) : false;
  });
  ipcMain.on("forma:duplicate", (e, dir: unknown) => {
    if (from(e.sender) === "start" && listed(dir)) void d.duplicate(dir);
  });
  ipcMain.on("forma:trash", (e, dir: unknown) => {
    if (from(e.sender) === "start" && listed(dir)) void d.trash(dir);
  });
  ipcMain.on("forma:close", (e) => {
    if (from(e.sender) === "design") window(e.sender)?.close();
  });
  ipcMain.on("forma:start", (e) => {
    if (from(e.sender)) d.showStart();
  });
  ipcMain.on("forma:reveal", (e) => {
    if (from(e.sender) === "design") d.reveal(e.sender);
  });
  ipcMain.handle("app:version", () => app.getVersion());
  ipcMain.handle("app:updates", (e) => (from(e.sender) ? updates.state : null));
  ipcMain.on("app:set-update-prefs", (e, prefs: unknown) => {
    if (from(e.sender) && prefs && typeof prefs === "object") updates.setPrefs(prefs as Partial<Prefs>);
  });
  ipcMain.on("app:install-update", (e) => {
    if (from(e.sender)) void updates.installNow();
  });
  // How the windows look, and the app menu's own commands (the editor draws the menus on Windows and Linux).
  ipcMain.on("app:dark", (e, dark: unknown) => {
    if (from(e.sender) && typeof dark === "boolean") d.setDark(dark);
  });
  ipcMain.handle("app:scale", (e) => (from(e.sender) ? state.scale : 1));
  ipcMain.on("app:set-scale", (e, factor: unknown) => {
    if (from(e.sender) && typeof factor === "number" && Number.isFinite(factor)) d.setScale(factor);
  });
  ipcMain.on("app:quit", (e) => {
    if (from(e.sender)) app.quit();
  });
  // From a menu (answers in a dialog), or quietly from Settings (which shows the status itself).
  ipcMain.on("app:check-updates", (e, quiet: unknown) => {
    if (from(e.sender)) void updates.check(quiet === true ? "quiet" : "menu");
  });
  ipcMain.on("edit:native", (e, command: unknown) => {
    if (from(e.sender) !== "design") return;
    if (command === "undo") e.sender.undo();
    else if (command === "redo") e.sender.redo();
    else if (command === "selectAll") e.sender.selectAll();
  });
}

/**
 * Pages stay where they belong: design windows on the app's server, the start window on its file.
 * Links to the web open in the browser. The editor may open its own pages in a new window (preview).
 * Pages get the permissions the editor uses (the clipboard, full screen, the list of installed fonts) and nothing else.
 */
function secureContents(origin: string) {
  const ours = (url: string) => {
    try {
      const u = new URL(url);
      return u.origin === origin || (u.protocol === "blob:" && new URL(u.pathname).origin === origin);
    } catch {
      return false;
    }
  };
  const web = (url: string) => /^https?:\/\//i.test(url) && !ours(url);
  // Settings › Agents adds Forma to these through their own links (the app asks before it adds anything).
  const agentApp = (url: string) => /^(cursor:\/\/anysphere\.cursor-deeplink\/mcp\/install\?|vscode:mcp\/install\?)/.test(url);
  const outside = (url: string) => web(url) || agentApp(url);
  const ALLOWED = new Set(["clipboard-read", "clipboard-sanitized-write", "fullscreen", "local-fonts"]);

  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback, details) =>
    callback(ALLOWED.has(permission) && ours(details.requestingUrl)),
  );
  session.defaultSession.setPermissionCheckHandler(
    (_wc, permission, requestingOrigin) => ALLOWED.has(permission) && ours(requestingOrigin),
  );

  app.on("web-contents-created", (_e, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (ours(url)) return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: { sandbox: true } } };
      if (outside(url)) void shell.openExternal(url);
      return { action: "deny" };
    });
    contents.on("will-navigate", (event, url) => {
      if (ours(url) && contents.getURL().startsWith(origin)) return;
      event.preventDefault();
      if (outside(url)) void shell.openExternal(url);
    });
    contents.on("will-attach-webview", (event) => event.preventDefault());
  });
}
