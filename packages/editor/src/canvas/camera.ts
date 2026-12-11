/**
 * Smooth camera moves for things the editor does on its own (following the AI),
 * as opposed to the person's own gestures, which move the camera directly.
 * Zoom eases in log space so zooming in and out feel the same; with reduced
 * motion the camera jumps.
 */
import { useEditor, type Camera } from "../state";

let frame = 0;
/** The camera this module set last: a camera change that isn't this one came from somewhere else. */
let mine: Camera | null = null;

export const isOwnCamera = (c: Camera) => c === mine;

const reduceMotion = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const ease = (t: number) => 1 - Math.pow(1 - t, 3);

export function stopCameraAnimation() {
  cancelAnimationFrame(frame);
  frame = 0;
}

/** Glide to `to` over `ms`. Anything else moving the camera meanwhile (a scroll, a drag) cancels the glide. */
export function animateCamera(to: Camera, ms = 380) {
  stopCameraAnimation();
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
