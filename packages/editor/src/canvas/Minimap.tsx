/**
 * The minimap, bottom right of the canvas: every frame on the page as a small
 * block in its own background color, and a rectangle for what's in view.
 * Click or drag anywhere to move the view there; click a frame (or Tab to it
 * and press Enter) to zoom to it. It shows both the content and the view,
 * so it also finds the way back after panning far away. While everything is
 * already in view there's nothing to navigate to, so it fades away, and comes
 * back as soon as something is off-screen (zoomed in, panned, a frame added).
 */
import { memo, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { X } from "@/ui/icons";
import { frameInfo, getNode, layerName, styleOf } from "@design/core";
import { zoomToRects } from "../commands/editing";
import { doc } from "../state/doc";
import { currentFrames } from "../state/page";
import { setPanels, useEditor } from "../state/store";
import { onFrameHost } from "./renderer";
import { frameBox, onFrameGeometry } from "./frameGeometry";
import { drawnCamera } from "./motion";
import { FastRect } from "./FastRect";
import { Button } from "../ui/button";
import { useChanges } from "../state/changes";

const W = 208;
const MAX_H = 148;
const PAD = 8;
type Box = { x: number; y: number; w: number; h: number };
type FrameBox = Box & { id: string; name: string; bg: string };

/** A frame's place and size on the canvas (from the frames' index: its rendered size, when it grows with its content). */
function boxOf(id: string): Box {
  const b = frameBox(id);
  if (b) return b;
  const f = frameInfo(doc, id);
  return { x: f.x, y: f.y, w: f.width || 1440, h: f.height || 900 };
}

/** Every frame's box, name and color; read again only when the doc, the page or the frames' sizes may have changed. */
function measureFrames(): FrameBox[] {
  return currentFrames().map((id) => {
    const style = styleOf(getNode(doc, id)!);
    const bg = style?.get("background") ?? style?.get("background-color") ?? "#ffffff";
    return { id, ...boxOf(id), name: layerName(doc, id), bg: /url\(|gradient/.test(bg) ? "var(--of-bg)" : bg };
  });
}

/**
 * The frames' blocks are drawn at a scale in steps of STEP (×): while the camera moves, the map's scale
 * changes every frame (it shows the view too), and only the transform of the layer they're in follows it.
 */
const STEP = 1.15;
const stepped = (scale: number) => STEP ** Math.floor(Math.log(scale) / Math.log(STEP));
const sameBoxes = (a: FrameBox[], b: FrameBox[]) =>
  a.length === b.length &&
  a.every((f, i) => {
    const g = b[i];
    return f.id === g.id && f.x === g.x && f.y === g.y && f.w === g.w && f.h === g.h && f.name === g.name && f.bg === g.bg;
  });

const union = (boxes: Box[]): Box => {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
};

export function Minimap() {
  const camera = drawnCamera(useEditor((s) => s.camera));
  const selection = useEditor((s) => s.selection);
  // Frames' names, colors and places; their sizes come from the frames' index (it tells when they change).
  const version = useChanges(["structure", "frames"]);
  const page = useEditor((s) => s.page);
  const [tick, setTick] = useState(0);
  const dragging = useRef(false);
  const [held, setHeld] = useState(false);
  const map = useRef<HTMLDivElement>(null);

  // Frames grow and shrink as they render; the viewport resizes with the window and panels.
  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    const off = onFrameGeometry(bump);
    const ro = new ResizeObserver(bump);
    // The canvas can mount after the minimap: frames attaching to it bump the tick, and observe it then.
    let observed: Element | null = null;
    const observe = () => {
      const vp = document.querySelector(".viewport");
      if (vp && vp !== observed) {
        ro.observe(vp);
        observed = vp;
      }
    };
    observe();
    const offHosts = onFrameHost(observe);
    return () => {
      off();
      offHosts();
      ro.disconnect();
    };
  }, []);

  // Not on camera moves: only the view rectangle and the blocks' layer follow those.
  const measured = useRef<{ key: string; boxes: FrameBox[] }>({ key: "", boxes: [] });
  const key = `${version} ${tick} ${page}`;
  if (measured.current.key !== key) {
    const next = measureFrames();
    measured.current = { key, boxes: sameBoxes(next, measured.current.boxes) ? measured.current.boxes : next };
  }
  const boxes = measured.current.boxes;

  // Frames come from the doc, which can arrive before the canvas viewport is on screen.
  const vp = document.querySelector<HTMLElement>(".viewport");
  if (!boxes.length || !vp) return null;
  const view: Box = {
    x: -camera.x / camera.zoom,
    y: -camera.y / camera.zoom,
    w: vp.clientWidth / camera.zoom,
    h: vp.clientHeight / camera.zoom,
  };
  const content = union(boxes);
  const world = union([content, view]);
  const scale = Math.min((W - PAD * 2) / world.w, (MAX_H - PAD * 2) / world.h);
  const drawn = stepped(scale);
  const height = Math.round(world.h * scale + PAD * 2);
  const toMap = (b: Box) => ({
    left: PAD + (b.x - world.x) * scale + (W - PAD * 2 - world.w * scale) / 2,
    top: PAD + (b.y - world.y) * scale,
    width: Math.max(2, b.w * scale),
    height: Math.max(2, b.h * scale),
  });
  const offsetX = (W - PAD * 2 - world.w * scale) / 2;
  // Everything in view (a pixel of slack for rounding): nothing to navigate. Never mid-drag on the map.
  const slack = 1 / camera.zoom;
  const fits =
    !held &&
    view.x <= content.x + slack &&
    view.y <= content.y + slack &&
    view.x + view.w >= content.x + content.w - slack &&
    view.y + view.h >= content.y + content.h - slack;

  /** Center the view on the point of the canvas under the pointer. */
  const moveTo = (e: ReactPointerEvent) => {
    const r = map.current!.getBoundingClientRect();
    const wx = world.x + (e.clientX - r.left - PAD - offsetX) / scale;
    const wy = world.y + (e.clientY - r.top - PAD) / scale;
    const st = useEditor.getState();
    st.setCamera({ ...st.camera, x: vp.clientWidth / 2 - wx * st.camera.zoom, y: vp.clientHeight / 2 - wy * st.camera.zoom });
  };

  return (
    // `is-idle`: a test hook. Invisible (not just transparent) once faded, so it leaves the tab order.
    <div
      className={
        "minimap group absolute right-3 bottom-3 z-20 @max-[880px]:bottom-16 transition-[opacity,visibility] duration-200 motion-reduce:transition-none @max-[600px]:hidden " +
        (fits ? "is-idle invisible opacity-0" : "visible opacity-100")
      }
      role="group"
      aria-label="Minimap"
    >
      <div
        ref={map}
        className="minimap-map relative cursor-pointer touch-none overflow-hidden rounded-lg bg-[color-mix(in_srgb,var(--of-canvas)_85%,var(--of-text))] shadow-overlay"
        style={{ width: W, height }}
        onPointerDown={(e) => {
          if (e.button !== 0 || (e.target as Element).closest("button")) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          dragging.current = true;
          setHeld(true);
          moveTo(e);
        }}
        onPointerMove={(e) => dragging.current && moveTo(e)}
        onPointerUp={() => {
          dragging.current = false;
          setHeld(false);
        }}
        onPointerCancel={() => {
          dragging.current = false;
          setHeld(false);
        }}
      >
        {/* The frames move as one layer, scaled the rest of the way from their stepped scale: re-rendered only when the step changes. */}
        <div
          className="absolute top-0 left-0 origin-top-left will-change-transform"
          style={{
            transform: `translate(${PAD + (content.x - world.x) * scale + offsetX}px, ${PAD + (content.y - world.y) * scale}px) scale(${scale / drawn})`,
          }}
        >
          <MapFrames boxes={boxes} originX={content.x} originY={content.y} scale={drawn} selection={selection} />
        </div>
        <FastRect r={viewRect(toMap(view))} className="minimap-view" fill="bg-primary/8" edge="bg-primary" width={1.5} />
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

const viewRect = (r: { left: number; top: number; width: number; height: number }) => ({ x: r.left, y: r.top, w: r.width, h: r.height });

const zoomTo = (b: Box) => {
  const c = useEditor.getState().camera;
  // zoomToRects takes rects in viewport pixels.
  zoomToRects([{ x: b.x * c.zoom + c.x, y: b.y * c.zoom + c.y, w: b.w * c.zoom, h: b.h * c.zoom }], 1);
};

/** The frames' blocks, placed relative to the content's top left (the parent moves them all). */
const MapFrames = memo(function MapFrames({
  boxes,
  originX,
  originY,
  scale,
  selection,
}: {
  boxes: FrameBox[];
  originX: number;
  originY: number;
  scale: number;
  selection: string[];
}) {
  return boxes.map((b) => (
    <button
      type="button"
      key={b.id}
      className={
        "minimap-frame absolute rounded-xs focus-visible:z-1 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring " +
        (selection.includes(b.id) ? "is-selected ring-[1.5px] ring-primary" : "ring-1 ring-black/18 hover:ring-primary")
      }
      style={{
        left: (b.x - originX) * scale,
        top: (b.y - originY) * scale,
        width: Math.max(2, b.w * scale),
        height: Math.max(2, b.h * scale),
        background: b.bg,
      }}
      title={b.name}
      aria-label={`Go to frame ${b.name}`}
      onClick={() => {
        useEditor.getState().select(b.id);
        zoomTo(b);
      }}
    />
  ));
});
