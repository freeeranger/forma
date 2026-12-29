/**
 * The phone's sheet: one surface that slides up from the bottom, over the canvas and beside nothing. The canvas
 * behind it stays live (it isn't a dialog). There's one at a time: showing something else keeps the surface and
 * changes what's in it.
 *
 * It rests at a few heights and moves between them on a spring that a finger can catch at any moment: by its top
 * row, or by its content once that's scrolled to its start. Letting go carries the finger's speed on. Pulled below
 * its lowest height it goes away. While a field in it has the keyboard, it takes all the room there is, or the
 * opposite: only the box you're writing in, with what's behind it in view.
 *
 * On a phone held sideways it's a column at the right instead.
 */
import { createContext, type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { onBack } from "@/lib/back";
import { isField, keyboardUp, onKeyboard, useKeyboard } from "@/lib/keyboard";
import { ASIDE, COLUMN, calm, dropOf, type Leaving, surface } from "@/lib/leaving";
import { KEEPS_FINGER, scrollerOf } from "@/lib/pull";
import { cn } from "@/lib/utils";

export type SheetView = {
  /** What's shown: another id is other content, and starts at its own height. */
  id: string;
  label: string;
  /**
   * The heights it rests at, as parts of the room there is; `content`: as tall as what's in it (up to half the
   * room, and more when pulled up).
   */
  rest: number[] | "content";
  /** While a field in it has the keyboard, only what's kept of it shows (`SheetKeep`), so what's behind it does too. */
  brief?: boolean;
  /** It was pulled up from that to all of it, or down to it. Without this it can't be. */
  onBrief?: (on: boolean) => void;
  /** It can also rest with only its top row showing. */
  peek?: boolean;
  /** It starts there (else at its lowest height above that). */
  peeking?: boolean;
  /** It came to rest with only its top row showing, or no longer. */
  onPeek?: (on: boolean) => void;
  /** The top row: the sheet is moved by it (as it is by anything in the body marked `data-sheet-grip`). */
  header?: ReactNode;
  body: ReactNode;
  footer?: ReactNode;
  /** The body scrolls itself and fills the sheet (the chat). As tall as its content, it's always shown whole. */
  fill?: boolean;
  onClose: () => void;
  /** Where a phone's Back goes instead of closing it: from a thread to the list. */
  onBack?: () => void;
};

/** A ref for the part of the body that shows even when nothing else does (`brief`): the box you're writing in. */
export const SheetKeep = createContext<((el: HTMLElement | null) => (() => void) | undefined) | undefined>(undefined);

/** Critically damped, settling in about a third of a second. */
const STIFFNESS = 420;
const DAMPING = 2 * Math.sqrt(STIFFNESS);
/** Faster than this (px/s), a flick goes to the next height whichever is nearer. */
const FLICK = 450;
export function Sheet({
  view,
  side,
  within,
  onHeight,
}: {
  /** What to show; null: nothing (it slides away). */
  view: SheetView | null;
  /** A column at the right, on a phone held sideways. */
  side: boolean;
  /** The canvas: it only goes further up than that, over the top bar, while you write in it. */
  within: RefObject<HTMLElement | null>;
  /** Where it's heading: how much of the canvas it will cover, in pixels. */
  onHeight?: (height: number) => void;
}) {
  // What was shown stays while it slides away.
  const [shown, setShown] = useState(view);
  if (view && view !== shown) setShown(view);
  const box = useRef<HTMLElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const kept = useRef<HTMLElement>(null);
  const keyboard = useKeyboard();
  /** Its height with only the top row showing. */
  const topRow = useRef(0);
  const live = useRef({ view, side, onHeight });
  live.current = { view, side, onHeight };

  /** The sheet as it is on screen, outside React: it changes every frame of a drag. */
  const s = useRef({
    at: 0,
    target: 0,
    speed: 0,
    raf: 0,
    /** How high the canvas is, and with what the sheet can go over while you write. */
    usual: 0,
    room: 0,
    /** A field in it has the keyboard. */
    typing: false,
    /** On its way between that and its usual heights: it grows or shrinks at the bottom edge instead of sliding over it. */
    grows: false,
    dragging: false,
    last: 0,
    id: null as string | null,
    rest: "",
  });

  /** The heights it can rest at now, lowest first, and the one it can't be shorter than (below that it slides out). */
  const heights = useCallback(() => {
    const v = live.current.view;
    const room = s.current.usual;
    if (!v || !room) return { rests: [] as number[], floor: 0, start: 0 };
    const top = head.current?.offsetHeight ?? 0;
    const safe = Number.parseFloat(getComputedStyle(box.current!).paddingBottom) || 0;
    const most = room - 8;
    let rests: number[];
    if (v.rest === "content") {
      if (v.fill) box.current!.style.setProperty("--sheet-body", `${most - top - safe}px`);
      const full = top + (content.current?.offsetHeight ?? 0) + (foot.current?.offsetHeight ?? 0) + safe;
      rests = full <= room * 0.5 || v.fill ? [full] : [Math.round(room * 0.5), Math.min(full, Math.round(room * 0.92))];
    } else rests = v.rest.map((r) => Math.round(room * r));
    if (s.current.typing) {
      const all = s.current.room - 8;
      const low = kept.current ? Math.min(all, top + kept.current.offsetHeight + safe) : 0;
      if (low && v.onBrief) return { rests: [low, all], floor: low, start: v.brief ? 0 : 1 };
      if (low && v.brief) return { rests: [low], floor: 0, start: 0 };
      return { rests: [v.rest === "content" ? Math.min(most, Math.max(...rests)) : all], floor: 0, start: 0 };
    }
    rests = [...new Set(rests.map((r) => Math.min(most, r)))];
    const floor = rests[0];
    topRow.current = top + safe;
    return v.peek ? { rests: [top + safe, ...rests], floor, start: v.peeking ? 0 : 1 } : { rests, floor, start: 0 };
  }, []);

  /** The room there is now. */
  const measure = useCallback(() => {
    s.current.room = box.current?.parentElement?.clientHeight ?? 0;
    s.current.usual = within.current?.clientHeight ?? 0;
  }, [within]);

  const draw = useCallback(
    (at: number) => {
      const el = box.current;
      if (!el) return;
      s.current.at = at;
      if (live.current.side) {
        el.style.height = "";
        el.style.transform = "";
        return;
      }
      const { floor } = heights();
      const low = Math.min((!s.current.grows && floor) || at, s.current.room);
      el.style.height = `${Math.round(Math.max(at, low))}px`;
      el.style.transform = `translateY(${Math.max(0, low - at)}px)`;
      // Down to its top row, what's under that fades out: a row cut in half looks broken.
      if (scroller.current && live.current.view?.peek) {
        const shut = topRow.current;
        const o = low > shut ? Math.min(1, Math.max(0, (at - shut) / Math.min(80, low - shut))) : 1;
        scroller.current.style.opacity = String(o);
        scroller.current.style.visibility = o ? "" : "hidden";
      }
    },
    [heights],
  );

  const move = useCallback(
    (target: number, speed = 0, then?: () => void) => {
      const st = s.current;
      st.target = target;
      st.speed = speed;
      live.current.onHeight?.(target);
      cancelAnimationFrame(st.raf);
      if (calm() || document.hidden) {
        st.grows = false;
        draw(target);
        return then?.();
      }
      st.last = performance.now();
      const step = (now: number) => {
        // Small steps, so a slow frame doesn't overshoot.
        for (let left = Math.min(64, now - st.last) / 1000; left > 0; left -= 0.004) {
          const dt = Math.min(0.004, left);
          st.speed += (-STIFFNESS * (st.at - st.target) - DAMPING * st.speed) * dt;
          st.at += st.speed * dt;
        }
        st.last = now;
        if (Math.abs(st.at - st.target) < 0.5 && Math.abs(st.speed) < 20) {
          st.raf = 0;
          st.speed = 0;
          st.grows = false;
          draw(st.target);
          return then?.();
        }
        draw(st.at);
        st.raf = requestAnimationFrame(step);
      };
      st.raf = requestAnimationFrame(step);
    },
    [draw],
  );

  const showing = view !== null;
  const id = view?.id ?? null;
  const rest = String(view?.rest);
  // Opened, changed or closed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when what's shown changes, not on every render of it
  useLayoutEffect(() => {
    const st = s.current;
    measure();
    if (!showing) {
      st.grows = false;
      st.id = null;
      st.typing = false;
      const gone = () => !live.current.view && setShown(null);
      if (side) {
        live.current.onHeight?.(0);
        gone();
      } else move(0, st.speed, gone);
      return;
    }
    if (st.id === id) {
      // The same thing, at other heights: the chat once something was said in it.
      if (st.rest === rest) return;
      st.rest = rest;
      const { rests, start } = heights();
      return move(rests[start] ?? 0);
    }
    st.id = id;
    st.rest = rest;
    st.typing = keyboardUp() && !!box.current?.contains(document.activeElement);
    if (scroller.current) scroller.current.scrollTop = 0;
    const { rests, start } = heights();
    if (st.at === 0) draw(0);
    move(rests[Math.min(start, rests.length - 1)] ?? 0);
  }, [showing, id, side, rest]);

  // The phone's Back closes it, or goes back in it.
  useEffect(() => {
    if (!showing) return;
    const st = s.current;
    /** Where it was when the finger came down. */
    let from: number | null = null;
    const down: Leaving = {
      hint(amount) {
        if (calm()) return;
        if (from === null) {
          cancelAnimationFrame(st.raf);
          st.raf = 0;
          from = st.at;
        }
        // Caught while it's still coming up, it waits there.
        const most = Math.min(from, st.target - dropOf(st.target));
        draw(Math.max(most, from - amount * dropOf(st.target)));
      },
      stay() {
        if (from !== null) move(st.target);
        from = null;
      },
      // Closing it takes it down from where it is.
      leave(done) {
        from = null;
        done();
      },
    };
    const away = surface(() => [box.current], { ways: [COLUMN] });
    const back = surface(() => [scroller.current], { ways: [ASIDE] });
    return onBack(() => {
      const { view, side } = live.current;
      if (!view) return null;
      return view.onBack ? { go: view.onBack, leaving: back } : { go: view.onClose, leaving: side ? away : down };
    });
  }, [showing, draw, move]);

  /** What tells it that something in it, or around it, got another size. */
  const sizes = useRef<ResizeObserver>(null);
  const keep = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    kept.current = el;
    sizes.current?.observe(el);
    return () => {
      sizes.current?.unobserve(el);
      kept.current = null;
    };
  }, []);

  // The room changed (the keyboard, turning the phone), or a sheet as tall as its content got other content.
  // biome-ignore lint/correctness/useExhaustiveDependencies: watches the elements of what's shown
  useEffect(() => {
    if (!shown) return;
    const st = s.current;
    const room = box.current!.parentElement!;
    let index = -1;
    const fit = () => {
      const before = st.room;
      measure();
      if (!live.current.view || st.dragging) return;
      const { rests, start } = heights();
      if (!rests.length) return;
      // It stays at the height it was (its lowest, its next…), at that height's new size.
      const near = nearest(rests, st.target);
      const next = st.typing ? start : index >= 0 && index < rests.length ? index : near;
      if (Math.abs(rests[next] - st.target) < 1 && st.room === before) return;
      if (st.room < before && st.at > st.room) draw(st.room - 8);
      // A message box that gets another line takes the sheet along at once: what's in it never leaves the screen.
      if (st.typing && st.room === before && rests[next] > st.target && rests[next] < st.room * 0.8 && !st.raf) {
        st.target = rests[next];
        live.current.onHeight?.(st.target);
        return draw(st.target);
      }
      move(rests[next]);
    };
    const ro = new ResizeObserver(() => {
      if (!st.typing && !st.dragging) index = nearest(heights().rests, st.target);
      fit();
    });
    ro.observe(room);
    if (content.current) ro.observe(content.current);
    if (kept.current) ro.observe(kept.current);
    sizes.current = ro;
    const el = box.current!;
    // Afterwards it goes back to the height it was at.
    const typing = () => {
      const on = keyboardUp() && el.contains(document.activeElement) && isField(document.activeElement);
      if (st.typing === on) return;
      st.typing = on;
      st.grows = true;
      fit();
    };
    typing();
    const off = onKeyboard(typing);
    el.addEventListener("focusin", typing);
    return () => {
      ro.disconnect();
      sizes.current = null;
      off();
      el.removeEventListener("focusin", typing);
    };
  }, [shown?.id, !!shown]);

  // Dragging. Touch events, not pointer events: the content's own scrolling has to be told not to start.
  // biome-ignore lint/correctness/useExhaustiveDependencies: listens once per element; the rest is read live
  useEffect(() => {
    const el = box.current;
    if (!el || side) return;
    const st = s.current;
    let start: { x: number; y: number; at: number; grip: boolean; list: Element | null } | null = null;
    let trail: { y: number; t: number }[] = [];

    const down = (e: TouchEvent) => {
      start = null;
      if (e.touches.length !== 1) return;
      const t = e.target as Element;
      const grip = !!head.current?.contains(t) || !!t.closest("[data-sheet-grip]");
      if (!grip && t.closest(KEEPS_FINGER)) return;
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY, at: st.at, grip, list: scrollerOf(t, el) };
      trail = [];
      // Caught mid-flight: it stops under the finger.
      if (st.raf && grip) {
        cancelAnimationFrame(st.raf);
        st.raf = 0;
        start.at = st.at;
      }
    };
    const drag = (e: TouchEvent) => {
      if (!start) return;
      const { clientX: x, clientY: y } = e.touches[0];
      if (!st.dragging) {
        const dy = y - start.y;
        if (Math.abs(dy) < 2 && Math.abs(x - start.x) < 2) return;
        const sideways = Math.abs(x - start.x) > Math.abs(dy);
        const top = Math.max(...heights().rests);
        const atStart = !start.list || start.list.scrollTop <= 0;
        const mine = !sideways && (start.grip || (dy > 0 && atStart) || (dy < 0 && st.at < top - 1 && !start.list));
        if (!mine || !e.cancelable) {
          start = null;
          return;
        }
        st.dragging = true;
        st.grows = false;
        cancelAnimationFrame(st.raf);
        st.raf = 0;
        start = { ...start, y, at: st.at };
      }
      e.preventDefault();
      const top = Math.max(...heights().rests);
      const at = start.at - (y - start.y);
      // Past its tallest it gives a little, and less the further it's pulled.
      draw(at > top ? top + (1 - 1 / ((at - top) / 120 + 1)) * 60 : Math.max(0, at));
      trail = [...trail.filter((p) => e.timeStamp - p.t < 100), { y, t: e.timeStamp }];
    };
    const up = (e: TouchEvent) => {
      if (!st.dragging) return;
      st.dragging = false;
      start = null;
      const first = trail[0];
      const last = trail[trail.length - 1];
      const rested = !last || e.timeStamp - last.t > 80;
      const speed = rested || last.t === first.t ? 0 : (-(last.y - first.y) / (last.t - first.t)) * 1000;
      const { rests } = heights();
      const stops = [0, ...rests];
      const next =
        speed > FLICK
          ? (stops.find((h) => h > st.at) ?? stops[stops.length - 1])
          : speed < -FLICK
            ? (stops.findLast((h) => h < st.at) ?? 0)
            : stops[nearest(stops, st.at + speed * 0.12)];
      const v = live.current.view;
      if (next === 0) {
        (document.activeElement as HTMLElement | null)?.blur?.();
        s.current.speed = speed;
        v?.onClose();
        return;
      }
      if (v?.peek) v.onPeek?.(next === rests[0]);
      if (st.typing && rests.length > 1) v?.onBrief?.(next === rests[0]);
      move(next, speed);
    };
    el.addEventListener("touchstart", down, { passive: true });
    el.addEventListener("touchmove", drag, { passive: false });
    el.addEventListener("touchend", up);
    el.addEventListener("touchcancel", up);
    return () => {
      st.dragging = false;
      el.removeEventListener("touchstart", down);
      el.removeEventListener("touchmove", drag);
      el.removeEventListener("touchend", up);
      el.removeEventListener("touchcancel", up);
    };
  }, [!!shown, side]);

  useEffect(() => () => cancelAnimationFrame(s.current.raf), []);

  /** The grip as a button: the next height up, or back to the lowest. */
  const toggle = () => {
    const { rests } = heights();
    const v = live.current.view;
    if (!v || !rests.length) return;
    const now = nearest(rests, s.current.target);
    const next = now < rests.length - 1 ? now + 1 : 0;
    if (v.peek) v.onPeek?.(next === 0 && rests.length > 1);
    if (s.current.typing && rests.length > 1) v.onBrief?.(next === 0);
    move(rests[next]);
  };

  if (!shown) return null;
  const v = view ?? shown;
  /** Its body fills it, but it's only as tall as that. */
  const fits = v.fill && v.rest === "content" && !side;
  return (
    <section
      ref={box}
      // `sheet`: a test hook. It starts below the edge; `draw` places it.
      className={cn(
        "sheet pointer-events-auto absolute flex flex-col overflow-hidden bg-background text-xs shadow-overlay",
        side
          ? "right-0 bottom-0 w-[min(24rem,52%)] pr-(--safe-right) animate-in duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] slide-in-from-right motion-reduce:animate-none"
          : "inset-x-0 bottom-0 rounded-t-2xl pb-(--safe-bottom) will-change-transform",
        // Never shorter than what doesn't scroll in it: a message box that grows.
        v.fill && !side && !fits && "min-h-min",
        side && (keyboard ? "top-0" : "top-(--bar)"),
        !view && "pointer-events-none",
      )}
      style={side ? undefined : { transform: "translateY(100%)" }}
      aria-label={v.label}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.stopPropagation();
        v.onClose();
      }}
    >
      <div ref={head} className="sheet-head flex-none touch-none">
        {!side && (
          <button
            type="button"
            className="group/grip relative flex h-4 w-full items-end justify-center outline-none before:absolute before:inset-x-0 before:-top-1 before:-bottom-1"
            aria-label="Change the height"
            // The keyboard stays: the field in it keeps its focus.
            onMouseDown={(e) => s.current.typing && e.preventDefault()}
            onClick={toggle}
          >
            <span className="h-1 w-9 rounded-full bg-foreground/20 transition-colors group-active/grip:bg-foreground/40 group-focus-visible/grip:bg-ring" />
          </button>
        )}
        {v.header}
      </div>
      {v.fill ? (
        // From the bottom up: the box you're writing in stays where it is, whatever comes and goes above it.
        <div key={v.id} className="flex min-h-0 flex-1 flex-col justify-end overflow-hidden animate-in fade-in-0 duration-150">
          <div ref={content} className={cn("flex flex-col", fits ? "max-h-(--sheet-body) flex-none" : "min-h-0 flex-1")}>
            <SheetKeep value={keep}>{v.body}</SheetKeep>
          </div>
        </div>
      ) : (
        <div ref={scroller} key={v.id} className="min-h-0 flex-1 overflow-y-auto overscroll-contain animate-in fade-in-0 duration-150">
          <div ref={content}>{v.body}</div>
        </div>
      )}
      {v.footer && (
        <div ref={foot} className="flex-none">
          {v.footer}
        </div>
      )}
    </section>
  );
}

const nearest = (list: number[], to: number) => list.reduce((best, v, i) => (Math.abs(v - to) < Math.abs(list[best] - to) ? i : best), 0);
