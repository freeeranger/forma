/**
 * A modal dialog (Base UI Dialog): Escape, the close button or a click on the
 * backdrop closes it; focus starts inside, stays inside and returns afterwards.
 * Also the small pieces dialogs share (fields, section titles, the button row),
 * so every dialog lays out its content the same way.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Dialog as Base } from "@base-ui/react/dialog";
import { X } from "@/ui/icons";
import { app } from "@/lib/app";
import { onBack } from "@/lib/back";
import { BACKDROP, slideAway, surface, UNDER } from "@/lib/leaving";
import { isPhone, usePhoneLayout } from "@/lib/phone";
import { pullDown } from "@/lib/pull";
import { cn } from "@/lib/utils";
import { Grip } from "@/ui/bottom";
import { Button } from "@/ui/button";

/** Open modals, innermost last: Escape and backdrop clicks close only the top one. */
const stack: object[] = [];
/** Is a modal dialog open? (Editor shortcuts stay off while one is.) */
export const modalOpen = () => stack.length > 0;

/**
 * Where focus goes when the dialog closes: what had it before, except for a menu item, which
 * goes away with its menu: then the button that opened the menu (through any submenus).
 */
function returnTarget() {
  let el = document.activeElement as HTMLElement | null;
  for (let menu = el?.closest<HTMLElement>("[role=menu]"); menu; menu = el?.closest<HTMLElement>("[role=menu]")) {
    const opener =
      (menu.id && document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(menu.id)}"]`)) ||
      document.querySelector<HTMLElement>("[aria-haspopup=menu][aria-expanded=true]:not([role=menu] *)");
    if (!opener || opener === el) break;
    el = opener;
  }
  return el;
}

/**
 * On a phone held upright: from the bottom edge, as the sheets are, above the keyboard when that's open. Pulled down
 * it closes, and it goes the way it came.
 */
const FROM_BOTTOM =
  "phone-tall:top-auto phone-tall:bottom-0 phone-tall:left-0 phone-tall:w-full phone-tall:max-h-[calc(100dvh-var(--safe-top)-1rem)] phone-tall:translate-none phone-tall:rounded-t-2xl phone-tall:rounded-b-none phone-tall:pb-(--safe-bottom) phone-tall:duration-250 phone-tall:ease-[cubic-bezier(0.22,1,0.36,1)] phone-tall:data-open:zoom-in-100 phone-tall:data-open:slide-in-from-bottom";

/** On a phone the whole screen is another place: it comes in from the right, and goes back there. */
const FROM_RIGHT =
  "phone:duration-300 phone:ease-[cubic-bezier(0.22,1,0.36,1)] phone:data-open:fade-in-100 phone:data-open:zoom-in-100 phone:data-open:slide-in-from-right";

/**
 * Android's web view often tells TalkBack nothing about a screen that slid in, until its layout changes. So it changes
 * by a pixel for a moment: when the slide ends, and twice more in case that was too early. The same for a page that
 * slides in over the first one (Settings).
 */
function readOut(box: HTMLElement) {
  let timers: number[] = [];
  const nudge = () => {
    box.style.paddingRight = "1px";
    requestAnimationFrame(() => requestAnimationFrame(() => box.style.removeProperty("padding-right")));
  };
  const arrived = (e: AnimationEvent) => {
    if ((e.target as HTMLElement).offsetWidth < box.clientWidth) return;
    timers.forEach(clearTimeout);
    timers = [0, 400, 1200].map((ms) => window.setTimeout(nudge, ms));
  };
  box.addEventListener("animationend", arrived);
  return () => {
    box.removeEventListener("animationend", arrived);
    timers.forEach(clearTimeout);
  };
}

const POPUP = {
  default: "top-1/2 left-1/2 w-[min(480px,calc(100vw-2rem))] max-h-[calc(100dvh-2rem)] -translate-1/2 rounded-xl shadow-overlay",
  wide: "top-1/2 left-1/2 w-[min(760px,calc(100vw-2rem))] max-h-[calc(100dvh-2rem)] -translate-1/2 rounded-xl shadow-overlay",
  // Near the top, so the results grow downwards without the input jumping.
  palette: "top-[12vh] left-1/2 w-[min(560px,calc(100vw-2rem))] max-h-[calc(88vh-1rem)] -translate-x-1/2 rounded-xl shadow-overlay",
  fullscreen: "inset-0 bg-canvas",
  // Small, with no title row: the content introduces itself (About).
  compact: "top-1/2 left-1/2 w-[min(340px,calc(100vw-2rem))] max-h-[calc(100dvh-2rem)] -translate-1/2 rounded-xl shadow-overlay",
  // A window of its own: a sidebar of pages and a page (Settings). On a phone, the whole screen.
  pages:
    "top-1/2 left-1/2 w-[min(800px,calc(100vw-2rem))] h-[min(580px,calc(100dvh-2rem))] -translate-1/2 rounded-xl shadow-overlay max-sm:inset-0 max-sm:h-dvh max-sm:w-full max-sm:translate-none max-sm:rounded-none phone:inset-0 phone:h-dvh phone:w-full phone:translate-none phone:rounded-none",
};
const BODY = {
  default: "gap-2.5 px-4 pt-2 pb-4",
  wide: "gap-2.5 px-4 pt-2 pb-4",
  palette: "gap-1.5 p-2.5",
  fullscreen: "",
  pages: "",
  compact: "",
};

export function Dialog({
  title,
  description,
  onClose,
  children,
  wide,
  variant = wide ? "wide" : "default",
  alert,
  className,
}: {
  title: string;
  /** A sentence under the title, read out with it (aria-describedby). */
  description?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  /**
   * palette: near the top with no visible header (quick actions);
   * fullscreen: covers the window, the content brings its own bar (preview);
   * pages: large, the content brings its own header and close button (Settings);
   * compact: small, the title read out but not shown, the close button in the corner (About).
   */
  variant?: "default" | "wide" | "palette" | "fullscreen" | "pages" | "compact";
  /** A question that needs an answer (confirmations): announced as an alert dialog. */
  alert?: boolean;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  /** The box once it's on the page, which is after the first effects here have run. */
  const [shown, setShown] = useState<HTMLDivElement | null>(null);
  const hold = useCallback((el: HTMLDivElement | null) => {
    box.current = el;
    if (el) setShown(el);
  }, []);
  const backdrop = useRef<HTMLDivElement>(null);
  // Callers often pass a new function each render; the effect below must run once, not on every keystroke.
  const close = useRef(onClose);
  close.current = onClose;
  /** It's being taken off the page (and not just turned). */
  const leaves = useRef(false);
  useLayoutEffect(() => {
    leaves.current = false;
    return () => {
      leaves.current = true;
    };
  }, []);
  const [me] = useState(() => ({}));
  const full = variant === "fullscreen" || variant === "pages";
  // Where focus goes back to: read during the first render, before focus moves into the dialog.
  const [previous] = useState(returnTarget);
  const isTop = () => stack[stack.length - 1] === me;
  // biome-ignore lint/correctness/useExhaustiveDependencies: registers the dialog on mount and restores focus on unmount, once
  useEffect(() => {
    stack.push(me);
    // Our own Escape (capture, before anything else): dialogs opened from different places
    // (a prompt over Version history) aren't nested in React, and only the top one may close.
    const onKey = (e: KeyboardEvent) => {
      // A list or menu opened from the dialog (a select, a combobox) has the focus, or is about to get it from what
      // opened it: Escape closes that first.
      const target = e.target instanceof Element ? e.target : null;
      const inPopup = box.current?.contains(target)
        ? !!target?.closest("[aria-haspopup][aria-expanded=true]")
        : // One that's on its way out (the menu this dialog was picked from) isn't in the way.
          !!target?.closest("[role=listbox], [role=menu], [data-side]") && !target.closest("[data-closed]");
      if (e.key === "Escape" && isTop() && !inPopup) {
        e.stopPropagation();
        close.current();
      }
    };
    window.addEventListener("keydown", onKey, true);
    // The Android app's Back. Under a full screen, the page comes back from the side.
    const page = full ? document.getElementById("root") : null;
    const leaving = surface(() => [box.current, backdrop.current, isPhone() ? page : null], { ways: [undefined, BACKDROP, UNDER] });
    const offBack = onBack(() => ({ go: () => close.current(), leaving, slides: full && isPhone() }));
    return () => {
      offBack();
      stack.splice(stack.indexOf(me), 1);
      window.removeEventListener("keydown", onKey, true);
      // Callers unmount the dialog instead of closing it, so Base UI never runs its own return.
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  // At the bottom edge of a phone: a finger pulls it down, and it slides away however it's closed.
  const layout = usePhoneLayout();
  const phone = layout !== null;
  const low = layout === "portrait" && (variant === "default" || variant === "wide");
  useLayoutEffect(() => {
    if (!low || !shown) return;
    const behind = backdrop.current;
    // Messages stand above it (app/Toast.tsx).
    const page = document.documentElement.style;
    const under = page.getPropertyValue("--over");
    const watch = new ResizeObserver(() => page.setProperty("--over", `${shown.offsetHeight}px`));
    watch.observe(shown);
    const off = pullDown(
      shown,
      () => close.current(),
      () => backdrop.current,
    );
    return () => {
      off();
      watch.disconnect();
      if (under) page.setProperty("--over", under);
      else page.removeProperty("--over");
      if (leaves.current) slideAway(shown, behind);
    };
  }, [low, shown]);

  useEffect(() => (app && full && shown ? readOut(shown) : undefined), [full, shown]);

  const bare = variant === "palette" || variant === "fullscreen" || variant === "pages" || variant === "compact";
  const closeButton = (
    <Base.Close
      render={
        <Button
          variant="ghost"
          size="icon-sm"
          // With a Cancel beside the main button, a phone needs no second way to say it.
          className="dialog-close phone:size-9 phone-tall:group-has-data-cancel/dialog:hidden"
          aria-label="Close"
        />
      }
    >
      <X className="size-4" />
    </Base.Close>
  );
  return (
    // Escape is handled above: here it could be meant for a list that just opened.
    <Base.Root open onOpenChange={(open, { reason }) => !open && reason !== "escape-key" && isTop() && close.current()}>
      <Base.Portal>
        <Base.Backdrop
          ref={backdrop}
          className={cn(
            "fixed inset-0 z-80 bg-black/35 dark:bg-black/55",
            "duration-100 data-open:animate-in data-open:fade-in-0 motion-reduce:animate-none",
            full && "phone:duration-300",
          )}
        />
        <Base.Popup
          ref={hold}
          role={alert ? "alertdialog" : "dialog"}
          initialFocus={() =>
            box.current?.querySelector<HTMLElement>("[data-autofocus]") ??
            // On a phone a focused field opens the keyboard over the dialog: only when it's what the dialog is for.
            (isPhone() ? box.current : null) ??
            box.current?.querySelector<HTMLElement>(":is(input, select, textarea, button:not(.dialog-close)):enabled") ??
            true
          }
          finalFocus={false}
          className={cn(
            // .dialog / .is-wide: hooks for tests, no styles.
            "dialog group/dialog fixed z-80 flex flex-col overflow-hidden bg-background text-xs text-foreground outline-none",
            (variant !== "fullscreen" || phone) &&
              "duration-100 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-[0.98] motion-reduce:animate-none",
            full && FROM_RIGHT,
            variant === "wide" && "is-wide",
            POPUP[variant],
            (variant === "default" || variant === "wide") && FROM_BOTTOM,
            className,
          )}
          onKeyDown={(e) => e.stopPropagation()}
        >
          {bare ? (
            <>
              <Base.Title className="sr-only">{title}</Base.Title>
              {variant === "compact" && <div className="absolute top-2.5 right-2.5">{closeButton}</div>}
            </>
          ) : (
            <div data-grip={low || undefined} className={cn("flex-none", low && "touch-none")}>
              {low && <Grip />}
              <div className="dialog-head flex items-center justify-between gap-2 pt-3 pr-2.5 pb-1 pl-4 phone:pt-2 phone:pr-1.5 phone-tall:min-h-11 phone-tall:pt-0.5">
                <Base.Title className="m-0 min-w-0 truncate text-base font-semibold">{title}</Base.Title>
                {closeButton}
              </div>
            </div>
          )}
          <div className={cn("dialog-body flex min-h-0 flex-1 flex-col overflow-y-auto", BODY[variant])}>
            {description && <Base.Description className="m-0 text-sm/normal text-muted-foreground">{description}</Base.Description>}
            {children}
          </div>
        </Base.Popup>
      </Base.Portal>
    </Base.Root>
  );
}

/** A labelled form control: the label on top, an optional note beside it, then the control. */
export function Field({
  label,
  note,
  children,
  className,
}: {
  label: ReactNode;
  note?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the field passed in as children is the control
    <label className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <span className="flex min-h-4 items-center gap-1.5 font-medium">
        {label}
        {note}
      </span>
      {children}
    </label>
  );
}

/** Muted help text under a field or a section title. */
export function Hint({ children, className, small }: { children: ReactNode; className?: string; small?: boolean }) {
  return <p className={cn("m-0 text-muted-foreground", small ? "text-2xs/relaxed" : "text-xs/relaxed", className)}>{children}</p>;
}

/** A form's error, announced when it appears. */
export function FormError({ children }: { children: ReactNode }) {
  return (
    <p className="m-0 text-destructive-text" role="alert">
      {children}
    </p>
  );
}

/** A heading for a group of fields inside a dialog. */
export function SectionTitle({ children, className }: { children: ReactNode; className?: string }) {
  return <h3 className={cn("m-0 mt-2 text-xs font-semibold first:mt-0", className)}>{children}</h3>;
}

/** The dialog's buttons, at the end: secondary first, the main action last. */
export function DialogActions({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-end gap-2 pt-1 phone:pt-2 phone:*:h-9 phone:*:px-4 phone-tall:*:flex-1",
        className,
      )}
    >
      {children}
    </div>
  );
}
