/**
 * Vector edit mode on screen: the path, its points (selected ones filled), the handles of the
 * selected points and their neighbors, the segment under the pointer with the spot a click
 * would add a point, and the pen's next segment as you move.
 */
import { useEffect, useState } from "react";
import { getNode, nearestOnPath, segmentsOf } from "@design/core";
import { doc } from "../state/doc";
import { useEditor } from "../state/store";
import { captureFrame, key, pathOf, pendingPenHandle, penPreview, toScreen, toLocal, type VFrame } from "./vector";
import { viewportEl } from "./geometry";
import { layerTopics, useChanges } from "../state/changes";

type Pointer = { x: number; y: number; shift: boolean } | null;

export function VectorOverlay() {
  const ve = useEditor((s) => s.vectorEdit);
  const pen = useEditor((s) => s.pen);
  const tool = useEditor((s) => s.tool);
  useChanges(ve ? layerTopics([ve.id]) : []);
  useEditor((s) => s.camera);
  const [pointer, setPointer] = useState<Pointer>(null);
  const [, tick] = useState(0);

  useEffect(() => {
    if (!ve && tool !== "pen") return;
    const move = (e: PointerEvent) => setPointer({ x: e.clientX, y: e.clientY, shift: e.shiftKey });
    const key = (e: KeyboardEvent) => e.key === "Shift" && setPointer((p) => (p ? { ...p, shift: e.type === "keydown" } : p));
    window.addEventListener("pointermove", move);
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    // Layout settles a frame after a commit (the box moves): draw again then.
    const raf = requestAnimationFrame(() => tick((n) => n + 1));
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
      cancelAnimationFrame(raf);
    };
  }, [ve, tool]);

  if (!ve || !getNode(doc, ve.id)) return null;
  const f = captureFrame(ve.id);
  if (!f) return null;
  const vr = viewportEl().getBoundingClientRect();
  const toView = (p: { x: number; y: number }) => {
    const s = toScreen(f, p);
    return { x: s.x - vr.left, y: s.y - vr.top };
  };
  const path = pathOf(ve.id);
  // The pen's last point shows the out handle you dragged (it isn't in the path data yet).
  if (pen && pen.id === ve.id && path[pen.si]) {
    const last = path[pen.si].nodes[path[pen.si].nodes.length - 1];
    const out = pendingPenHandle(pen.id, pen.si);
    if (last && out) last.out = { x: last.x + out.x, y: last.y + out.y };
  }
  const sel = new Set(ve.sel);

  // Handles: of selected points, and of the points next to them (the ones shaping the same segments).
  const showHandles = new Set<string>();
  path.forEach((sp, si) => {
    sp.nodes.forEach((_, ni) => {
      if (!sel.has(key(si, ni))) return;
      showHandles.add(key(si, ni));
      const count = sp.nodes.length;
      if (ni > 0 || sp.closed) showHandles.add(key(si, (ni - 1 + count) % count));
      if (ni < count - 1 || sp.closed) showHandles.add(key(si, (ni + 1) % count));
    });
  });

  const d = path
    .map((sp) => {
      const segs = segmentsOf(sp);
      if (!sp.nodes.length) return "";
      const p0 = toView(sp.nodes[0]);
      return `M${p0.x} ${p0.y}${segs
        .map((s) => {
          const c1 = toView(s.c1),
            c2 = toView(s.c2),
            p1 = toView(s.p1);
          return `C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${p1.x} ${p1.y}`;
        })
        .join("")}${sp.closed ? "Z" : ""}`;
    })
    .join("");

  // Hover: the segment a click would add a point to (not while the pen is drawing, or over a point).
  let hover: { d: string; at: { x: number; y: number } } | null = null;
  if (pointer && tool !== "pen" && !pen) {
    const near = nearestOnPath(path, toLocal(f, pointer));
    const atScreen = near ? toView(near.at) : null;
    const overPoint = path.some((sp) =>
      sp.nodes.some((n) => {
        const s = toView(n);
        return Math.hypot(s.x - (pointer.x - vr.left), s.y - (pointer.y - vr.top)) < 7;
      }),
    );
    if (near && atScreen && !overPoint && Math.hypot(atScreen.x - (pointer.x - vr.left), atScreen.y - (pointer.y - vr.top)) <= 6) {
      const s = segmentsOf(path[near.si])[near.ni];
      const p0 = toView(s.p0),
        c1 = toView(s.c1),
        c2 = toView(s.c2),
        p1 = toView(s.p1);
      hover = { d: `M${p0.x} ${p0.y}C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${p1.x} ${p1.y}`, at: atScreen };
    }
  }

  const preview = pointer && pen ? penPreview(pointer.x, pointer.y, pointer.shift) : null;
  const previewD = preview ? previewPath(preview.f, preview.from, preview.to, toView) : null;

  return (
    <div className="vector-edit pointer-events-none absolute inset-0">
      <svg className="absolute inset-0 size-full overflow-visible" aria-hidden>
        <path d={d} className="fill-none stroke-primary stroke-[1.5px]" />
        {hover && <path d={hover.d} className="vector-hover fill-none stroke-primary stroke-[3px] opacity-60" />}
        {previewD && <path d={previewD} className="pen-preview fill-none stroke-primary stroke-[1.5px] [stroke-dasharray:4_3]" />}
        {path.map((sp, si) =>
          sp.nodes.map((n, ni) => {
            if (!showHandles.has(key(si, ni))) return null;
            const a = toView(n);
            return (["in", "out"] as const).map((side) => {
              const h = n[side];
              if (!h) return null;
              const b = toView(h);
              return <line key={`${si}:${ni}:${side}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="stroke-primary stroke-1" />;
            });
          }),
        )}
      </svg>
      {path.map((sp, si) =>
        sp.nodes.map((n, ni) => {
          if (!showHandles.has(key(si, ni))) return null;
          return (["in", "out"] as const).map((side) => {
            const h = n[side];
            if (!h) return null;
            const b = toView(h);
            return (
              <div
                key={`h${si}:${ni}:${side}`}
                data-vhandle={`${si}:${ni}:${side}`}
                className="vector-handle pointer-events-auto absolute -mt-[4px] -ml-[4px] size-2 rotate-45 cursor-move rounded-[1px] border-[1.5px] border-primary bg-white"
                style={{ left: b.x, top: b.y }}
              />
            );
          });
        }),
      )}
      {path.map((sp, si) =>
        sp.nodes.map((n, ni) => {
          const p = toView(n);
          const k = key(si, ni);
          const isFirstOfPen = !!pen && pen.si === si && ni === 0 && !sp.closed && sp.nodes.length >= 2;
          return (
            <div
              key={`n${k}`}
              data-vnode={k}
              data-selected={sel.has(k) || undefined}
              className={
                "vector-node pointer-events-auto absolute -mt-[4.5px] -ml-[4.5px] size-[9px] cursor-move border-[1.5px] border-primary " +
                (n.in || n.out ? "rounded-full " : "rounded-[2px] ") +
                (sel.has(k) ? "bg-primary" : "bg-white") +
                (isFirstOfPen && preview?.closes ? " scale-150" : "")
              }
              style={{ left: p.x, top: p.y }}
            />
          );
        }),
      )}
      {hover && (
        <div
          className="vector-add pointer-events-none absolute -mt-[3px] -ml-[3px] size-1.5 rounded-full bg-primary"
          style={{ left: hover.at.x, top: hover.at.y }}
        />
      )}
    </div>
  );
}

/** The pen's next segment: from the last point (along its handle) to the pointer. */
function previewPath(
  f: VFrame,
  from: { x: number; y: number; out?: { x: number; y: number } },
  to: { x: number; y: number },
  toView: (p: { x: number; y: number }) => { x: number; y: number },
) {
  void f;
  const a = toView(from),
    c1 = toView(from.out ?? from),
    b = toView(to);
  return `M${a.x} ${a.y}C${c1.x} ${c1.y} ${b.x} ${b.y} ${b.x} ${b.y}`;
}
