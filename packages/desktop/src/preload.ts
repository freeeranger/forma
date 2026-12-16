/**
 * What the editor and the start window may ask of the app (window.designDesktop). Pages stay sandboxed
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

contextBridge.exposeInMainWorld("designDesktop", {
  platform: process.platform,
  newDesign: () => ipcRenderer.send("design:new"),
  openDesign: () => ipcRenderer.send("design:open"),
  openRecent: (dir: string) => ipcRenderer.send("design:open-recent", String(dir)),
  forgetRecent: (dir: string) => ipcRenderer.send("design:forget-recent", String(dir)),
  recent: () => ipcRenderer.invoke("design:recent"),
  library: () => ipcRenderer.invoke("design:library"),
  pin: (dir: string, on: boolean) => ipcRenderer.send("design:pin", String(dir), on === true),
  revealDir: (dir: string) => ipcRenderer.send("design:reveal-dir", String(dir)),
  openExample: (key: string) => ipcRenderer.send("design:open-example", String(key)),
  reveal: () => ipcRenderer.send("design:reveal"),
  rename: (dir: string | null, name: string) => ipcRenderer.invoke("design:rename", dir === null ? null : String(dir), String(name)),
  duplicate: (dir: string) => ipcRenderer.send("design:duplicate", String(dir)),
  trash: (dir: string) => ipcRenderer.send("design:trash", String(dir)),
  close: () => ipcRenderer.send("design:close"),
  showStart: () => ipcRenderer.send("design:start"),
  setDark: (dark: boolean) => ipcRenderer.send("app:dark", dark === true),
  scale: () => ipcRenderer.invoke("app:scale"),
  setScale: (factor: number) => ipcRenderer.send("app:set-scale", Number(factor)),
  onScaleChanged: (fn: (factor: number) => void) => listen("app:scale-changed", fn),
  quit: () => ipcRenderer.send("app:quit"),
  about: () => ipcRenderer.send("app:about"),
  checkForUpdates: () => ipcRenderer.send("app:check-updates"),
  version: () => ipcRenderer.invoke("app:version"),
  update: () => ipcRenderer.invoke("app:update"),
  downloadUpdate: () => ipcRenderer.send("app:download-update"),
  native: (command: TextCommand) => ipcRenderer.send("edit:native", command),
  onCommand: (fn: (id: string, viaKey: boolean) => void) => listen("menu:command", fn),
  onFullScreen: (fn: (on: boolean) => void) => listen("window:fullscreen", fn),
  onRecentChanged: (fn: () => void) => listen("design:recent-changed", fn),
});
