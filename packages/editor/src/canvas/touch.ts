/**
 * Fingers on the canvas. One finger works like a mouse (Canvas.tsx: tap to select, drag a layer
 * to move it, drag a handle to resize), except that dragging on empty canvas pans. On top of that:
 *  - two fingers pinch to zoom and drag to pan; the second finger cancels what the first one
 *    started, so a pinch never moves a layer;
 *  - a long press opens the context menu (browsers that send their own contextmenu for it are
 *    left to it);
 *  - a double tap is a double-click (edit text, go inside a group).
 * A pen needs nothing here: it's a mouse with hover, and its barrel button is a right-click.
 */
import { useEditor } from "../state/store";
import { cancelDrag } from "./gestures";
import { clientToViewport } from "./geometry";
import { setGesture } from "./shield";
import { MAX_ZOOM, MIN_ZOOM } from "./wheel";

const LONG_PRESS = 500;
const DOUBLE_TAP = 350;
/** How far a finger may wander and still be a tap or a long press. */
const SLOP = 8;

export type TouchActions = {
  /** Open the context menu at a point. */
  menu: (x: number, y: number) => void;
  /** A double tap, as a double-click (the event is the second tap's pointerup). */
  doubleTap: (e: PointerEvent) => void;
};

/** Call `fn` if this press turns out to be a tap: let go soon, without moving. */
export function onTap(e: { pointerId: number; clientX: number; clientY: number; timeStamp: number }, fn: () => void) {
  const { pointerId, clientX: x, clientY: y, timeStamp: t } = e;
  const up = (e: PointerEvent) => {
    if (e.pointerId !== pointerId && e.type !== "pointerdown") return;
    removeEventListener("pointerup", up, true);
    removeEventListener("pointercancel", up, true);
    removeEventListener("pointerdown", up, true);
    if (e.type === "pointerup" && Math.hypot(e.clientX - x, e.clientY - y) <= SLOP && e.timeStamp - t < LONG_PRESS) fn();
  };
  addEventListener("pointerup", up, true);
  addEventListener("pointercancel", up, true);
  // A second finger: a pinch.
  setTimeout(() => addEventListener("pointerdown", up, true));
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function attachTouch(el: HTMLElement, actions: () => TouchActions): () => void {
  const fingers = new Map<number, { x: number; y: number }>();
  let pinch: { d0: number; world: { x: number; y: number }; zoom0: number } | null = null;
  /** The first finger: where and when it went down, and whether it's still a tap. */
  let press: { id: number; x: number; y: number; t: number; tap: boolean; timer: number } | null = null;
  let lastTap: { t: number; x: number; y: number } | null = null;
  /** The browser's own contextmenu or dblclick right after ours is dropped. */
  let ownMenuAt = Number.NEGATIVE_INFINITY;
  let ownDoubleAt = Number.NEGATIVE_INFINITY;

  const endPress = () => {
    if (press) clearTimeout(press.timer);
  };
  const two = () => [...fingers.values()].slice(0, 2);

  const startPinch = () => {
    const [a, b] = two();
    const { camera } = useEditor.getState();
    const c = clientToViewport((a.x + b.x) / 2, (a.y + b.y) / 2);
    pinch = {
      d0: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      // The world point between the fingers stays between them.
      world: { x: (c.x - camera.x) / camera.zoom, y: (c.y - camera.y) / camera.zoom },
      zoom0: camera.zoom,
    };
    setGesture("is-panning", true);
  };
  const movePinch = () => {
    if (!pinch) return;
    const [a, b] = two();
    const c = clientToViewport((a.x + b.x) / 2, (a.y + b.y) / 2);
    const zoom = clamp((pinch.zoom0 * Math.hypot(a.x - b.x, a.y - b.y)) / pinch.d0, MIN_ZOOM, MAX_ZOOM);
    useEditor.getState().setCamera({ zoom, x: c.x - pinch.world.x * zoom, y: c.y - pinch.world.y * zoom });
  };

  const down = (e: PointerEvent) => {
    if (e.pointerType !== "touch") return;
    // The first finger starts on the canvas; the next ones count wherever they land (a pan's shield covers the canvas).
    if (!fingers.size && !el.contains(e.target as Node)) return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.size === 1) {
      press = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        t: e.timeStamp,
        tap: true,
        timer: window.setTimeout(() => {
          if (!press?.tap || fingers.size !== 1) return;
          press.tap = false;
          cancelDrag();
          ownMenuAt = performance.now();
          actions().menu(press.x, press.y);
        }, LONG_PRESS),
      };
      return;
    }
    // A second finger: a pinch, not a click. The canvas doesn't see it, and the first finger's drag stops.
    e.stopPropagation();
    if (press) press.tap = false;
    endPress();
    if (fingers.size === 2) {
      cancelDrag();
      startPinch();
    }
  };
  const move = (e: PointerEvent) => {
    const f = fingers.get(e.pointerId);
    if (!f) return;
    f.x = e.clientX;
    f.y = e.clientY;
    if (pinch) return movePinch();
    if (press?.tap && e.pointerId === press.id && Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLOP) {
      press.tap = false;
      endPress();
    }
  };
  const up = (e: PointerEvent) => {
    if (!fingers.delete(e.pointerId)) return;
    if (pinch) {
      if (fingers.size < 2) {
        pinch = null;
        setGesture("is-panning", false);
      }
      return;
    }
    if (!press || e.pointerId !== press.id) return;
    endPress();
    const tapped = press.tap && e.type === "pointerup";
    press = null;
    if (!tapped) return;
    if (lastTap && e.timeStamp - lastTap.t < DOUBLE_TAP && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < SLOP * 3) {
      lastTap = null;
      ownDoubleAt = performance.now();
      actions().doubleTap(e);
    } else lastTap = { t: e.timeStamp, x: e.clientX, y: e.clientY };
  };
  const menu = (e: Event) => {
    if (performance.now() - ownMenuAt < 1000) {
      e.preventDefault();
      e.stopPropagation();
    } else if (press) {
      // The browser's own long-press menu came first: it wins.
      press.tap = false;
      endPress();
      cancelDrag();
    }
  };
  const dbl = (e: Event) => {
    if (performance.now() - ownDoubleAt < 600) e.stopPropagation();
  };

  window.addEventListener("pointerdown", down, true);
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", up, true);
  el.addEventListener("contextmenu", menu, true);
  el.addEventListener("dblclick", dbl, true);
  return () => {
    endPress();
    window.removeEventListener("pointerdown", down, true);
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", up, true);
    window.removeEventListener("pointercancel", up, true);
    el.removeEventListener("contextmenu", menu, true);
    el.removeEventListener("dblclick", dbl, true);
  };
}
