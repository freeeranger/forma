/** The updates of the app this runs in (the desktop one, or the Android one), as the menus and Settings › Updates show them. */
import { useEffect, useState } from "react";
import { app } from "./app";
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

/** The menu entry: check, or what's under way. */
export function updateEntry(s: UpdateStatus | null): { label: string; icon: IconComponent; run: () => void; disabled?: boolean } {
  const app = updater;
  const u = s?.update;
  if (!app || !s || !u || s.phase === "idle" || s.phase === "checking")
    return { label: "Check for updates…", icon: RefreshCw, run: () => app?.checkForUpdates(), disabled: s?.phase === "checking" };
  const name = `${BRAND} ${u.version}`;
  if (s.phase === "downloading")
    return { label: `Downloading ${name}… ${Math.round((s.progress ?? 0) * 100)}%`, icon: Download, run: () => {}, disabled: true };
  if (s.phase === "installing") return { label: `Installing ${name}…`, icon: Download, run: () => {}, disabled: true };
  if (s.manual) return { label: `Download ${name}…`, icon: Download, run: () => app.installUpdate() };
  return {
    label: s.phase === "ready" && desktop ? `Restart to install ${name}` : `Update to ${name}`,
    icon: Download,
    run: () => app.installUpdate(),
  };
}
