/**
 * Holding a finger on something in a list opens its menu, on a phone: what's marked `data-hold` gets the event a
 * right click sends. Web views differ in whether and when they send it themselves (a held link may start a drag
 * instead); this way there's always one, and only one. The canvas does the same for itself (canvas/touch.ts).
 */
import { isPhone } from "./phone";

const LONG_PRESS = 500;
/** How far a finger may wander and still be held. */
const SLOP = 10;

export function watchHolds(): () => void {
  let timer = 0;
  let from = { x: 0, y: 0 };
  /** Ours was sent for the finger that's down. */
  let sent = false;
  const stop = () => {
    clearTimeout(timer);
    timer = 0;
  };
  const down = (e: TouchEvent) => {
    stop();
    sent = false;
    const el = e.target as Element;
    if (!isPhone() || e.touches.length !== 1 || !el.closest?.("[data-hold]") || el.closest("[data-keep-finger]")) return;
    from = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    timer = window.setTimeout(() => {
      timer = 0;
      sent = true;
      el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: from.x, clientY: from.y }));
    }, LONG_PRESS);
  };
  const move = (e: TouchEvent) => {
    if (timer && Math.hypot(e.touches[0].clientX - from.x, e.touches[0].clientY - from.y) > SLOP) stop();
  };
  const menu = (e: MouseEvent) => {
    if (!e.isTrusted) return;
    stop();
    if (!sent) return;
    e.preventDefault();
    e.stopPropagation();
  };
  const passive = { capture: true, passive: true };
  addEventListener("touchstart", down, passive);
  addEventListener("touchmove", move, passive);
  addEventListener("touchend", stop, passive);
  addEventListener("touchcancel", stop, passive);
  addEventListener("contextmenu", menu, true);
  return () => {
    stop();
    removeEventListener("touchstart", down, passive);
    removeEventListener("touchmove", move, passive);
    removeEventListener("touchend", stop, passive);
    removeEventListener("touchcancel", stop, passive);
    removeEventListener("contextmenu", menu, true);
  };
}
