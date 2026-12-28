/**
 * On a phone, what opens over the page stands at the bottom edge, where a thumb is: a menu, a list to pick from, a
 * popover (and dialogs, dialogs/Dialog.tsx). As wide as the screen, with a grip to pull it down by and the page
 * dimmed behind it, instead of a small box beside what opened it. Held sideways it's a column in the middle.
 *
 * Base UI still runs them (focus, keys, closing); these are the styles that place them, for a phone only.
 */
import { type ReactNode, useCallback } from "react";
import { pullDown } from "@/lib/pull";
import { cn } from "@/lib/utils";

/** On the positioner: at the bottom, whatever it worked out from the button. */
export const AT_BOTTOM =
  "phone:fixed! phone:inset-x-0! phone:top-auto! phone:bottom-0! phone:mx-auto phone:w-full! phone:max-w-120 phone:transform-none!";

/** On the popup. `translate`, not `transform`: that one is the finger's (lib/pull.ts, lib/leaving.ts). */
export const BOTTOM_BOX =
  "phone:flex phone:max-h-[calc(100dvh-var(--safe-top)-(--spacing(10)))] phone:w-full! phone:max-w-none phone:min-w-0 phone:flex-col phone:gap-0 phone:overflow-hidden phone:rounded-t-2xl phone:rounded-b-none phone:p-0 phone:text-sm " +
  "phone:scale-100! phone:animate-none! phone:opacity-100! phone:transition-[translate] phone:duration-250 phone:ease-[cubic-bezier(0.22,1,0.36,1)] phone:data-starting-style:translate-y-full phone:data-ending-style:translate-y-full phone:data-ending-style:duration-170 motion-reduce:phone:transition-none";

/** The part that scrolls, on under the system's bar. */
export const BOTTOM_LIST =
  "phone:min-h-0 phone:flex-1 phone:overflow-y-auto phone:overscroll-contain phone:px-1.5 phone:pt-0 phone:pb-[calc(var(--safe-bottom)+(--spacing(1.5)))]";

/** What dims the page behind it (`data-dim`: lib/leaving.ts knows it by that). */
export const DIM = {
  "data-dim": "",
  className:
    "fixed inset-0 z-100 bg-black/35 transition-opacity duration-200 ease-out data-ending-style:opacity-0 data-ending-style:duration-150 data-starting-style:opacity-0 motion-reduce:transition-none dark:bg-black/55",
};

/** What it's pulled down by. */
export const Grip = ({ className }: { className?: string }) => (
  <div data-grip className={cn("flex h-4 flex-none touch-none items-end justify-center", className)} aria-hidden>
    <span className="h-1 w-9 rounded-full bg-foreground/20" />
  </div>
);

/** The grip, and what this is about. */
export function BottomHead({ children }: { children?: ReactNode }) {
  return (
    <div data-grip className="flex-none touch-none" role="presentation">
      <Grip />
      {children ? <div className="flex min-h-11 items-center px-4 pt-0.5 pb-1 font-semibold">{children}</div> : <div className="h-1.5" />}
    </div>
  );
}

/** A ref for the popup: pulled down, it closes as it does with Escape. */
export const usePulled = (on: boolean) =>
  useCallback(
    (el: HTMLElement | null) => {
      if (!el || !on) return;
      const close = () =>
        (el.contains(document.activeElement) ? document.activeElement! : el).dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
        );
      return pullDown(el, close, () => el.closest("[data-side]")?.parentElement?.querySelector<HTMLElement>("[data-dim]") ?? null);
    },
    [on],
  );
