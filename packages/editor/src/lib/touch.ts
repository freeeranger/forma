/**
 * Whether a finger does this, not a keyboard: `<html data-touch>` then turns off what shows where the keyboard is, the
 * ring around a control (`focus-visible:` in styles/index.css) and its tooltip (ui/Tooltip.tsx). The browser's own
 * guess isn't enough: a menu that hands the focus back on Back, which closes it with Escape, looks like a keyboard to it.
 */
import { isField } from "./keyboard";

/** What a real keyboard gets around with. A phone sends others too: its volume buttons, and what's typed on the screen. */
const MOVES = /^(Tab|Arrow\w+|Home|End|Page\w+|Enter|Escape| )$/;

const root = document.documentElement;
export const byTouch = () => "touch" in root.dataset;
const set = (on: boolean) => on !== byTouch() && root.toggleAttribute("data-touch", on);

/** In a field, or a text on the canvas (in its frame's shadow root). */
const typing = (e: KeyboardEvent) => {
  const at = e.composedPath()[0];
  return isField(at) || (at instanceof HTMLElement && at.isContentEditable);
};

export function installTouch() {
  set(matchMedia("(pointer: coarse)").matches);
  addEventListener("pointerdown", (e) => set(e.pointerType !== "mouse"), true);
  addEventListener(
    "keydown",
    (e) => {
      // Our own Escapes aren't trusted. Where you type, any key but Tab may come from the keyboard on the screen.
      if (e.isTrusted && MOVES.test(e.key) && (e.key === "Tab" || !typing(e))) set(false);
    },
    true,
  );
}
