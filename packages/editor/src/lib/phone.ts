/**
 * Is this a phone? The editor then has its own layout (app/phone/): one bar at the top, one at the bottom, and
 * sheets that slide up instead of side panels. Everything else is shared.
 *
 * A phone is a touch screen that's narrow one way: a tablet, an unfolded foldable and a small window on a
 * computer keep the usual layout. The narrow side is the screen's, not the window's, as an open keyboard makes
 * the window short. `<html data-phone="portrait|landscape">` says so to the styles (public/theme.js sets it
 * before the first paint, by the same rule).
 */
import { useSyncExternalStore } from "react";

export type PhoneLayout = "portrait" | "landscape" | null;

const NARROW = 600;
const coarse = typeof matchMedia === "undefined" ? null : matchMedia("(pointer: coarse)");

function measure(): PhoneLayout {
  if (!coarse?.matches) return null;
  if (innerWidth < NARROW) return "portrait";
  return Math.min(screen.width, screen.height) < NARROW ? "landscape" : null;
}

let current = measure();
const listeners = new Set<() => void>();

function tell() {
  if (current) document.documentElement.dataset.phone = current;
  else delete document.documentElement.dataset.phone;
}

function update() {
  const next = measure();
  if (next === current) return;
  current = next;
  tell();
  for (const fn of listeners) fn();
}
if (typeof window !== "undefined") {
  // The window can have changed size since theme.js looked: an app that's still starting, a phone being unfolded.
  tell();
  window.addEventListener("resize", update);
  coarse?.addEventListener("change", update);
}

export const phoneLayout = () => current;
export const isPhone = () => current !== null;

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
export const usePhoneLayout = (): PhoneLayout => useSyncExternalStore(subscribe, phoneLayout);
export const usePhone = (): boolean => usePhoneLayout() !== null;
