/**
 * How the editor looks: its theme (the system's, light or dark) and, in the desktop app, its scale.
 *
 * The theme is kept in this browser (localStorage, so every design and window on this origin shares it) and
 * shown as <html data-theme="light|dark">: public/theme.js sets it before the first paint, this keeps it
 * current when you pick another, when the system's changes, or when another window picks one.
 *
 * The scale zooms the whole interface. It belongs to the desktop app, which applies it to every window and
 * remembers it; a browser has its own zoom for that.
 */
import { create } from "zustand";
import { desktop } from "./desktop";

export type Theme = "system" | "light" | "dark";
const KEY = "design-theme"; // public/theme.js reads the same key

/** The interface scales, in percent: the steps a browser zooms by. */
export const SCALES = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200] as const;

const systemDark = typeof matchMedia === "undefined" ? null : matchMedia("(prefers-color-scheme: dark)");

function stored(): Theme {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

export const useAppearance = create<{ theme: Theme; dark: boolean; scale: number | null }>(() => ({
  theme: stored(),
  dark: document.documentElement.dataset.theme === "dark",
  // Null where the editor has no scale of its own (a browser).
  scale: null,
}));

function apply() {
  const { theme } = useAppearance.getState();
  const dark = theme === "dark" || (theme === "system" && !!systemDark?.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  useAppearance.setState({ dark });
  // The window's own buttons (drawn by the app beside the title bar) follow.
  desktop?.setDark(dark);
}

export function setTheme(theme: Theme) {
  try {
    if (theme === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, theme);
  } catch {
    // storage blocked: the theme still changes for this page
  }
  useAppearance.setState({ theme });
  apply();
}

/** The interface scale in percent (desktop app only): every window of the app follows. */
export function setScale(percent: number) {
  if (!desktop) return;
  useAppearance.setState({ scale: percent });
  desktop.setScale(percent / 100);
}

/** Once, at startup. */
export function installAppearance() {
  apply();
  systemDark?.addEventListener("change", apply);
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY && e.key !== null) return;
    useAppearance.setState({ theme: stored() });
    apply();
  });
  if (desktop) {
    const set = (factor: number) => useAppearance.setState({ scale: Math.round(factor * 100) });
    void desktop.scale().then(set);
    desktop.onScaleChanged(set);
  }
}
