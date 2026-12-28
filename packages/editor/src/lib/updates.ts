/** The updates of the app this runs in (the desktop one, or the Android one), as the menus, Settings › Updates and the list of designs show them. */
import { useEffect, useState } from "react";
import { app } from "./app";
import { relativeDate } from "./dates";
import { desktop, type UpdatePrefs, type UpdateStatus } from "./desktop";
import { Download, RefreshCw, type IconComponent } from "@/ui/icons";
import { BRAND } from "@/ui/brand";

type Updater = {
  updates(): Promise<UpdateStatus | null>;
  onUpdates(fn: (status: UpdateStatus) => void): () => void;
  setUpdatePrefs(prefs: Partial<UpdatePrefs>): void;
  checkForUpdates(quiet?: boolean): void;
  installUpdate(): void;
};

/** Undefined in a browser, and in an Android app that isn't updated this way (one you built yourself). */
export const updater: Updater | undefined = desktop ?? (app?.can("updates") ? app : undefined);

/** The status, kept current (null in a browser, or until the app answers). */
export function useUpdates(): UpdateStatus | null {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  useEffect(() => {
    if (!updater) return;
    let live = true;
    void updater.updates().then((s) => live && s && setStatus(s));
    const off = updater.onUpdates((s) => live && setStatus(s));
    return () => {
      live = false;
      off();
    };
  }, []);
  return status;
}

const ASKED = "forma.update";
const DAY = 24 * 60 * 60_000;
type Asked = { from: string; page: string | null; at: number };

/** Installs the newer version. On a phone that closes the app, so what was asked is kept for when it's back. */
export function installUpdate(s: UpdateStatus) {
  const asked: Asked = { from: s.current, page: s.update?.page ?? null, at: Date.now() };
  if (app && s.update) localStorage.setItem(ASKED, JSON.stringify(asked));
  updater?.installUpdate();
}

/** The app is back as the newer version you asked for: which one, and what's new in it. Says so once. */
export function useUpdated(): { version: string; page: string | null } | null {
  const [asked] = useState<Asked | null>(() => (app ? JSON.parse(localStorage.getItem(ASKED) ?? "null") : null));
  const done = !!app && !!asked && asked.from !== app.info.version;
  const old = !!asked && Date.now() - asked.at > DAY;
  useEffect(() => {
    if (done || old) localStorage.removeItem(ASKED);
  }, [done, old]);
  return done && !old ? { version: app!.info.version, page: asked.page } : null;
}

/** How an update goes, in words. */
export type UpdateView = {
  title: string;
  /** The version that's about: the newer one, once there is one. */
  version: string;
  note: string | null;
  /** Something is under way: how far, or null when nobody knows. */
  busy: boolean;
  progress: number | null;
  /** How it ended. */
  end: "ok" | "failed" | null;
  /** What the button does (null: nothing while it's busy). */
  action: "Update" | "Try again" | "Download" | "Restart to install" | "Check for updates" | null;
};

export function updateView(s: UpdateStatus): UpdateView {
  const u = s.update;
  const view: UpdateView = { title: "", version: u?.version ?? s.current, note: null, busy: true, progress: null, end: null, action: null };
  if (s.phase === "checking") return { ...view, title: "Checking for updates…" };
  if (s.phase === "installing") {
    if (s.waiting) return { ...view, title: "Waiting for the AI to finish", note: "Then it installs" };
    return {
      ...view,
      title: "Installing…",
      note: `${BRAND} ${app ? "closes" : "restarts"} when it's done`,
    };
  }
  if (s.phase === "downloading") {
    const progress = s.progress ?? 0;
    return { ...view, title: `Downloading… ${Math.round(progress * 100)}%`, progress };
  }
  const still = { ...view, busy: false };
  if (!u) {
    const action = s.error ? "Try again" : "Check for updates";
    if (s.error) return { ...still, title: "Couldn't check for updates", note: s.error, end: "failed", action };
    if (!s.checkedAt) return { ...still, title: "Not checked yet", action };
    return { ...still, title: "Up to date", note: `Checked ${relativeDate(s.checkedAt)}`, end: "ok", action };
  }
  const action = s.manual ? "Download" : s.phase === "ready" && !app ? "Restart to install" : "Update";
  if (s.error) return { ...still, title: "Couldn't update", note: s.error, end: "failed", action: s.manual ? action : "Try again" };
  const have = `You have ${s.current}`;
  if (s.phase !== "ready") return { ...still, title: "Update available", note: have, action };
  return app
    ? { ...still, title: "Update available", note: "Installs when you leave the app", action }
    : { ...still, title: "Ready to install", note: have, action };
}

/** The menu entry: check, or what's under way. */
export function updateEntry(s: UpdateStatus | null): { label: string; icon: IconComponent; run: () => void; disabled?: boolean } {
  const u = s?.update;
  if (!updater || !s || !u || s.phase === "idle" || s.phase === "checking")
    return { label: "Check for updates…", icon: RefreshCw, run: () => updater?.checkForUpdates(), disabled: s?.phase === "checking" };
  const name = `${BRAND} ${u.version}`;
  if (s.phase === "downloading")
    return { label: `Downloading ${name}… ${Math.round((s.progress ?? 0) * 100)}%`, icon: Download, run: () => {}, disabled: true };
  if (s.phase === "installing") return { label: `Installing ${name}…`, icon: Download, run: () => {}, disabled: true };
  const run = () => installUpdate(s);
  if (s.manual) return { label: `Download ${name}…`, icon: Download, run };
  return { label: s.phase === "ready" && desktop ? `Restart to install ${name}` : `Update to ${name}`, icon: Download, run };
}
