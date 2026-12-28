/**
 * Moving layers in the tree: where they'd land, and the move itself. With a mouse it's the browser's own drag
 * (Layers.tsx); on a phone a finger takes a row by its handle, and it comes along (`grabLayer`).
 */
import { childrenOf, framesOf, getNode, isBoard, isFrame, isFree, isInside, moveFrame, moveNodes, parentOf } from "@forma/core";
import { isContainer } from "../canvas/selection";
import { app } from "../lib/app";
import { calm } from "../lib/leaving";
import { scrollerOf } from "../lib/pull";
import { doc, LOCAL, undoManager } from "../state/doc";
import { useEditor } from "../state/store";

export type Zone = "before" | "after" | "inside";
export type Drop = { id: string; zone: Zone };

/** Where the dragged layers go when they're let go at `y` over this row; null if they can't. */
export function zoneAt(id: string, row: DOMRect, y: number, dragged: string[]): Zone | null {
  if (!dragged.length || dragged.some((d) => isInside(doc, id, d))) return null;
  const n = getNode(doc, id);
  const t = (y - row.top) / row.height;
  if (dragged.every((d) => isFrame(getNode(doc, d)))) {
    // Free layers can also go into a frame (the middle of its row).
    if (isBoard(n) && dragged.every((d) => isFree(getNode(doc, d))) && t > 0.3 && t < 0.7) return "inside";
    return isFrame(n) ? (t < 0.5 ? "before" : "after") : null;
  }
  if (isBoard(n)) return "inside";
  if (isFrame(n)) return null;
  if (isContainer(id) && t > 0.3 && t < 0.7) return "inside";
  return t < 0.5 ? "before" : "after";
}

export function moveLayers(ids: string[], { id, zone }: Drop) {
  if (!ids.length) return;
  try {
    if (zone !== "inside" && ids.every((d) => isFrame(getNode(doc, d)))) {
      const frames = framesOf(doc).toArray();
      let index = frames.indexOf(id) + (zone === "after" ? 1 : 0);
      for (const f of ids) {
        if (frames.indexOf(f) < index) index--;
        moveFrame(doc, f, index++, LOCAL);
      }
    } else if (zone === "inside") {
      moveNodes(doc, ids, id, undefined, LOCAL);
    } else {
      const parent = parentOf(getNode(doc, id)!)!;
      const order = childrenOf(getNode(doc, parent)!)!.toArray();
      moveNodes(doc, ids, parent, order.indexOf(id) + (zone === "after" ? 1 : 0), LOCAL, { insertionPoint: true });
    }
    undoManager.stopCapturing();
  } catch (err) {
    useEditor.getState().notify((err as Error).message);
  }
}

/** This close to the list's ends, it scrolls. */
const EDGE = 56;
const OUT = "cubic-bezier(0.22, 1, 0.36, 1)";

/**
 * A finger took a row by its handle: its name comes along beside the finger, so the rows it could go between stay
 * readable; the list scrolls at its ends, and let go it lands where the line is. `show`: what's being moved, and where
 * it would go.
 */
export function grabLayer(
  start: { pointerId: number; clientY: number },
  tree: HTMLElement,
  row: HTMLElement,
  handle: HTMLElement,
  ids: string[],
  show: (dragged: string[], drop: Drop | null) => void,
) {
  const list = scrollerOf(row, document.body) as HTMLElement | null;
  const { top, height } = row.getBoundingClientRect();
  const chip = document.createElement("div");
  // `layer-drag`: a test hook.
  chip.className = `layer-drag pointer-events-none fixed z-90 flex h-9 max-w-3/5 items-center gap-2 rounded-lg bg-popover px-3 text-sm whitespace-nowrap text-popover-foreground shadow-overlay${row.matches(".is-frame") ? " font-semibold" : ""}`;
  chip.setAttribute("aria-hidden", "true");
  const icon = row.querySelector(":scope > svg")?.cloneNode(true);
  const name = document.createElement("span");
  name.className = "truncate";
  name.textContent = ids.length > 1 ? `${ids.length} layers` : (row.querySelector(".layer-name")?.textContent ?? "");
  chip.append(...(icon ? [icon] : []), name);
  chip.style.right = `${innerWidth - handle.getBoundingClientRect().left + 6}px`;
  document.body.append(chip);
  chip.style.top = `${top + (height - chip.offsetHeight) / 2}px`;
  if (!calm()) chip.animate([{ opacity: 0, scale: 0.95 }, {}], { duration: 120, easing: OUT });

  let y = start.clientY;
  let drop: Drop | null = null;
  let frame = 0;
  const aim = () => {
    let at: HTMLElement | null = null;
    // The row under the finger, or the nearest at the ends of the list.
    for (const r of tree.querySelectorAll<HTMLElement>(".layer-row")) {
      const box = r.getBoundingClientRect();
      if (!at || box.top <= y) at = r;
      if (box.bottom > y) break;
    }
    const id = at?.dataset.id;
    const zone = at && id ? zoneAt(id, at.getBoundingClientRect(), y, ids) : null;
    const next = zone && id ? { id, zone } : null;
    if (next?.id === drop?.id && next?.zone === drop?.zone) return;
    drop = next;
    if (next) app?.tick();
    show(ids, next);
  };
  const scroll = () => {
    frame = requestAnimationFrame(scroll);
    if (!list) return;
    const box = list.getBoundingClientRect();
    const over = y < box.top + EDGE ? y - box.top - EDGE : y > box.bottom - EDGE ? y - box.bottom + EDGE : 0;
    if (!over) return;
    const before = list.scrollTop;
    list.scrollTop += Math.max(-EDGE, Math.min(EDGE, over)) * 0.2;
    if (list.scrollTop !== before) aim();
  };
  const move = (e: PointerEvent) => {
    if (e.pointerId !== start.pointerId) return;
    // It starts to scroll once the finger moved, not when the row was already at an end.
    if (!frame) frame = requestAnimationFrame(scroll);
    y = e.clientY;
    chip.style.transform = `translateY(${y - start.clientY}px)`;
    aim();
  };
  const end = (e: PointerEvent) => {
    if (e.pointerId !== start.pointerId) return;
    cancelAnimationFrame(frame);
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", end);
    removeEventListener("pointercancel", end);
    if (drop && e.type === "pointerup") moveLayers(ids, drop);
    show(ids, null);
    const done = () => {
      chip.remove();
      show([], null);
    };
    // Once the list has it in its new place, it goes there.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const to = tree.querySelector(`.layer-row[data-id="${CSS.escape(ids[0])}"] > svg`)?.getBoundingClientRect();
        const from = (chip.firstElementChild ?? chip).getBoundingClientRect();
        if (!to || calm() || document.hidden) return done();
        const there = `translate(${to.left - from.left}px, ${y - start.clientY + to.top - from.top}px)`;
        chip.animate([{}, { transform: there, opacity: 0.4 }], { duration: 180, easing: OUT }).finished.then(done, done);
      }),
    );
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", end);
  addEventListener("pointercancel", end);
  app?.tick();
  show(ids, null);
}
