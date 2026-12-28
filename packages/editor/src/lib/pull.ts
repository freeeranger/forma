/**
 * What stands at the bottom edge of a phone goes away when it's pulled down: by its top, or by anything in it once
 * what scrolls there is at its start. It follows the finger; let go far enough down, or with a flick, it closes, and
 * else it goes back up. (The editor's own sheet, which rests at several heights, has its own: ui/Sheet.tsx.)
 */

/** Fields and sliders move themselves, not what they're in. */
export const KEEPS_FINGER =
  "input, textarea, select, [contenteditable], [role=slider], [data-slot=slider], .react-colorful, [data-keep-finger]";

/** The scrolling element a touch is in, inside `within`; null if there's nothing to scroll there. */
export function scrollerOf(from: Element, within: Element): Element | null {
  for (let el: Element | null = from; el && el !== within; el = el.parentElement)
    if (el.scrollHeight > el.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) return el;
  return null;
}

/** Faster than this (px/s), letting go closes it however far it is. */
const FLICK = 450;
const OUT = "cubic-bezier(0.22, 1, 0.36, 1)";

/** `dim`: what darkens the page behind it, which clears with it. */
export function pullDown(el: HTMLElement, close: () => void, dim: () => HTMLElement | null = () => null): () => void {
  let start: { x: number; y: number; list: Element | null; grip: boolean } | null = null;
  let pulling = false;
  let trail: { y: number; t: number }[] = [];

  const draw = (by: number) => {
    el.style.transform = by ? `translateY(${by}px)` : "";
    const back = dim();
    if (back) back.style.opacity = by ? String(1 - (by / el.offsetHeight) * 0.8) : "";
  };
  /** The styles' own transitions again, or ones back up. */
  const move = (transition: string) => {
    el.style.transition = transition && `transform ${transition}`;
    const back = dim();
    if (back) back.style.transition = transition && `opacity ${transition}`;
  };

  const down = (e: TouchEvent) => {
    start = null;
    if (e.touches.length !== 1) return;
    const t = e.target as Element;
    const grip = !!t.closest("[data-grip]");
    if (!grip && t.closest(KEEPS_FINGER)) return;
    start = { x: e.touches[0].clientX, y: e.touches[0].clientY, list: scrollerOf(t, el), grip };
    trail = [];
  };
  const drag = (e: TouchEvent) => {
    if (!start) return;
    const { clientX: x, clientY: y } = e.touches[0];
    if (!pulling) {
      const dy = y - start.y;
      if (Math.abs(dy) < 3 && Math.abs(x - start.x) < 3) return;
      if (Math.abs(x - start.x) > Math.abs(dy) || dy < 0 || (!start.grip && (start.list?.scrollTop ?? 0) > 0) || !e.cancelable) {
        start = null;
        return;
      }
      pulling = true;
      start.y = y;
      // Still coming up: it's there now.
      for (const a of el.getAnimations()) a.finish();
      move("none");
    }
    e.preventDefault();
    draw(Math.max(0, y - start.y));
    trail = [...trail.filter((p) => e.timeStamp - p.t < 100), { y, t: e.timeStamp }];
  };
  const up = (e: TouchEvent) => {
    if (!pulling) return;
    pulling = false;
    const first = trail[0];
    const last = trail[trail.length - 1];
    const by = last ? Math.max(0, last.y - start!.y) : 0;
    start = null;
    const rested = !last || e.timeStamp - last.t > 80 || last.t === first.t;
    const speed = rested ? 0 : ((last.y - first.y) / (last.t - first.t)) * 1000;
    if (e.type === "touchend" && speed > -FLICK && (speed > FLICK || by > el.offsetHeight * 0.35)) {
      move("");
      return close();
    }
    move(`180ms ${OUT}`);
    draw(0);
    setTimeout(() => !pulling && move(""), 200);
  };
  el.addEventListener("touchstart", down, { passive: true });
  el.addEventListener("touchmove", drag, { passive: false });
  el.addEventListener("touchend", up);
  el.addEventListener("touchcancel", up);
  return () => {
    el.removeEventListener("touchstart", down);
    el.removeEventListener("touchmove", drag);
    el.removeEventListener("touchend", up);
    el.removeEventListener("touchcancel", up);
  };
}
