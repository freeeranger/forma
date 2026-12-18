/** The desktop app's updates, as the menus and Settings › Updates show them. */
import { useEffect, useState } from "react";
import { desktop, type UpdateStatus } from "./desktop";
import { Download, RefreshCw, type IconComponent } from "@/ui/icons";
import { BRAND } from "@/ui/brand";

/** The status, kept current (null in a browser, or until the app answers). */
export function useUpdates(): UpdateStatus | null {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  useEffect(() => {
    if (!desktop) return;
    let live = true;
    void desktop.updates().then((s) => live && s && setStatus(s));
    const off = desktop.onUpdates((s) => live && setStatus(s));
    return () => {
      live = false;
      off();
    };
  }, []);
  return status;
}

/** The menu entry: check, or what's under way. */
export function updateEntry(s: UpdateStatus | null): { label: string; icon: IconComponent; run: () => void; disabled?: boolean } {
  const app = desktop;
  const u = s?.update;
  if (!app || !s || !u || s.phase === "idle" || s.phase === "checking")
    return { label: "Check for updates…", icon: RefreshCw, run: () => app?.checkForUpdates(), disabled: s?.phase === "checking" };
  const name = `${BRAND} ${u.version}`;
  if (s.phase === "downloading")
    return { label: `Downloading ${name}… ${Math.round((s.progress ?? 0) * 100)}%`, icon: Download, run: () => {}, disabled: true };
  if (s.phase === "installing") return { label: `Installing ${name}…`, icon: Download, run: () => {}, disabled: true };
  if (s.manual) return { label: `Download ${name}…`, icon: Download, run: () => app.installUpdate() };
  return {
    label: s.phase === "ready" ? `Restart to install ${name}` : `Update to ${name}`,
    icon: Download,
    run: () => app.installUpdate(),
  };
}
