/**
 * Side panels sit in docks that can be resized by dragging their inner edge
 * (or with the arrow keys on it; double-click or Enter resets the width).
 * Widths are remembered per browser through the editor's `panels` state.
 */
import { useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { PANEL_DEFAULTS, PANEL_LIMITS, setPanels, useEditor } from "../state";

type Which = "left" | "right" | "chat";
const KEY = { left: "leftWidth", right: "rightWidth", chat: "chatWidth" } as const;
const NAME = { left: "left panel", right: "right panel", chat: "AI chat" };

const clampWidth = (which: Which, w: number) => {
  const [lo, hi] = PANEL_LIMITS[which];
  // Never squeeze the canvas below ~320px, however wide the panels are dragged.
  return Math.round(Math.max(lo, Math.min(hi, w, innerWidth - 320)));
};

export function Dock({ which, children }: { which: Which; children: ReactNode }) {
  const width = useEditor((s) => s.panels[KEY[which]]);
  const drag = useRef<{ x: number; w: number } | null>(null);
  // The left dock grows to the right; the others grow to the left.
  const sign = which === "left" ? 1 : -1;
  const set = (w: number) => setPanels({ [KEY[which]]: clampWidth(which, w) });

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, w: width };
    document.body.classList.add("is-resizing");
  };
  const onPointerMove = (e: PointerEvent) => {
    if (drag.current) set(drag.current.w + (e.clientX - drag.current.x) * sign);
  };
  const end = () => {
    drag.current = null;
    document.body.classList.remove("is-resizing");
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 48 : 16;
    if (e.key === "ArrowLeft") set(width - step * sign);
    else if (e.key === "ArrowRight") set(width + step * sign);
    else if (e.key === "Enter" || e.key === "Home") set(PANEL_DEFAULTS[KEY[which]]);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    // A named section (a landmark), so the resize handle sits inside one too.
    <section className={`dock dock-${which}`} aria-label={NAME[which][0].toUpperCase() + NAME[which].slice(1)} style={{ width: clampWidth(which, width) }}>
      {children}
      <div
        className="dock-handle"
        role="separator"
        aria-orientation="vertical"
        aria-label={`Resize ${NAME[which]}`}
        aria-valuenow={width}
        aria-valuemin={PANEL_LIMITS[which][0]}
        aria-valuemax={PANEL_LIMITS[which][1]}
        tabIndex={0}
        title="Drag to resize. Double-click to reset."
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
        onDoubleClick={() => set(PANEL_DEFAULTS[KEY[which]])}
        onKeyDown={onKeyDown}
      />
    </section>
  );
}
