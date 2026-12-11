/**
 * The minimap, bottom right of the canvas: every frame on the page as a small
 * block in its own background color, and a rectangle for what's in view.
 * Click or drag anywhere to move the view there; click a frame (or Tab to it
 * and press Enter) to zoom to it. It always shows both the content and the
 * view, so it also finds the way back after panning far away.
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { X } from "lucide-react";
import { frameInfo, getNode, layerName, styleOf } from "@design/core";
import { zoomToRects } from "../commands";
import { doc } from "../doc";
import { currentFrames } from "../page";
import { setPanels, useEditor } from "../state";
import { viewportEl } from "./geometry";
import { hostOf } from "./renderer";
import { Button } from "../ui/button";

const W = 208;
const MAX_H = 148;
const PAD = 8;
type Box = { x: number; y: number; w: number; h: number };

/** A frame's place and size on the canvas (its rendered height when it grows with its content). */
function frameBox(id: string): Box {
  const f = frameInfo(doc, id);
  const host = hostOf(id);
  return { x: f.x, y: f.y, w: host?.offsetWidth || f.width || 1440, h: host?.offsetHeight || f.height || 900 };
}

const union = (boxes: Box[]): Box => {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
};

export function Minimap() {
  const camera = useEditor((s) => s.camera);
  const selection = useEditor((s) => s.selection);
  useEditor((s) => s.version);
  useEditor((s) => s.page);
  const [, setTick] = useState(0);
  const dragging = useRef(false);
  const map = useRef<HTMLDivElement>(null);

  // Frames grow and shrink as they render; the viewport resizes with the window and panels.
  useEffect(() => {
    const ro = new ResizeObserver(() => setTick((t) => t + 1));
    ro.observe(viewportEl());
    const id = window.setInterval(() => setTick((t) => t + 1), 1500);
    return () => {
      ro.disconnect();
      window.clearInterval(id);
    };
  }, []);

  const frames = currentFrames();
  if (!frames.length) return null;
  const vp = viewportEl();
  const view: Box = { x: -camera.x / camera.zoom, y: -camera.y / camera.zoom, w: vp.clientWidth / camera.zoom, h: vp.clientHeight / camera.zoom };
  const boxes = frames.map((id) => ({ id, ...frameBox(id) }));
  const content = union(boxes);
  const world = union([content, view]);
  const scale = Math.min((W - PAD * 2) / world.w, (MAX_H - PAD * 2) / world.h);
  const height = Math.round(world.h * scale + PAD * 2);
  const toMap = (b: Box) => ({
    left: PAD + (b.x - world.x) * scale + ((W - PAD * 2) - world.w * scale) / 2,
    top: PAD + (b.y - world.y) * scale,
    width: Math.max(2, b.w * scale),
    height: Math.max(2, b.h * scale),
  });
  const offsetX = ((W - PAD * 2) - world.w * scale) / 2;

  /** Center the view on the point of the canvas under the pointer. */
  const moveTo = (e: ReactPointerEvent) => {
    const r = map.current!.getBoundingClientRect();
    const wx = world.x + (e.clientX - r.left - PAD - offsetX) / scale;
    const wy = world.y + (e.clientY - r.top - PAD) / scale;
    const st = useEditor.getState();
    st.setCamera({ ...st.camera, x: vp.clientWidth / 2 - wx * st.camera.zoom, y: vp.clientHeight / 2 - wy * st.camera.zoom });
  };
  const zoomTo = (b: Box) => {
    const c = useEditor.getState().camera;
    // zoomToRects takes rects in viewport pixels.
    zoomToRects([{ x: b.x * c.zoom + c.x, y: b.y * c.zoom + c.y, w: b.w * c.zoom, h: b.h * c.zoom }], 1);
  };

  return (
    <div className="minimap group absolute right-3 bottom-3 z-20 max-[760px]:hidden" role="group" aria-label="Minimap">
      <div
        ref={map}
        className="minimap-map relative cursor-pointer touch-none overflow-hidden rounded-lg bg-[color-mix(in_srgb,var(--of-canvas)_85%,var(--of-text))] shadow-overlay"
        style={{ width: W, height }}
        onPointerDown={(e) => {
          if (e.button !== 0 || (e.target as Element).closest("button")) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          dragging.current = true;
          moveTo(e);
        }}
        onPointerMove={(e) => dragging.current && moveTo(e)}
        onPointerUp={() => (dragging.current = false)}
        onPointerCancel={() => (dragging.current = false)}
      >
        {boxes.map((b) => {
          const bg = styleOf(getNode(doc, b.id)!)?.get("background") ?? styleOf(getNode(doc, b.id)!)?.get("background-color") ?? "#ffffff";
          const name = layerName(doc, b.id);
          return (
            <button
              key={b.id}
              className={
                "minimap-frame absolute rounded-xs focus-visible:z-1 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring " +
                (selection.includes(b.id) ? "is-selected ring-[1.5px] ring-primary" : "ring-1 ring-black/18 hover:ring-primary")
              }
              style={{ ...toMap(b), background: /url\(|gradient/.test(bg) ? "var(--of-bg)" : bg }}
              title={name}
              aria-label={`Go to frame ${name}`}
              onClick={() => {
                useEditor.getState().select(b.id);
                zoomTo(b);
              }}
            />
          );
        })}
        <div className="minimap-view pointer-events-none absolute rounded-xs border-[1.5px] border-primary bg-primary/8" style={toMap(view)} aria-hidden />
      </div>
      <Button
        variant="ghost"
        size="icon-xs"
        className="minimap-close absolute -top-2 -right-2 rounded-full bg-background text-muted-foreground opacity-0 shadow-overlay group-hover:opacity-100 hover:bg-background focus-visible:opacity-100"
        aria-label="Hide minimap"
        title="Hide minimap"
        onClick={() => setPanels({ minimap: false })}
      >
        <X />
      </Button>
    </div>
  );
}
