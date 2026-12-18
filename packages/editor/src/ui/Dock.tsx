/**
 * Side panels sit in docks that can be resized by dragging their inner edge
 * (or with the arrow keys on it; double-click or Enter resets the width).
 * Widths are remembered per browser through the editor's `panels` state.
 * However wide they're set, docks shrink toward their minimum widths so the
 * canvas keeps MIN_CANVAS: the right panel and the chat stay usable side by side.
 * With larger interface text (Settings › Appearance) every dock is wider by as much, so its labels
 * still fit: widths are kept as they'd be at the default size.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { PANEL_DEFAULTS, PANEL_LIMITS, setPanels, useEditor, type Panels } from "../state/store";
import { textScale, useFonts } from "@/lib/fonts";

type Which = "left" | "right" | "chat";
const KEY = { left: "leftWidth", right: "rightWidth", chat: "chatWidth" } as const;
const NAME = { left: "left panel", right: "right panel", chat: "AI chat" };
/** The canvas never gets narrower than this because of a dock (when the docks' minimums allow). */
export const MIN_CANVAS = 360;
/** The collapsed left panel (panels/LeftPanel.tsx `LeftRail`). */
export const RAIL_WIDTH = 44;

export const clampToLimits = (which: Which, w: number) => Math.max(PANEL_LIMITS[which][0], Math.min(PANEL_LIMITS[which][1], w));

type Layout = { panels: Panels; commentsOpen: boolean; chatOpen: boolean };

/** Each dock's width on screen (0 when closed): as set, but all shrunk alike toward their minimums when the canvas would get too narrow. */
export function dockWidths({ panels: p, commentsOpen, chatOpen }: Layout, windowWidth: number, k = textScale()): Record<Which, number> {
  const open: Record<Which, boolean> = { left: p.left && !p.leftRail, right: p.right || commentsOpen, chat: chatOpen };
  const out: Record<Which, number> = { left: 0, right: 0, chat: 0 };
  const docks = (["left", "right", "chat"] as const).filter((w) => open[w]);
  const min = (w: Which) => Math.round(PANEL_LIMITS[w][0] * k);
  for (const w of docks) out[w] = Math.round(clampToLimits(w, p[KEY[w]]) * k);
  const room = windowWidth - MIN_CANVAS - (p.left && p.leftRail ? RAIL_WIDTH : 0);
  const total = docks.reduce((n, w) => n + out[w], 0);
  const slack = docks.reduce((n, w) => n + out[w] - min(w), 0);
  if (total > room && slack > 0) {
    const shrink = Math.min(1, (total - room) / slack);
    for (const w of docks) out[w] = Math.round(out[w] - (out[w] - min(w)) * shrink);
  }
  return out;
}

/** The window's width, kept current (docks re-fit when it changes). */
function useWindowWidth() {
  const [w, setW] = useState(innerWidth);
  useEffect(() => {
    const on = () => setW(innerWidth);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return w;
}

export function Dock({ which, children }: { which: Which; children: ReactNode }) {
  const windowWidth = useWindowWidth();
  const k = useFonts(textScale);
  const width = useEditor((s) => dockWidths(s, windowWidth, k)[which]);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ x: number; w: number } | null>(null);
  // The left dock grows to the right; the others grow to the left.
  const sign = which === "left" ? 1 : -1;
  /** Set the width on screen (`stored`: as kept, at the default text size). */
  const set = (w: number, stored = false) => {
    // As wide as asked, within the limits and without pushing the canvas under MIN_CANVAS.
    const s = useEditor.getState();
    const all = dockWidths(s, innerWidth, k);
    const others = (Object.keys(all) as Which[]).reduce((n, d) => (d === which ? n : n + all[d]), 0);
    const rail = s.panels.left && s.panels.leftRail ? RAIL_WIDTH : 0;
    const max = Math.max(PANEL_LIMITS[which][0], (innerWidth - MIN_CANVAS - rail - others) / k);
    setPanels({ [KEY[which]]: Math.round(Math.min(clampToLimits(which, stored ? w : w / k), max)) });
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, w: width };
    setDragging(true);
    document.body.classList.add("is-resizing");
  };
  const onPointerMove = (e: PointerEvent) => {
    if (drag.current) set(drag.current.w + (e.clientX - drag.current.x) * sign);
  };
  const end = () => {
    drag.current = null;
    setDragging(false);
    document.body.classList.remove("is-resizing");
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 48 : 16;
    if (e.key === "ArrowLeft") set(width - step * sign);
    else if (e.key === "ArrowRight") set(width + step * sign);
    else if (e.key === "Enter" || e.key === "Home") set(PANEL_DEFAULTS[KEY[which]], true);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    // A named section (a landmark), so the resize handle sits inside one too. `dock-<which>`: test hooks.
    <section
      className={cn(
        `dock-${which}`,
        "relative flex min-w-0 flex-none [&>:not([role=separator])]:w-auto [&>:not([role=separator])]:min-w-0 [&>:not([role=separator])]:flex-1",
      )}
      aria-label={NAME[which][0].toUpperCase() + NAME[which].slice(1)}
      style={{ width }}
    >
      {children}
      <div
        className={cn(
          // An 8px grip over the panel's border; a 2px accent line shows on hover, focus and while dragging.
          "group absolute inset-y-0 z-25 w-2 cursor-col-resize touch-none outline-none",
          which === "left" ? "-right-1" : "-left-1",
        )}
        role="separator"
        aria-orientation="vertical"
        aria-label={`Resize ${NAME[which]}`}
        aria-valuenow={width}
        aria-valuemin={Math.round(PANEL_LIMITS[which][0] * k)}
        aria-valuemax={Math.round(PANEL_LIMITS[which][1] * k)}
        tabIndex={0}
        title="Drag to resize. Double-click to reset."
        data-dragging={dragging || undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
        onDoubleClick={() => set(PANEL_DEFAULTS[KEY[which]], true)}
        onKeyDown={onKeyDown}
      >
        <span
          className="absolute inset-y-0 left-[3px] w-0.5 bg-transparent transition-colors duration-100 group-hover:bg-primary group-focus-visible:bg-primary group-data-dragging:bg-primary motion-reduce:transition-none"
          aria-hidden
        />
      </div>
    </section>
  );
}
