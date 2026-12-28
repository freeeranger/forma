/**
 * The Android app (packages/android): the editor in its web view, with a bridge to what a page can't do on a phone.
 * The app gives it only to pages of the server you connected it to. In a browser there's no bridge (`app` is null).
 *
 * Before the page's scripts run the app sets `window.formaAppInfo`; messages go through `window.formaApp`, as JSON:
 * requests `{id, type, …}` answered by `{id, value}` or `{id, error}`, and events from the app `{event, …}`.
 */
import type { UpdatePrefs, UpdateStatus } from "./desktop";

type Port = { postMessage(message: string): void; onmessage: ((e: { data: string }) => void) | null };
type Info = {
  version: string;
  /** The phone's name, as in Settings › Devices. */
  device: string;
  /** Whether the app is dark, which is what "system" is here. */
  dark: boolean;
  can: string[];
};
type AppWindow = { formaApp?: Port; formaAppInfo?: Info };

/** A file on its way between the page and the app. */
export type AppFile = { name: string; type: string /** Base64. */; data: string };
type Events = {
  updates: { status: UpdateStatus };
  /** Pictures shared to the app from another one, for the next message to the AI. */
  attach: { files: AppFile[] };
  /** A text shared to the app from another one: a link to a page, mostly. */
  text: { text: string };
  /** A notification about a chat was tapped. */
  chat: { id: string };
  /** The app became dark or light. */
  scheme: { dark: boolean };
  /** The Back gesture, while the finger is down (lib/back.ts). How it ends otherwise is `formaBack()`. */
  back: { phase: "start" | "move" | "cancel"; progress?: number; edge?: string };
};

const w = window as unknown as AppWindow;

function bridge(port: Port, info: Info) {
  let last = 0;
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  const listeners = new Map<string, Set<(e: never) => void>>();
  port.onmessage = (e) => {
    const m = JSON.parse(e.data) as { id?: number; value?: unknown; error?: string; event?: string };
    if (m.event) {
      for (const fn of listeners.get(m.event) ?? []) fn(m as never);
      return;
    }
    const w = waiting.get(m.id ?? -1);
    if (!w) return;
    waiting.delete(m.id!);
    if (m.error) w.reject(new Error(m.error));
    else w.resolve(m.value);
  };
  const ask = <T>(type: string, body: Record<string, unknown> = {}) =>
    new Promise<T>((resolve, reject) => {
      const id = ++last;
      waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
      port.postMessage(JSON.stringify({ id, type, ...body }));
    });
  /** Nobody waits for the answer. */
  const tell = (type: string, body?: Record<string, unknown>) => void ask(type, body).catch(() => {});

  const on = <K extends keyof Events>(event: K, fn: (e: Events[K]) => void) => {
    const set = listeners.get(event) ?? new Set();
    listeners.set(event, set.add(fn as (e: never) => void));
    return () => {
      set.delete(fn as (e: never) => void);
    };
  };

  return {
    info,
    can: (what: string) => info.can.includes(what),
    on,
    /**
     * The page is ready for events: the app sends what it kept for a page like this (a tapped notification, a
     * shared picture).
     */
    ready: (page: "design" | "start") => tell("ready", { page }),
    /** The bars at the top and bottom of the screen follow the theme. */
    setTheme: (dark: boolean, background: string) => tell("theme", { dark, background }),
    /** The one picked in Settings: the app's own screens have it too. */
    pickTheme: (theme: "system" | "light" | "dark") => tell("pickTheme", { theme }),
    /** Speak: what was heard, or "" when nothing was. */
    dictate: () => ask<string>("dictate"),
    /** The system's share sheet. */
    share: (what: { title?: string; text?: string; file?: AppFile }) => ask<void>("share", what),
    /** Into the phone's Downloads. */
    save: (file: AppFile) => ask<void>("save", { file }),
    /** What's on the phone's clipboard. */
    paste: () => ask<{ html: string; text: string }>("paste"),
    /** The list of servers this app knows (and connecting to another). */
    servers: () => tell("servers"),
    /** This device was disconnected from the server: the app forgets it too. */
    signedOut: () => tell("signedOut"),
    /** A reply is under way: tell me when it's done or asks something, if I leave the app meanwhile. */
    watchChat: (id: string, name: string) => tell("watchChat", { chat: id, path: location.pathname, name }),
    /** Whether Back does something in the page. */
    back: (inside: boolean) => info.can.includes("back") && tell("back", { inside }),
    /** A short buzz. */
    tick: () => tell("tick"),
    // Its own updates (lib/updates.ts).
    updates: () => ask<UpdateStatus>("updates"),
    onUpdates: (fn: (status: UpdateStatus) => void) => on("updates", (e) => fn(e.status)),
    setUpdatePrefs: (prefs: Partial<UpdatePrefs>) => tell("updatePrefs", prefs),
    checkForUpdates: () => tell("checkForUpdates"),
    installUpdate: () => tell("installUpdate"),
  };
}

export const app = w.formaApp && w.formaAppInfo ? bridge(w.formaApp, w.formaAppInfo) : null;

/** Is there a system share sheet for a link? */
export const canShare = () => !!app?.can("share") || typeof navigator.share === "function";
/** Send a link with it. Closing it without choosing isn't an error. */
export const shareLink = (url: string, title: string) =>
  (app?.can("share") ? app.share({ title, text: url }) : navigator.share({ title, url })).catch(() => {});

/** Bytes for the bridge, which carries text. */
export async function toAppFile(blob: Blob, name: string): Promise<AppFile> {
  const url = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error ?? new Error("Couldn't read the file."));
    r.readAsDataURL(blob);
  });
  return { name, type: blob.type || "application/octet-stream", data: url.slice(url.indexOf(",") + 1) };
}
export function fromAppFile(f: AppFile): File {
  return new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.name, { type: f.type });
}
