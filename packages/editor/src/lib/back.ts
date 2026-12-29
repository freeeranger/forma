/**
 * The phone's Back button and gesture, in the Android app. What's open says what Back does to it (`onBack`): the
 * latest goes first, and a menu before all of them.
 *
 * While the gesture is held the app says how far it is, and what would close shows a little of its closing
 * (lib/leaving.ts). Let go, it goes on from there; given up, it's as it was.
 */
import { flushSync } from "react-dom";
import { closeMenu, openMenus } from "../ui/Menu";
import { app } from "./app";
import { type Edge, type Leaving, surface } from "./leaving";

export type Back = {
  go: () => void;
  /** How it leaves; null: there's nothing to see of it. */
  leaving?: Leaving | null;
  /** A full screen: without a gesture it slides out as well (what's smaller has its own way to close). */
  slides?: boolean;
};

const w = window as unknown as { formaBack?: () => boolean };

const steps: (() => Back | null)[] = [];
/** What Back does while this is there (null: nothing, right now). `last`: only when nothing else has an answer. */
export function onBack(step: () => Back | null, last = false) {
  if (last) steps.unshift(step);
  else steps.push(step);
  tell();
  return () => {
    steps.splice(steps.indexOf(step), 1);
    tell();
  };
}

/** Each menu's own, so that the one the gesture began on is known again when it ends. */
const menus = new WeakMap<Element, Leaving>();
function menu(): Back | null {
  const [first] = openMenus();
  if (!first) return null;
  let leaving = menus.get(first);
  if (!leaving) {
    // It closes at once and stays on screen until its animation is over (Base UI waits for that).
    leaving = surface(() => [...openMenus(), ...document.querySelectorAll<HTMLElement>("[data-dim][data-open]")], { closesFirst: true });
    menus.set(first, leaving);
  }
  return { go: closeMenu, leaving };
}

function next(): Back | null {
  const open = menu();
  if (open) return open;
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i]();
    if (step) return step;
  }
  return null;
}

/** At once, so that what comes next in `steps` is right for another Back that's already here. */
const go = (step: Back) => flushSync(step.go);

/** What the gesture began on. */
let held: Back | null = null;
/** Closes what's still on its way out. */
let end: (() => void) | null = null;

/** Close under the finger at first, and less and less of it after that. */
const eased = (progress: number) => 1 - (1 - Math.min(1, Math.max(0, progress))) ** 3;

app?.on("back", ({ phase, progress = 0, edge = "none" }) => {
  if (phase === "start") {
    end?.();
    held?.leaving?.stay();
    held = next();
    // On a design the app moves the page itself, if there's nothing in it to close.
    app?.back(held !== null);
  } else if (phase === "move") held?.leaving?.hint(eased(progress), edge as Edge);
  else {
    held?.leaving?.stay();
    held = null;
  }
});

/** Back, for good: the end of the gesture, the button, or the arrow at the top of a screen. False: there's nothing here to go back from. */
export function goBack() {
  end?.();
  let from = held?.leaving;
  held = null;
  const step = next();
  if (from && from !== step?.leaving) from.stay();
  if (!step) return false;
  if (step.slides && step.leaving && from !== step.leaving) {
    from = step.leaving;
    from.hint(0, "none");
  }
  if (!from || from !== step.leaving) go(step);
  else {
    let over = false;
    const done = () => {
      if (over) return;
      over = true;
      if (end === done) end = null;
      go(step);
    };
    end = done;
    from.leave(done);
  }
  return true;
}
w.formaBack = goBack;

let watching = false;
let told: boolean | null = null;
let queued = false;
function tell() {
  if (!watching || queued) return;
  queued = true;
  queueMicrotask(() => {
    queued = false;
    if (!watching) return;
    const now = next() !== null;
    if (now !== told) app?.back(now);
    told = now;
  });
}

/**
 * For the page Back leaves the app from: keeps the app told whether there's something to go back from here. When
 * there isn't, Back is Android's, which shows what's behind the app during the gesture.
 */
export function tellBack() {
  if (!app) return;
  watching = true;
  // Menus aren't in `steps`: they come, open and go in the document.
  const seen = new MutationObserver(tell);
  seen.observe(document.body, { subtree: true, childList: true, attributeFilter: ["data-open"] });
  tell();
  return () => {
    watching = false;
    told = null;
    seen.disconnect();
  };
}
