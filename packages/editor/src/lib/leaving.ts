/**
 * How things close under the phone's Back gesture (lib/back.ts). They slide out the way they came in: a full screen
 * to the side, uncovering what's behind it, and what stands at the bottom edge down. While the gesture is held they go
 * a part of that way and never more. (The Android app's own screens do the same: packages/android, ui/Leaving.kt.)
 */

/** The side of the screen the finger came from (none: a button). */
export type Edge = "left" | "right" | "none";

export type Leaving = {
  /** Show some of it: 0 is as it was, 1 as far as a held gesture takes it. */
  hint(amount: number, edge: Edge): void;
  /** Given up: back to how it was. */
  stay(): void;
  /** The rest of the way; `done` once it's off the screen. */
  leave(done: () => void): void;
};

export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** How far something as tall as this comes down. */
export const dropOf = (height: number) => Math.min(56, Math.round(height * 0.14));

const OUT = "cubic-bezier(0.22, 1, 0.36, 1)";
const REST: Keyframe = { transform: "none", opacity: 1 };

/** How one element goes: where a held gesture takes it, and where it ends up. `ms`: how long the rest of the way takes. */
type Way = { rest?: Keyframe; hint: Keyframe; gone: Keyframe; ms?: number };

/** How much of the screen's width a held gesture slides a full screen by. */
const PART = 24;
/** What it uncovers comes along from the other side, from this far. */
const BEHIND = 25;
/** With the finger; a button's goes back to where it came from. */
const sideOf = (edge: Edge) => (edge === "right" ? -1 : 1);

/** By what it is: the whole screen, something at the bottom edge, or something in the middle; or what dims the page. */
function wayOf(el: HTMLElement, edge: Edge): Way {
  if (el.hasAttribute("data-dim")) return BACKDROP;
  const r = el.getBoundingClientRect();
  const wide = r.width >= innerWidth - 1;
  if (wide && r.height >= innerHeight - 1) {
    const side = sideOf(edge);
    return {
      rest: { ...REST, borderRadius: "0px" },
      hint: { transform: `translateX(${side * PART}%)`, opacity: 1, borderRadius: "28px" },
      gone: { transform: `translateX(${side * 100}%)`, opacity: 1, borderRadius: "28px" },
      ms: 260,
    };
  }
  if (r.bottom >= innerHeight - 1)
    return { hint: { transform: `translateY(${dropOf(r.height)}px)`, opacity: 1 }, gone: { transform: "translateY(100%)", opacity: 1 } };
  return { hint: { transform: "translateY(24px)", opacity: 1 }, gone: { transform: "translateY(56px)", opacity: 0 } };
}

/** What dims the page behind a dialog. */
export const BACKDROP: Way = { hint: { opacity: 0.7 }, gone: { opacity: 0 }, rest: { opacity: 1 } };
/** What's under a full screen that slides away. */
export const UNDER = (edge: Edge): Way => ({
  rest: { transform: `translateX(${-sideOf(edge) * BEHIND}%)`, opacity: 1 },
  hint: { transform: `translateX(${-sideOf(edge) * BEHIND * (1 - PART / 100)}%)`, opacity: 1 },
  gone: REST,
  ms: 260,
});
/** A column at the right. */
export const COLUMN: Way = {
  hint: { transform: `translateX(${PART}%)`, opacity: 1 },
  gone: { transform: "translateX(105%)", opacity: 1 },
  ms: 220,
};
/** Something in a sheet that came in from the right, with nothing of its own behind it. */
export const ASIDE: Way = { hint: { transform: "translateX(24px)", opacity: 0.7 }, gone: { transform: "translateX(56px)", opacity: 0 } };

/**
 * Elements that leave together. `ways`: how each goes, where that isn't clear from what it is.
 * `closesFirst`: what closes it keeps it on screen while it's animated, so `done` doesn't have to wait.
 */
export function surface(
  elements: () => (HTMLElement | null)[],
  { ways = [], closesFirst }: { ways?: (Way | ((edge: Edge) => Way) | undefined)[]; closesFirst?: boolean } = {},
): Leaving {
  type Part = { el: HTMLElement; way: Way; now: Animation };
  let parts: Part[] | null = null;
  let shown = 0;
  /** On its way by itself: the next gesture starts anew. */
  let loose = false;

  const clear = (of = parts) => {
    for (const p of of ?? []) p.now.cancel();
    if (of === parts) parts = null;
  };
  /** From wherever they are. */
  const go = (to: (way: Way) => Keyframe, least: number) => {
    const moving = parts ?? [];
    const ms = Math.max(least, ...moving.map((p) => p.way.ms ?? 0));
    loose = true;
    for (const p of moving) {
      const { transform, opacity, borderRadius } = getComputedStyle(p.el);
      const last = p.now;
      p.now = p.el.animate([{ transform, opacity, borderRadius }, to(p.way)], { duration: ms, easing: OUT, fill: "forwards" });
      last.cancel();
    }
    // The timer is for a page that isn't drawn just then: its animations wait.
    return Promise.race([Promise.allSettled(moving.map((p) => p.now.finished)), new Promise((r) => setTimeout(r, ms + 100))]);
  };

  return {
    hint(amount, edge) {
      if (calm()) return;
      if (loose) clear();
      loose = false;
      parts ??= elements().flatMap((el, i) => {
        if (!el) return [];
        const given = ways[i];
        const way = (typeof given === "function" ? given(edge) : given) ?? wayOf(el, edge);
        // Held by the finger: a stopped animation, moved to where the gesture is.
        const now = el.animate([way.rest ?? REST, way.hint], { duration: 1000, fill: "both" });
        now.pause();
        return [{ el, way, now }];
      });
      shown = amount;
      for (const p of parts) p.now.currentTime = amount * 1000;
    },
    stay() {
      const mine = parts;
      // Android brings the gesture back to nothing before it says it was given up.
      if (!mine || shown < 0.01) return clear();
      void go((way) => way.rest ?? REST, 180).then(() => clear(mine));
    },
    leave(done) {
      const mine = parts;
      if (!mine || document.hidden) {
        done();
        return clear();
      }
      const gone = go((way) => way.gone, 170);
      if (closesFirst) done();
      void gone.then(() => {
        done();
        // Asked something else first (or kept for the next time): it's there as before.
        requestAnimationFrame(() => requestAnimationFrame(() => clear(mine)));
      });
    },
  };
}

/**
 * A dialog that stood at the bottom edge goes back down there. Whoever shows one takes it off the page instead of
 * closing it, so what slides away is a picture of it, made just before that. Nothing if it's off the screen already
 * (a finger or the Back gesture took it there).
 */
export function slideAway(el: HTMLElement | null, dim: HTMLElement | null) {
  if (!el || calm() || document.hidden || el.getBoundingClientRect().top >= innerHeight - 2) return;
  for (const [from, to] of [
    [dim, { opacity: 0 }],
    [el, { transform: "translateY(100%)" }],
  ] as const) {
    if (!from) continue;
    const now = getComputedStyle(from);
    const at = { transform: now.transform, opacity: now.opacity };
    const picture = from.cloneNode(true) as HTMLElement;
    for (const x of [picture, ...picture.querySelectorAll("[id], [role], [aria-label]")])
      for (const a of ["id", "role", "aria-label"]) x.removeAttribute(a);
    picture.classList.remove("dialog");
    picture.inert = true;
    picture.setAttribute("aria-hidden", "true");
    picture.style.animation = "none";
    document.body.append(picture);
    // A copy has neither what was typed nor where it was scrolled to.
    const was = [...from.querySelectorAll("*")];
    picture.querySelectorAll("*").forEach((x, i) => {
      if (x instanceof HTMLTextAreaElement || (x instanceof HTMLInputElement && x.type !== "file")) x.value = (was[i] as typeof x).value;
      if (was[i].scrollTop) x.scrollTop = was[i].scrollTop;
    });
    const gone = () => picture.remove();
    picture.animate([at, to], { duration: 170, easing: OUT, fill: "forwards" }).finished.then(gone, gone);
    // A page that isn't drawn just then waits with its animations.
    setTimeout(gone, 400);
  }
}
