/**
 * Whether a phone's keyboard is up, or on its way. The page isn't told: it only gets shorter (index.html asks for
 * that, and so does the Android app). A field taking focus counts at once, so what makes way for the keyboard moves
 * along with it, but not for long if nothing comes: there are real keyboards too. Put away with Back, the keyboard
 * goes while the field keeps its focus.
 */
import { useSyncExternalStore } from "react";
import { isPhone } from "./phone";

/** No keyboard takes less than this, and a browser's own bars take less. */
const LEAST = 150;
/** How long it gets to appear: the first time can be slow. */
const PATIENCE = 1500;

export const isField = (t: EventTarget | null) =>
  t instanceof HTMLElement && t.matches("input:not([type=checkbox], [type=range], [type=radio], [type=file]), textarea");

let up = false;
/** It has come: from then on a page that's as high as before means it's gone again. */
let came = false;
/** How high the page is without it, at this width. */
let tall = 0;
let width = 0;
let patience = 0;
const listeners = new Set<() => void>();

function set(next: boolean) {
  clearTimeout(patience);
  if (!next) came = false;
  if (next === up) return;
  up = next;
  for (const fn of [...listeners]) fn();
}
const short = () => innerHeight < tall - LEAST;

if (typeof window !== "undefined") {
  tall = innerHeight;
  width = innerWidth;
  document.addEventListener("focusin", (e) => {
    if (!isPhone() || !isField(e.target) || up) return;
    set(true);
    patience = window.setTimeout(() => !short() && set(false), PATIENCE);
  });
  document.addEventListener("focusout", (e) => {
    if (isField(e.target) && !isField(e.relatedTarget)) set(false);
  });
  window.addEventListener("resize", () => {
    const writing = isField(document.activeElement);
    const turned = innerWidth !== width;
    width = innerWidth;
    // Nothing to write in, no keyboard: this is how high it is now, half a screen too. (Turned with one up: a guess.)
    tall = writing ? Math.max(turned ? screen.height : tall, innerHeight) : innerHeight;
    if (!isPhone() || !writing) return;
    if (short()) {
      came = true;
      set(true);
    } else if (came) set(false);
  });
}

export const keyboardUp = () => up;
export const onKeyboard = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
export const useKeyboard = () => useSyncExternalStore(onKeyboard, keyboardUp);
