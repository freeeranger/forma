/**
 * Camera motion: while the camera moves (a pan, a pinch, a glide), the canvas is a picture.
 *
 * The world is its own compositor layer (Canvas.tsx), so moving and scaling it re-uses its pixels:
 * nothing on the page is painted again for a camera move. Painting is what costs on a big design
 * (every repaint walks every layer in view), so anything that changes on screen while the camera
 * moves must not repaint either. Things drawn at screen size (frame names, comment pins, people's
 * cursors, the selection's outlines and handles) are drawn for the "drawn zoom" and scale with the
 * picture in between; they're drawn again when the camera rests, or mid-zoom once they'd be
 * REDRAW_RATIO off. The world itself is rasterized again at rest (Canvas.tsx): sharp at its new scale.
 */
import { useSyncExternalStore } from "react";
import { useEditor, type Camera } from "../state/store";

/** The camera rests this long after its last move. */
export const REST_MS = 150;
/** Mid-zoom, screen-size things are drawn again once the zoom is this far (×) from the one they were drawn for. */
const REDRAW_RATIO = 1.5;
/** How often the zoom readout (the % in the panel) follows a moving camera. */
const READOUT_MS = 100;

let moving = false;
let drawnZoom = useEditor.getState().camera.zoom;
let readout = drawnZoom;
let lastReadout = 0;
let restTimer = 0;
let readoutTimer = 0;

const zoomListeners = new Set<() => void>();
const restListeners = new Set<() => void>();
const readoutListeners = new Set<() => void>();
const listen = (set: Set<() => void>) => (fn: () => void) => {
  set.add(fn);
  return () => {
    set.delete(fn);
  };
};

/**
 * The camera as drawn: its offset on whole device pixels. A compositor layer moved by part of a pixel is
 * resampled (blurry text and outlines); moved by whole pixels it stays sharp. The camera itself keeps its
 * fractions (slow trackpad pans add up from them); only what's drawn (and measured from it) is snapped.
 */
export function drawnCamera(c: Camera): Camera {
  const dpr = typeof devicePixelRatio === "number" && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return { zoom: c.zoom, x: Math.round(c.x * dpr) / dpr, y: Math.round(c.y * dpr) / dpr };
}

/** Is the camera moving now (it moved less than REST_MS ago)? */
export const isCameraMoving = () => moving;
/** The zoom that screen-size things are drawn for (see the top of this file). */
export const drawnZoomNow = () => drawnZoom;
/** Called when the drawn zoom changes: draw screen-size things again. */
export const onDrawnZoom = listen(zoomListeners);
/** Called when the camera comes to rest. */
export const onCameraRest = listen(restListeners);
const onReadout = listen(readoutListeners);

/** The zoom that screen-size things are drawn for; re-renders when it changes (not on every camera move). */
export function useDrawnZoom(): number {
  return useSyncExternalStore(onDrawnZoom, drawnZoomNow);
}

/** The zoom for a readout: follows the camera at most every READOUT_MS while it moves (a repaint each time), exact at rest. */
export function useZoomReadout(): number {
  return useSyncExternalStore(onReadout, () => readout);
}

function setDrawnZoom(zoom: number) {
  if (zoom === drawnZoom) return;
  drawnZoom = zoom;
  for (const fn of zoomListeners) fn();
}

function setReadout(zoom: number) {
  window.clearTimeout(readoutTimer);
  readoutTimer = 0;
  lastReadout = performance.now();
  if (zoom === readout) return;
  readout = zoom;
  for (const fn of readoutListeners) fn();
}

useEditor.subscribe((s, prev) => {
  if (s.camera === prev.camera) return;
  moving = true;
  const zoom = s.camera.zoom;
  if (Math.abs(Math.log(zoom / drawnZoom)) >= Math.log(REDRAW_RATIO)) setDrawnZoom(zoom);
  if (zoom !== readout) {
    const wait = READOUT_MS - (performance.now() - lastReadout);
    if (wait <= 0) setReadout(zoom);
    else if (!readoutTimer) readoutTimer = window.setTimeout(() => setReadout(useEditor.getState().camera.zoom), wait);
  }
  window.clearTimeout(restTimer);
  restTimer = window.setTimeout(() => {
    moving = false;
    const z = useEditor.getState().camera.zoom;
    setDrawnZoom(z);
    setReadout(z);
    for (const fn of restListeners) fn();
  }, REST_MS);
});
