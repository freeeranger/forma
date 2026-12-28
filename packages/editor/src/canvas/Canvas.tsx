import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { PixelGrid } from "./PixelGrid";
import { frameInfo, frameOf, getNode, globalFrameCss, isBoard } from "@forma/core";
import { insertImageFile, showLayer, showPage, zoomToFit, zoomToFrame } from "../commands/editing";
import { visibleArea } from "./insets";
import { onTap } from "./touch";
import { isPhone } from "../lib/phone";
import { doc, sendPresence } from "../state/doc";
import { currentFrames } from "../state/page";
import { EmptyState } from "../panels/EmptyState";
import { canEdit, isTyping, useEditor, type Camera } from "../state/store";
import { ASSET_TYPE, dropAsset } from "../panels/assets/drag";
import { CommentPins } from "./CommentPins";
import { FrameHost } from "./FrameHost";
import { VectorOverlay } from "./VectorOverlay";
import { ShapeOverlay } from "./ShapeOverlay";
import { builderPointerDown } from "./shapeBuilder";
import { penPointerDown, startVectorEdit, vectorDoubleClick, vectorPointerDown } from "./vector";
import { attrsOf, isVectorShape } from "@forma/core";
import {
  createTextAt,
  startDrawPolygon,
  startDrawLine,
  startDrawShape,
  startEndpointDrag,
  startMarquee,
  startMove,
  startPan,
  startResize,
  type Handle,
} from "./gestures";
import { startRotate, startTransform } from "./transform";
import { clientToViewport, toWorld } from "./geometry";
import { Overlay } from "./Overlay";
import { PeerCursors } from "./PeerCursors";
import { elementFor } from "./renderer";
import { deeper, hitAtPoint, hitFromEvent, isTextEditable, lineNear, resolveClick } from "./selection";
import { startTextEdit, stopTextEdit } from "./textEdit";
import { canvasMenu, selectionMenu, selectionName } from "../commands/contextMenus";
import { isMac } from "../commands/keys";
import { openContextMenu } from "../ui/Menu";
import { layerRect } from "./geometry";
import { SelectionAnnouncer } from "./SelectionAnnouncer";
import { Variations } from "./Variations";
import { onCanvasWheel } from "./wheel";
import { attachTouch, type TouchActions } from "./touch";
import { drawnCamera, onCameraRest } from "./motion";
import "./culling";
import { useChanges } from "../state/changes";

// Tool cursors; Space held is a temporary hand.
/** A pen nib, its tip at the hot spot. */
const PEN_CURSOR = `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M2 2l7 18 3-7 7-3z" fill="white" stroke="black" stroke-width="1.5" stroke-linejoin="round"/><circle cx="11.5" cy="11.5" r="1.6"/></svg>')}") 2 2, crosshair`;

const TOOL_CURSOR: Record<string, string> = {
  frame: "cursor-crosshair",
  rect: "cursor-crosshair",
  ellipse: "cursor-crosshair",
  line: "cursor-crosshair",
  arrow: "cursor-crosshair",
  polygon: "cursor-crosshair",
  star: "cursor-crosshair",
  pen: "cursor-crosshair",
  image: "cursor-crosshair",
  shapeBuilder: "cursor-crosshair",
  text: "cursor-text",
  hand: "cursor-grab",
};
// No text selection on the canvas: a stray selection turns the next drag into a native drag-and-drop.
// The Tab focus ring is drawn inside (an ::after above the frames), since the canvas fills its area.
const VIEWPORT =
  "viewport relative min-w-0 flex-1 touch-none overflow-hidden bg-canvas select-none focus:outline-none " +
  "data-tabbed:after:pointer-events-none data-tabbed:after:absolute data-tabbed:after:inset-0 data-tabbed:after:z-30 data-tabbed:after:inset-ring-2 data-tabbed:after:inset-ring-primary";

// The canvas shows a focus ring only when reached with Tab. (:focus-visible would also light up
// after every shortcut pressed on it, framing the whole canvas in blue while you work.)
let lastKeyWasTab = false;
if (typeof window !== "undefined") {
  window.addEventListener("keydown", (e) => (lastKeyWasTab = e.key === "Tab"), true);
  window.addEventListener("pointerdown", () => (lastKeyWasTab = false), true);
}

const worldTransform = (camera: Camera) => {
  const c = drawnCamera(camera);
  return `translate(${c.x}px, ${c.y}px) scale(${c.zoom})`;
};

/** Where a comment pin goes: a frame and an offset in it, or canvas coordinates. */
function commentSpot(e: ReactPointerEvent) {
  const hit = hitFromEvent(e.nativeEvent);
  const p = clientToViewport(e.clientX, e.clientY);
  const world = toWorld(p.x, p.y);
  const frame = hit ? (frameOf(doc, hit.id) ?? null) : null;
  if (!frame) return { frame: null, target: null, x: world.x, y: world.y };
  const f = frameInfo(doc, frame);
  return { frame, target: hit && hit.id !== frame && !hit.label ? hit.id : null, x: world.x - f.x, y: world.y - f.y };
}

/** A frame, or a layer that takes up most of what's in view: dragging on it is meant for the canvas. */
function fillsView(id: string): boolean {
  if (isBoard(getNode(doc, id))) return true;
  const r = layerRect(id);
  if (!r) return false;
  const a = visibleArea();
  return r.w * r.h > a.w * a.h * 0.5 || (r.w > a.w * 0.9 && r.h > a.h * 0.5);
}

export function Canvas() {
  const viewport = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const pendingImage = useRef<{ x: number; y: number; hit: string | null } | null>(null);
  const world = useRef<HTMLDivElement>(null);
  const loaded = useEditor((s) => s.loaded);
  const tool = useEditor((s) => s.tool);
  const page = useEditor((s) => s.page);
  useChanges(["structure"]);
  const [spaceDown, setSpaceDown] = useState(false);
  const fitted = useRef(new Set<string>());
  const frames = currentFrames();

  // The camera moves the world directly, without re-rendering the canvas (it changes every frame of a pan or zoom).
  // The world is its own compositor layer (will-change: transform), so a pan or a zoom moves and scales its pixels:
  // nothing is painted or rasterized again while the camera moves (motion.ts). A layer keeps the scale it was
  // rasterized at, so after a zoom, once the camera rests, the world leaves its layer for one frame and comes
  // back: rasterized again at the new scale, sharp.
  useLayoutEffect(() => {
    const el = world.current!;
    let rasterZoom = useEditor.getState().camera.zoom;
    let raf = 0;
    const promote = () => {
      cancelAnimationFrame(raf);
      raf = 0;
      el.style.willChange = "transform";
    };
    promote();
    const offCamera = useEditor.subscribe((s, prev) => {
      if (s.camera === prev.camera) return;
      el.style.transform = worldTransform(s.camera);
      if (raf) promote(); // moving again before the sharpening finished: keep the layer
    });
    const offRest = onCameraRest(() => {
      const zoom = useEditor.getState().camera.zoom;
      if (zoom === rasterZoom) return;
      rasterZoom = zoom;
      el.style.willChange = "auto";
      // Two frames: the first is drawn without the layer (the browser rasterizes it), the second brings it back.
      raf = requestAnimationFrame(() => (raf = requestAnimationFrame(promote)));
    });
    return () => {
      offCamera();
      offRest();
      cancelAnimationFrame(raf);
    };
  }, []);

  // Scroll pans; pinch or Ctrl/Cmd+scroll zooms around the cursor (wheel.ts).
  useEffect(() => {
    const el = viewport.current!;
    const onWheel = (e: WheelEvent) => onCanvasWheel(e, el);
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // Fingers: pinch to zoom, long press for the menu, double tap (touch.ts).
  const touchActions = useRef<TouchActions>(null!);
  useEffect(() => attachTouch(viewport.current!, () => touchActions.current), []);

  // Space held = temporary hand tool.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === "Space" && !isTyping(e)) {
        e.preventDefault();
        setSpaceDown(true);
      }
    };
    const up = (e: KeyboardEvent) => e.code === "Space" && setSpaceDown(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  // Fit a page's frames into view the first time it's shown with frames.
  useEffect(() => {
    if (!loaded || !page || fitted.current.has(page) || frames.length === 0) return;
    fitted.current.add(page);
    requestAnimationFrame(() => showPage());
  }, [loaded, page, frames.length]);

  const onPointerDown = (e: ReactPointerEvent) => {
    const st = useEditor.getState();
    if (e.button === 1 || (e.button === 0 && (spaceDown || st.tool === "hand"))) return startPan(e);
    if (e.button !== 0 || (isMac && e.ctrlKey)) return; // Ctrl+click on a Mac is a right-click: the context menu handles it

    if (st.editing) {
      const editingEl = elementFor(st.editing);
      if (editingEl && e.nativeEvent.composedPath().includes(editingEl)) return; // clicks inside the text being edited
      stopTextEdit();
    }
    viewport.current?.focus({ preventScroll: true }); // leave panel inputs; keys (Tab, arrows, shortcuts) now go to the canvas
    window.getSelection()?.removeAllRanges(); // a leftover text selection would hijack the drag

    if (st.tool === "comment") {
      e.preventDefault(); // keep focus in the comment box that's about to open
      const spot = commentSpot(e);
      const place = () => st.set({ draftComment: spot, activeComment: null });
      // A finger may be moving the canvas to get to the spot: only a tap places it.
      return e.pointerType === "touch" ? startPan(e, place) : place();
    }
    const editable = canEdit();
    // The shape builder takes clicks and drags across regions.
    if (editable && st.tool === "shapeBuilder" && builderPointerDown(e)) return;
    // Editing a vector's points: the editor takes the pointer (unless it's outside the vector).
    if (st.vectorEdit && editable && vectorPointerDown(e)) return;
    const handle = (e.target as Element).closest?.("[data-handle]")?.getAttribute("data-handle") as Handle | null;
    if (handle && editable && st.selection.length) {
      if (st.tool === "scale" || st.selection.length > 1) return startTransform(e, st.selection, handle, st.tool === "scale");
      return startResize(e, st.selection[0], handle);
    }
    if ((e.target as Element).closest?.("[data-rotate]") && st.selection.length === 1 && editable) return startRotate(e, st.selection[0]);
    const end = (e.target as Element).closest?.("[data-endpoint]")?.getAttribute("data-endpoint") as "start" | "end" | null;
    if (end && st.selection.length === 1 && editable) return startEndpointDrag(e, st.selection[0], end);

    // Thin lines are hard to hit: one within a few pixels of the pointer wins over what's under it.
    const near = st.tool === "move" || st.tool === "scale" ? lineNear(e.clientX, e.clientY) : null;
    const hit = near ? { id: near, label: false } : hitFromEvent(e.nativeEvent);
    const hitId = hit?.id ?? null;
    if (editable && (st.tool === "frame" || st.tool === "rect" || st.tool === "ellipse")) return startDrawShape(e, st.tool, hitId);
    if (editable && (st.tool === "line" || st.tool === "arrow")) return startDrawLine(e, st.tool, hitId);
    if (editable && (st.tool === "polygon" || st.tool === "star")) return startDrawPolygon(e, st.tool, hitId);
    if (editable && st.tool === "pen") return penPointerDown(e, hitId);
    if (editable && st.tool === "text") return createTextAt(e, hitId);
    if (editable && st.tool === "image") {
      pendingImage.current = { x: e.clientX, y: e.clientY, hit: hitId };
      fileInput.current?.click();
      st.setTool("move");
      return;
    }

    // A finger on empty canvas (or a frame's background) pans; a tap there selects as a click would.
    const touch = e.pointerType === "touch" && (st.tool === "move" || st.tool === "scale");
    if (!hit) {
      if (touch) return startPan(e, () => st.select([]));
      if (!e.shiftKey) st.select([]);
      return startMarquee(e, null, e.shiftKey);
    }
    const target = hit.label ? hit.id : e.metaKey || e.ctrlKey ? hit.id : resolveClick(hit.id, st.selection);
    // On a phone a design fills the screen, so there's a layer under every finger: dragging moves the canvas,
    // except on what's selected already. A tap on that goes one layer further in, to the text itself in the end.
    if (touch && isPhone() && !hit.label) {
      const further = () => {
        if (performance.now() - doubled.current < 100) return; // it was the second tap of a double one
        const next = deeper(hit.id, st.selection);
        if (next !== target) st.select(next);
        else if (isTextEditable(next) && canEdit()) startTextEdit(next);
      };
      const mine = st.selection.includes(target);
      if (!mine || !editable || fillsView(target)) return startPan(e, mine ? further : () => st.select(target));
      onTap(e, further);
    }
    // Dragging on a frame's empty background selects layers inside it.
    if (!hit.label && target === hit.id && isBoard(getNode(doc, target)) && !st.selection.includes(target) && !e.shiftKey) {
      if (touch) return startPan(e, () => st.select(target));
      return startMarquee(e, target, false);
    }
    if (e.shiftKey) {
      const has = st.selection.includes(target);
      st.select(has ? st.selection.filter((s) => s !== target) : [...st.selection, target]);
      return;
    }
    if (!st.selection.includes(target)) st.select(target);
    if (editable) startMove(e, useEditor.getState().selection, e.altKey);
  };

  // The design's own buttons, links and fields must not take focus on a click: keys (Enter to edit text,
  // shortcuts) belong to the canvas. Only the text being edited takes clicks normally (caret, selection).
  const onMouseDown = (e: ReactMouseEvent) => {
    const editing = useEditor.getState().editing;
    const editingEl = editing ? elementFor(editing) : null;
    if (editingEl && e.nativeEvent.composedPath().includes(editingEl)) return;
    if ((e.target as Element).closest?.(".frame-host")) e.preventDefault();
  };

  const onDoubleClick = (e: ReactMouseEvent) => doubleClick(e.nativeEvent);
  const doubled = useRef(Number.NEGATIVE_INFINITY);
  const doubleClick = (e: MouseEvent) => {
    doubled.current = performance.now();
    if (useEditor.getState().vectorEdit && vectorDoubleClick(e)) return;
    const hit = hitFromEvent(e);
    // On a phone: the canvas shows everything, a frame's name (or its background) that frame.
    if (isPhone()) {
      if (!hit) return zoomToFit(true);
      if (isBoard(getNode(doc, hit.id))) return zoomToFrame(hit.id, true);
      // Text is edited, however deep it is; anything else comes closer.
      if (isTextEditable(hit.id) && canEdit()) return startTextEdit(hit.id);
      return showLayer(resolveClick(hit.id, useEditor.getState().selection));
    }
    if (!hit || hit.label) return;
    const st = useEditor.getState();
    // Double-click a selected vector, polygon or star: edit its points.
    if (
      st.selection.length === 1 &&
      st.selection[0] === hit.id &&
      isVectorShape(attrsOf(getNode(doc, hit.id)!)?.get("data-shape")) &&
      canEdit()
    ) {
      startVectorEdit(hit.id);
      return;
    }
    const next = deeper(hit.id, st.selection);
    // Like Figma: a double-click first selects the text layer; on the selected text layer it edits.
    // (The double-click's first click already selected it when it's at the selection's depth.)
    const selected = st.selection.length === 1 && st.selection[0] === next;
    if (selected && isTextEditable(next) && canEdit()) startTextEdit(next);
    else st.select(next);
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    const p = clientToViewport(e.clientX, e.clientY);
    sendPresence(toWorld(p.x, p.y));
    if (e.buttons) return;
    const st = useEditor.getState();
    if (st.vectorEdit) return st.setHover(null);
    const hit = hitFromEvent(e.nativeEvent);
    st.setHover(!hit ? null : hit.label || e.metaKey || e.ctrlKey ? hit.id : resolveClick(hit.id, st.selection));
  };

  /** The right-click menu; from the keyboard (Shift+F10, the Menu key) it opens at the selection. */
  const openMenu = (pointer: { x: number; y: number; event?: Event } | null) => {
    const st = useEditor.getState();
    if (st.editing) return;
    let at: { x: number; y: number };
    let hit: string | null = null;
    if (!pointer) {
      const vr = viewport.current!.getBoundingClientRect();
      const r = st.selection[0] ? layerRect(st.selection[0], vr) : null;
      at = r ? { x: vr.left + r.x + Math.min(r.w / 2, 24), y: vr.top + r.y + Math.min(r.h / 2, 24) } : { x: vr.left + 24, y: vr.top + 24 };
      hit = st.selection[0] ?? null;
    } else {
      at = { x: pointer.x, y: pointer.y };
      // A long press (touch.ts) comes after its event was dispatched: find what's under the finger instead.
      const h = pointer.event
        ? hitFromEvent(pointer.event)
        : ((id) => (id ? { id, label: false } : null))(hitAtPoint(pointer.x, pointer.y));
      hit = h?.id ?? null;
      if (h) {
        const target = h.label ? h.id : resolveClick(h.id, st.selection);
        if (!st.selection.includes(target)) st.select(target);
      } else st.select([]); // empty canvas: the canvas menu, as for a click there
    }
    if (st.tool !== "move" && st.tool !== "hand") st.setTool("move");
    const any = useEditor.getState().selection.length > 0;
    openContextMenu(at, any ? selectionMenu({ at, hit }) : canvasMenu(at), "Canvas menu", !pointer, any ? selectionName() : null);
  };
  touchActions.current = { menu: (x, y) => openMenu({ x, y }), doubleTap: doubleClick };
  const onContextMenu = (e: ReactMouseEvent) => {
    e.preventDefault();
    // Chromium sends a contextmenu event at 0,0 for Shift+F10 when the key isn't handled first.
    openMenu(e.clientX === 0 && e.clientY === 0 ? null : { x: e.clientX, y: e.clientY, event: e.nativeEvent });
  };
  // Firefox and Safari send no contextmenu event for these keys, so handle them here (for all browsers).
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || !(e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) return;
    e.preventDefault();
    openMenu(null);
  };

  const onDragOver = (e: DragEvent) => {
    if (!canEdit()) return;
    const types = e.dataTransfer.types;
    if (types.includes(ASSET_TYPE) || [...e.dataTransfer.items].some((i) => i.kind === "file")) e.preventDefault();
  };
  const onDrop = (e: DragEvent) => {
    if (!canEdit()) return;
    const hit = hitAtPoint(e.clientX, e.clientY);
    const asset = e.dataTransfer.getData(ASSET_TYPE);
    if (asset) {
      e.preventDefault();
      return void dropAsset(JSON.parse(asset), { x: e.clientX, y: e.clientY }, hit);
    }
    const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    files.forEach((f, i) => {
      insertImageFile(f, { x: e.clientX + i * 24, y: e.clientY + i * 24, hit });
    });
  };

  return (
    <div
      ref={viewport}
      className={`${VIEWPORT} ${spaceDown ? "cursor-grab" : (TOOL_CURSOR[tool] ?? "cursor-default")}`}
      style={tool === "pen" && !spaceDown ? { cursor: PEN_CURSOR } : undefined}
      tabIndex={0}
      role="application"
      aria-roledescription="design canvas"
      aria-label="Canvas"
      aria-describedby="canvas-help"
      onContextMenu={onContextMenu}
      onKeyDown={onKeyDown}
      onFocus={(e) => e.target === e.currentTarget && lastKeyWasTab && e.currentTarget.setAttribute("data-tabbed", "")}
      onBlur={(e) => e.currentTarget.removeAttribute("data-tabbed")}
      onPointerDown={onPointerDown}
      onMouseDown={onMouseDown}
      onPointerMove={onPointerMove}
      onPointerLeave={() => {
        useEditor.getState().setHover(null);
        sendPresence(null);
      }}
      onDoubleClick={onDoubleClick}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      {/* Page-level CSS: only web fonts (tokens and frame CSS stay inside each frame's shadow root). */}
      <style>{globalFrameCss(doc, frames)}</style>
      <div
        ref={world}
        className="world absolute top-0 left-0 origin-top-left"
        style={{ transform: worldTransform(useEditor.getState().camera) }}
      >
        {frames.map((id) => (
          <FrameHost key={id} id={id} />
        ))}
        <CommentPins />
        <Variations />
        <PeerCursors />
      </div>
      <PixelGrid />
      <Overlay viewport={viewport} />
      <VectorOverlay />
      <ShapeOverlay />
      <p id="canvas-help" className="sr-only">
        Tab and Shift+Tab move between layers, Enter goes inside a layer or edits its text, Escape goes to the parent. Arrow keys nudge.
        Shift+F10 opens the layer menu. Press ? for all shortcuts.
      </p>
      <SelectionAnnouncer />
      {loaded && frames.length === 0 && <EmptyState />}
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void insertImageFile(file, pendingImage.current);
        }}
      />
    </div>
  );
}
