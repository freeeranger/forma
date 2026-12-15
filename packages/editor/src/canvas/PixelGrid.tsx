/**
 * The pixel grid (Shift+'): a line between every canvas pixel once you're zoomed in far enough
 * to place things on whole pixels. Moved with the camera directly, like the world.
 */
import { useLayoutEffect, useRef } from "react";
import { useEditor } from "../state/store";
import { drawnCamera, onDrawnZoom } from "./motion";

/** Shown from this zoom up (pixels 6 screen px apart). */
export const PIXEL_GRID_ZOOM = 6;

export function PixelGrid() {
  const on = useEditor((s) => s.pixelGrid);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!on) return;
    const place = () => {
      const el = ref.current;
      if (!el) return;
      const c = drawnCamera(useEditor.getState().camera);
      const show = c.zoom >= PIXEL_GRID_ZOOM;
      el.hidden = !show;
      if (!show) return;
      el.style.backgroundSize = `${c.zoom}px ${c.zoom}px`;
      el.style.backgroundPosition = `${c.x}px ${c.y}px`;
    };
    place();
    const offs = [useEditor.subscribe((s, p) => s.camera !== p.camera && place()), onDrawnZoom(place)];
    return () => {
      for (const off of offs) off();
    };
  }, [on]);
  if (!on) return null;
  return (
    <div
      ref={ref}
      className="pixel-grid pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,rgb(128_128_128/0.28)_1px,transparent_1px),linear-gradient(to_bottom,rgb(128_128_128/0.28)_1px,transparent_1px)]"
      aria-hidden
    />
  );
}
