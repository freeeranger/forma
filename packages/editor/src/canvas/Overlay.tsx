import { useEffect, useState, type RefObject } from "react";
import { useEditor, useOverlay, type Guide, type Rect } from "../state";
import { rectOf, unionRect } from "./geometry";
import { elementFor } from "./renderer";
import { HANDLES } from "./gestures";

type Measured = {
  boxes: Rect[];
  single: (Rect & { dw: number; dh: number }) | null;
  union: Rect | null;
  hover: Rect | null;
  drop: Rect | null;
  measure: Guide[];
};
const EMPTY: Measured = { boxes: [], single: null, union: null, hover: null, drop: null, measure: [] };

/** Distances between two rects (Alt + hover), Figma-style. */
function measureLines(a: Rect, b: Rect, scale: number): Guide[] {
  const out: Guide[] = [];
  const label = (d: number) => String(Math.round(d / scale));
  const inside = b.x <= a.x && b.y <= a.y && b.x + b.w >= a.x + a.w && b.y + b.h >= a.y + a.h;
  const cx = a.x + a.w / 2;
  const cy = a.y + a.h / 2;
  if (inside) {
    if (a.y > b.y) out.push({ x1: cx, y1: b.y, x2: cx, y2: a.y, label: label(a.y - b.y) });
    if (b.y + b.h > a.y + a.h) out.push({ x1: cx, y1: a.y + a.h, x2: cx, y2: b.y + b.h, label: label(b.y + b.h - a.y - a.h) });
    if (a.x > b.x) out.push({ x1: b.x, y1: cy, x2: a.x, y2: cy, label: label(a.x - b.x) });
    if (b.x + b.w > a.x + a.w) out.push({ x1: a.x + a.w, y1: cy, x2: b.x + b.w, y2: cy, label: label(b.x + b.w - a.x - a.w) });
    return out;
  }
  const midY = Math.max(a.y, b.y) < Math.min(a.y + a.h, b.y + b.h) ? (Math.max(a.y, b.y) + Math.min(a.y + a.h, b.y + b.h)) / 2 : cy;
  const midX = Math.max(a.x, b.x) < Math.min(a.x + a.w, b.x + b.w) ? (Math.max(a.x, b.x) + Math.min(a.x + a.w, b.x + b.w)) / 2 : cx;
  if (a.x + a.w <= b.x) out.push({ x1: a.x + a.w, y1: midY, x2: b.x, y2: midY, label: label(b.x - a.x - a.w) });
  if (b.x + b.w <= a.x) out.push({ x1: b.x + b.w, y1: midY, x2: a.x, y2: midY, label: label(a.x - b.x - b.w) });
  if (a.y + a.h <= b.y) out.push({ x1: midX, y1: a.y + a.h, x2: midX, y2: b.y, label: label(b.y - a.y - a.h) });
  if (b.y + b.h <= a.y) out.push({ x1: midX, y1: b.y + b.h, x2: midX, y2: a.y, label: label(a.y - b.y - b.h) });
  return out;
}

function Line({ g, className }: { g: Guide; className: string }) {
  const horizontal = g.y1 === g.y2;
  const style = horizontal
    ? { left: Math.min(g.x1, g.x2), top: g.y1, width: Math.abs(g.x2 - g.x1) }
    : { left: g.x1, top: Math.min(g.y1, g.y2), height: Math.abs(g.y2 - g.y1) };
  return (
    <div className={`${className} ${horizontal ? "is-h" : "is-v"}`} style={style}>
      {g.label && <span className="guide-label">{g.label}</span>}
    </div>
  );
}

/**
 * Everything drawn above the canvas in screen space: selection, hover,
 * resize handles, snapping guides, drop indicator, marquee, Alt-measurement.
 * Rects are read from the live DOM every frame, so they follow any change.
 */
export function Overlay({ viewport }: { viewport: RefObject<HTMLDivElement | null> }) {
  const [m, setM] = useState<Measured>(EMPTY);
  const [alt, setAlt] = useState(false);
  const { guides, insertion, marquee, draft } = useOverlay();
  const editing = useEditor((s) => s.editing);

  useEffect(() => {
    const down = (e: KeyboardEvent) => e.key === "Alt" && setAlt(true);
    const up = (e: KeyboardEvent) => e.key === "Alt" && setAlt(false);
    const blur = () => setAlt(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  useEffect(() => {
    let raf = 0;
    let last = "";
    const tick = () => {
      const vp = viewport.current;
      if (vp) {
        const vr = vp.getBoundingClientRect();
        const { selection, hover, camera } = useEditor.getState();
        const { dropTarget } = useOverlay.getState();
        const rect = (id: string | null) => {
          const el = id ? elementFor(id) : null;
          return el && el.isConnected ? rectOf(el, vr) : null;
        };
        const boxes = selection.map(rect).filter((r): r is Rect => !!r);
        const el = selection.length === 1 ? elementFor(selection[0]) : null;
        const single = el && boxes[0] ? { ...boxes[0], dw: el.offsetWidth, dh: el.offsetHeight } : null;
        const union = selection.length > 1 ? unionRect(boxes) : null;
        const hoverRect = hover && !selection.includes(hover) ? rect(hover) : null;
        const measure = alt && single && hoverRect ? measureLines(single, hoverRect, camera.zoom) : [];
        const next: Measured = { boxes, single, union, hover: hoverRect, drop: rect(dropTarget), measure };
        const key = JSON.stringify(next);
        if (key !== last) {
          last = key;
          setM(next);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [viewport, alt]);

  const box = (r: Rect) => ({ left: r.x, top: r.y, width: r.w, height: r.h });
  const sizeOf = m.single ?? (m.union ? { ...m.union, dw: m.union.w / useEditor.getState().camera.zoom, dh: m.union.h / useEditor.getState().camera.zoom } : null);

  return (
    <div className="overlay">
      {m.hover && <div className="hover-box" style={box(m.hover)} />}
      {m.drop && <div className="drop-box" style={box(m.drop)} />}
      {m.boxes.map((r, i) => (
        <div key={i} className={"selection-box" + (m.union ? " is-member" : "")} style={box(r)} />
      ))}
      {m.union && <div className="selection-box" style={box(m.union)} />}
      {m.single && !editing && (
        <div className="handles" style={box(m.single)}>
          {HANDLES.map((h) => (
            <div key={h} className={`handle handle-${h}`} data-handle={h} />
          ))}
        </div>
      )}
      {sizeOf && !editing && (
        <div className="size-label" style={{ left: sizeOf.x + sizeOf.w / 2, top: sizeOf.y + sizeOf.h }}>
          {Math.round(sizeOf.dw)} × {Math.round(sizeOf.dh)}
        </div>
      )}
      {guides.map((g, i) => <Line key={i} g={g} className="guide" />)}
      {m.measure.map((g, i) => <Line key={`m${i}`} g={g} className="measure" />)}
      {insertion && <div className="insertion" style={box(insertion)} />}
      {marquee && <div className="marquee" style={box(marquee)} />}
      {draft && <div className="draft" style={box(draft)} />}
    </div>
  );
}
