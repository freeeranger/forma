/**
 * What the editor and the start window may ask of the app (window.formaDesktop). Pages stay sandboxed
 * with no Node: they get these calls only, and the main process checks who's asking (ipc.ts).
 * The editor's side is packages/editor/src/lib/desktop.ts.
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

type TextCommand = "undo" | "redo" | "selectAll";

function listen<A extends unknown[]>(channel: string, fn: (...args: A) => void): () => void {
  const handler = (_e: IpcRendererEvent, ...args: unknown[]) => fn(...(args as A));
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.off(channel, handler);
  };
}

// Linux pastes the primary selection (the last text selected anywhere) on a middle click, which here
// is the button that pans the canvas. Chromium skips that paste when the mouseup is cancelled; pointer
// events still arrive, so panning works.
if (process.platform === "linux") {
  window.addEventListener(
    "mouseup",
    (e) => {
      if (e.button === 1) e.preventDefault();
    },
    true,
  );
}

contextBridge.exposeInMainWorld("formaDesktop", {
  platform: process.platform,
  newDesign: () => ipcRenderer.send("forma:new"),
  openDesign: () => ipcRenderer.send("forma:open"),
  openRecent: (dir: string) => ipcRenderer.send("forma:open-recent", String(dir)),
  forgetRecent: (dir: string) => ipcRenderer.send("forma:forget-recent", String(dir)),
  recent: () => ipcRenderer.invoke("forma:recent"),
  library: () => ipcRenderer.invoke("forma:library"),
  pin: (dir: string, on: boolean) => ipcRenderer.send("forma:pin", String(dir), on === true),
  revealDir: (dir: string) => ipcRenderer.send("forma:reveal-dir", String(dir)),
  openExample: (key: string) => ipcRenderer.send("forma:open-example", String(key)),
  reveal: () => ipcRenderer.send("forma:reveal"),
  rename: (dir: string | null, name: string) => ipcRenderer.invoke("forma:rename", dir === null ? null : String(dir), String(name)),
  duplicate: (dir: string) => ipcRenderer.send("forma:duplicate", String(dir)),
  trash: (dir: string) => ipcRenderer.send("forma:trash", String(dir)),
  close: () => ipcRenderer.send("forma:close"),
  showStart: () => ipcRenderer.send("forma:start"),
  setDark: (dark: boolean) => ipcRenderer.send("app:dark", dark === true),
  scale: () => ipcRenderer.invoke("app:scale"),
  setScale: (factor: number) => ipcRenderer.send("app:set-scale", Number(factor)),
  onScaleChanged: (fn: (factor: number) => void) => listen("app:scale-changed", fn),
  quit: () => ipcRenderer.send("app:quit"),
  onAbout: (fn: () => void) => listen("app:about", fn),
  checkForUpdates: (quiet?: boolean) => ipcRenderer.send("app:check-updates", quiet === true),
  version: () => ipcRenderer.invoke("app:version"),
  updates: () => ipcRenderer.invoke("app:updates"),
  onUpdates: (fn: (status: unknown) => void) => listen("app:updates", fn),
  setUpdatePrefs: (prefs: { channel?: string; mode?: string }) =>
    ipcRenderer.send("app:set-update-prefs", { channel: String(prefs.channel ?? ""), mode: String(prefs.mode ?? "") }),
  installUpdate: () => ipcRenderer.send("app:install-update"),
  native: (command: TextCommand) => ipcRenderer.send("edit:native", command),
  onCommand: (fn: (id: string, viaKey: boolean) => void) => listen("menu:command", fn),
  onFullScreen: (fn: (on: boolean) => void) => listen("window:fullscreen", fn),
  onRecentChanged: (fn: () => void) => listen("forma:recent-changed", fn),
});
