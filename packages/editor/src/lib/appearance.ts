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
import { useEffect } from "react";
import { create } from "zustand";
import { app } from "./app";
import { desktop } from "./desktop";

export type Theme = "system" | "light" | "dark";
const KEY = "forma-theme"; // public/theme.js reads the same key

/** The interface scales, in percent: the steps a browser zooms by. */
export const SCALES = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200] as const;

const systemScheme = typeof matchMedia === "undefined" ? null : matchMedia("(prefers-color-scheme: dark)");
/** The Android app says it itself: its web view can be behind. */
let appDark = app?.info.dark;
const systemDark = () => appDark ?? !!systemScheme?.matches;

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

/** Shown behind the status bar instead of the interface (a preview's own background). */
let behindBar: string | null = null;

/** A phone's status bar continues what's under it: its color, and light or dark text on it. */
function applyStatusBar() {
  const color = behindBar ?? getComputedStyle(document.documentElement).getPropertyValue("--of-bg").trim();
  if (!color) return;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color);
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16));
  app?.setTheme(r * 0.299 + g * 0.587 + b * 0.114 < 140, color);
}

/** While shown: the status bar continues this color (#rrggbb). */
export function useStatusBar(color: string) {
  useEffect(() => {
    behindBar = color;
    applyStatusBar();
    return () => {
      behindBar = null;
      applyStatusBar();
    };
  }, [color]);
}

function apply() {
  const { theme } = useAppearance.getState();
  const dark = theme === "dark" || (theme === "system" && systemDark());
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  useAppearance.setState({ dark });
  applyStatusBar();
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
  app?.pickTheme(theme);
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
  systemScheme?.addEventListener("change", apply);
  app?.on("scheme", ({ dark }) => {
    appDark = dark;
    apply();
  });
  // This server's page may have another one picked than the last server's.
  app?.pickTheme(useAppearance.getState().theme);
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
