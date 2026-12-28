/**
 * Smooth camera moves for things the editor does on its own (following the AI),
 * as opposed to the person's own gestures, which move the camera directly.
 * Zoom eases in log space so zooming in and out feel the same; with reduced
 * motion the camera jumps.
 */
import { useEditor, type Camera } from "../state/store";

let frame = 0;
/** The camera this module set last: a camera change that isn't this one came from somewhere else. */
let mine: Camera | null = null;

/** Where the last glide goes, or went. */
let goal: Camera | null = null;

export const isOwnCamera = (c: Camera) => c === mine;
/** Where the camera is, or is on its way to. */
export const cameraGoal = (): Camera => {
  const { camera } = useEditor.getState();
  return (camera === mine && goal) || camera;
};

const reduceMotion = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const ease = (t: number) => 1 - (1 - t) ** 3;

export function stopCameraAnimation() {
  cancelAnimationFrame(frame);
  frame = 0;
}

/** Glide to `to` over `ms`. Anything else moving the camera meanwhile (a scroll, a drag) cancels the glide. */
export function animateCamera(to: Camera, ms = 380) {
  stopCameraAnimation();
  goal = to;
  const { camera: from, setCamera } = useEditor.getState();
  const set = (c: Camera) => {
    mine = c;
    setCamera(c);
  };
  if (reduceMotion()) return set(to);
  const start = performance.now();
  const step = (now: number) => {
    if (useEditor.getState().camera !== mine && mine !== null && now !== start) return stopCameraAnimation();
    const t = Math.min(1, (now - start) / ms);
    const k = ease(t);
    const zoom = Math.exp(Math.log(from.zoom) + (Math.log(to.zoom) - Math.log(from.zoom)) * k);
    set(t === 1 ? to : { zoom, x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k });
    frame = t < 1 ? requestAnimationFrame(step) : 0;
  };
  mine = from;
  frame = requestAnimationFrame(step);
}

/** After a flick: how much of its speed a pan keeps per millisecond (a phone's own scrolling is about this). */
const FRICTION = 0.9975;
/** Slower than this (px/ms) a finger has stopped before it lifts, and a glide is over. */
const STILL = 0.05;

/** Let the canvas run on after a flick at `vx`, `vy` px/ms, until it slows down or something else moves the camera. */
export function flingCamera(vx: number, vy: number) {
  stopCameraAnimation();
  if (reduceMotion() || Math.hypot(vx, vy) < 0.2) return;
  const { setCamera } = useEditor.getState();
  let last = performance.now();
  let k = 1;
  mine = useEditor.getState().camera;
  goal = null;
  const step = (now: number) => {
    const { camera } = useEditor.getState();
    if (camera !== mine) return stopCameraAnimation();
    const dt = Math.min(48, now - last);
    last = now;
    const next = k * FRICTION ** dt;
    // The distance covered while slowing down over this frame.
    const run = (k - next) / -Math.log(FRICTION);
    k = next;
    mine = { ...camera, x: camera.x + vx * run, y: camera.y + vy * run };
    setCamera(mine);
    frame = Math.hypot(vx, vy) * k > STILL ? requestAnimationFrame(step) : 0;
  };
  frame = requestAnimationFrame(step);
}
