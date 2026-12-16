/**
 * Scroll and zoom on the canvas. Trackpads send many small deltas and are
 * applied as they come (they're already smooth, and anything else would lag
 * behind the fingers). A mouse wheel sends big notches (100px, or 3 lines);
 * those glide to where they lead over a few frames instead of jumping, and
 * notches in a row add up. Zoom keeps the point under the pointer still.
 *
 * Zoom: a wheel with Ctrl (or ⌘) held zooms 1.25× a notch, however the mouse
 * splits one up (high-resolution wheels and Linux send a notch as many small
 * steps). A trackpad pinch comes as a wheel with ctrlKey set while no key is
 * down, and follows the fingers more closely.
 */
import { useEditor, type Camera } from "../state/store";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 16;
/** Time constant of the glide: ~95% of the way after 3τ. */
const TAU = 55;

const reduceMotion = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * A wheel notch rather than a trackpad: lines or pages (Firefox reads deltaMode first and gets
 * lines), or a big step on one axis that's a whole number of pixels (Chromium: 100 per notch) or
 * whole notches in the legacy wheelDelta (120 each; keeps zoomed pages, where 100px becomes
 * 111.1, gliding). Safari reports mouse wheels much like trackpads; they apply right away.
 */
const isNotch = (e: WheelEvent) => {
  if (e.deltaMode !== 0) return true;
  if (e.deltaX !== 0 || Math.abs(e.deltaY) < 50) return false;
  const legacy = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY;
  return Number.isInteger(e.deltaY) || (!!legacy && legacy % 120 === 0);
};

/** Is Ctrl or ⌘ really down (as the last key or pointer event said)? Tells a pinch from Ctrl+wheel. */
let modifierDown = false;
if (typeof window !== "undefined") {
  const track = (e: KeyboardEvent | PointerEvent) => {
    modifierDown = e.ctrlKey || e.metaKey;
  };
  for (const type of ["keydown", "keyup", "pointermove", "pointerdown"] as const)
    window.addEventListener(type, track, { capture: true, passive: true });
  window.addEventListener("blur", () => {
    modifierDown = false;
  });
}

type Glide = { kind: "pan"; x: number; y: number } | { kind: "zoom"; zoom: number; px: number; py: number };

let glide: Glide | null = null;
let frame = 0;
let last = 0;
/** The camera the glide last set: anything else moving the camera (a drag, zoom to fit) ends the glide. */
let mine: Camera | null = null;

function stop() {
  cancelAnimationFrame(frame);
  frame = 0;
  glide = null;
  mine = null;
}

function step(now: number) {
  const { camera, setCamera } = useEditor.getState();
  if (!glide || camera !== mine) return stop();
  // The first frame counts as one frame long (its timestamp can come before the wheel event's).
  // Real time between frames (not capped), so a glide lands on time even when frames are slow.
  const k = 1 - Math.exp(-(last ? Math.max(1, now - last) : 16) / TAU);
  last = now;
  let next: Camera;
  let done: boolean;
  if (glide.kind === "pan") {
    const x = camera.x + (glide.x - camera.x) * k;
    const y = camera.y + (glide.y - camera.y) * k;
    done = Math.abs(glide.x - x) < 0.5 && Math.abs(glide.y - y) < 0.5;
    next = done ? { ...camera, x: glide.x, y: glide.y } : { ...camera, x, y };
  } else {
    const z = Math.exp(Math.log(camera.zoom) + Math.log(glide.zoom / camera.zoom) * k);
    done = Math.abs(Math.log(glide.zoom / z)) < 0.002;
    const zoom = done ? glide.zoom : z;
    next = around(camera, zoom, glide.px, glide.py);
  }
  mine = next;
  setCamera(next);
  if (done) stop();
  else frame = requestAnimationFrame(step);
}

/** The camera at `zoom` with the viewport point (px, py) staying where it is. */
const around = (c: Camera, zoom: number, px: number, py: number): Camera => {
  const k = zoom / c.zoom;
  return { zoom, x: px - (px - c.x) * k, y: py - (py - c.y) * k };
};

function start(g: Glide) {
  glide = g;
  mine = useEditor.getState().camera;
  if (!frame) {
    last = 0;
    frame = requestAnimationFrame(step);
  }
}

/** Handle a wheel event on the canvas viewport `el`. */
export function onCanvasWheel(e: WheelEvent, el: HTMLElement) {
  e.preventDefault();
  const { camera, setCamera } = useEditor.getState();
  const wheel = isNotch(e);
  const notch = wheel && !reduceMotion();
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
  const gliding = glide && camera === mine ? glide : null;

  if (e.ctrlKey || e.metaKey) {
    const r = el.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    if (!wheel && !modifierDown && !e.metaKey) {
      stop();
      // Pinch: small deltas, followed closely.
      return setCamera(around(camera, clamp(camera.zoom * Math.exp(-e.deltaY * unit * 0.01), MIN_ZOOM, MAX_ZOOM), px, py));
    }
    // A notch zooms by 1.25× (a fast spin adds up), from where the zoom is heading. Lines come three to a
    // notch (Firefox); pixels 100, maybe in many small steps.
    const notches = clamp(e.deltaMode === 1 ? e.deltaY / 3 : (e.deltaY * unit) / 100, -4, 4);
    if (!notch) {
      stop();
      return setCamera(around(camera, clamp(camera.zoom * 1.25 ** -notches, MIN_ZOOM, MAX_ZOOM), px, py));
    }
    const from = gliding?.kind === "zoom" ? gliding.zoom : camera.zoom;
    const zoom = clamp(from * 1.25 ** -notches, MIN_ZOOM, MAX_ZOOM);
    // Restarting from the current camera: a pan in flight lands where it is.
    return start({ kind: "zoom", zoom, px, py });
  }

  const dx = (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * unit;
  const dy = (e.shiftKey && !e.deltaX ? 0 : e.deltaY) * unit;
  if (!notch) {
    stop();
    return setCamera({ ...camera, x: camera.x - dx, y: camera.y - dy });
  }
  const from = gliding?.kind === "pan" ? gliding : camera;
  start({ kind: "pan", x: from.x - dx, y: from.y - dy });
}
