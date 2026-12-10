import { useEffect, useRef, useState, type DragEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { framesOf, getNode, globalFrameCss, isFrame } from "@design/core";
import { insertImageFile, zoomToFit } from "../commands";
import { doc } from "../doc";
import { EmptyState } from "../panels/EmptyState";
import { isTyping, useEditor } from "../state";
import { FrameHost } from "./FrameHost";
import { createTextAt, startDrawShape, startMarquee, startMove, startPan, startResize, type Handle } from "./gestures";
import { Overlay } from "./Overlay";
import { elementFor, frameHosts } from "./renderer";
import { deeper, hitAtPoint, hitFromEvent, isTextEditable, resolveClick } from "./selection";
import { startTextEdit, stopTextEdit } from "./textEdit";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function Canvas() {
  const viewport = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const pendingImage = useRef<{ x: number; y: number; hit: string | null } | null>(null);
  const camera = useEditor((s) => s.camera);
  const loaded = useEditor((s) => s.loaded);
  const tokens = useEditor((s) => s.tokens);
  const tool = useEditor((s) => s.tool);
  useEditor((s) => s.version);
  const [spaceDown, setSpaceDown] = useState(false);
  const fitted = useRef(false);
  const frames = framesOf(doc).toArray();

  // Scroll pans; pinch or Ctrl/Cmd+scroll zooms around the cursor.
  useEffect(() => {
    const el = viewport.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { camera, setCamera } = useEditor.getState();
      const unit = e.deltaMode === 1 ? 16 : 1;
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        const px = e.clientX - r.left;
        const py = e.clientY - r.top;
        const zoom = clamp(camera.zoom * Math.exp(-e.deltaY * unit * 0.01), 0.02, 16);
        const k = zoom / camera.zoom;
        setCamera({ zoom, x: px - (px - camera.x) * k, y: py - (py - camera.y) * k });
      } else {
        const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
        const dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY;
        setCamera({ ...camera, x: camera.x - dx * unit, y: camera.y - dy * unit });
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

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

  // Fit everything into view the first time a design with frames loads.
  useEffect(() => {
    if (!loaded || fitted.current || frames.length === 0) return;
    fitted.current = true;
    requestAnimationFrame(() => zoomToFit());
  }, [loaded, frames.length]);

  const onPointerDown = (e: ReactPointerEvent) => {
    const st = useEditor.getState();
    if (e.button === 1 || (e.button === 0 && (spaceDown || st.tool === "hand"))) return startPan(e);
    if (e.button !== 0) return;

    if (st.editing) {
      const editingEl = elementFor(st.editing);
      if (editingEl && e.nativeEvent.composedPath().includes(editingEl)) return; // clicks inside the text being edited
      stopTextEdit();
    }
    (document.activeElement as HTMLElement | null)?.blur?.(); // leave panel inputs so shortcuts work
    window.getSelection()?.removeAllRanges(); // a leftover text selection would hijack the drag

    const handle = (e.target as Element).closest?.("[data-handle]")?.getAttribute("data-handle") as Handle | null;
    if (handle && st.selection.length === 1) return startResize(e, st.selection[0], handle);

    const hit = hitFromEvent(e.nativeEvent);
    const hitId = hit?.id ?? null;
    if (st.tool === "frame" || st.tool === "rect") return startDrawShape(e, st.tool, hitId);
    if (st.tool === "text") return createTextAt(e, hitId);
    if (st.tool === "image") {
      pendingImage.current = { x: e.clientX, y: e.clientY, hit: hitId };
      fileInput.current?.click();
      st.setTool("move");
      return;
    }

    if (!hit) {
      if (!e.shiftKey) st.select([]);
      return startMarquee(e, null, e.shiftKey);
    }
    const target = hit.label ? hit.id : e.metaKey || e.ctrlKey ? hit.id : resolveClick(hit.id, st.selection);
    // Dragging on a frame's empty background selects layers inside it.
    if (!hit.label && target === hit.id && isFrame(getNode(doc, target)) && !st.selection.includes(target) && !e.shiftKey) {
      return startMarquee(e, target, false);
    }
    if (e.shiftKey) {
      const has = st.selection.includes(target);
      st.select(has ? st.selection.filter((s) => s !== target) : [...st.selection, target]);
      return;
    }
    if (!st.selection.includes(target)) st.select(target);
    startMove(e, useEditor.getState().selection);
  };

  const onDoubleClick = (e: ReactMouseEvent) => {
    const hit = hitFromEvent(e.nativeEvent);
    if (!hit || hit.label) return;
    const st = useEditor.getState();
    const next = deeper(hit.id, st.selection);
    if (isTextEditable(next)) startTextEdit(next);
    else st.select(next);
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    if (e.buttons) return;
    const st = useEditor.getState();
    const hit = hitFromEvent(e.nativeEvent);
    st.setHover(!hit ? null : hit.label || e.metaKey || e.ctrlKey ? hit.id : resolveClick(hit.id, st.selection));
  };

  const onDragOver = (e: DragEvent) => {
    if ([...e.dataTransfer.items].some((i) => i.kind === "file")) e.preventDefault();
  };
  const onDrop = (e: DragEvent) => {
    const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    const hit = hitAtPoint(e.clientX, e.clientY, frameHosts());
    files.forEach((f, i) => insertImageFile(f, { x: e.clientX + i * 24, y: e.clientY + i * 24, hit }));
  };

  return (
    <div
      ref={viewport}
      className={`viewport tool-${tool}` + (spaceDown ? " is-hand" : "")}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerLeave={() => useEditor.getState().setHover(null)}
      onDoubleClick={onDoubleClick}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      {/* Page-level CSS: design tokens + web fonts used by frames. */}
      <style>{`${globalFrameCss(doc, frames)}\n${tokens}`}</style>
      <div className="world" style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})` }}>
        {frames.map((id) => (
          <FrameHost key={id} id={id} />
        ))}
      </div>
      <Overlay viewport={viewport} />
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
