/**
 * A modal dialog (Base UI Dialog): Escape, the close button or a click on the
 * backdrop closes it; focus starts inside, stays inside and returns afterwards.
 * Also the small pieces dialogs share (fields, section titles, the button row),
 * so every dialog lays out its content the same way.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Dialog as Base } from "@base-ui/react/dialog";
import { X } from "@/ui/icons";
import { onBack } from "@/lib/back";
import { BACKDROP, surface } from "@/lib/leaving";
import { isPhone } from "@/lib/phone";
import { cn } from "@/lib/utils";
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

/** On a phone held upright: from the bottom edge, as the sheets are, above the keyboard when that's open. */
const FROM_BOTTOM =
  "phone-tall:top-auto phone-tall:bottom-0 phone-tall:left-0 phone-tall:w-full phone-tall:max-h-[calc(100dvh-var(--safe-top)-1rem)] phone-tall:translate-none phone-tall:rounded-b-none phone-tall:pb-(--safe-bottom) phone-tall:duration-250 phone-tall:ease-[cubic-bezier(0.22,1,0.36,1)] phone-tall:data-open:zoom-in-100 phone-tall:data-open:slide-in-from-bottom";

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
  const backdrop = useRef<HTMLDivElement>(null);
  // Callers often pass a new function each render; the effect below must run once, not on every keystroke.
  const close = useRef(onClose);
  close.current = onClose;
  const [me] = useState(() => ({}));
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
        : !!target?.closest("[role=listbox], [role=menu], [data-side]");
      if (e.key === "Escape" && isTop() && !inPopup) {
        e.stopPropagation();
        close.current();
      }
    };
    window.addEventListener("keydown", onKey, true);
    // The Android app's Back.
    const leaving = surface(() => [box.current, backdrop.current], { ways: [undefined, BACKDROP] });
    const offBack = onBack(() => ({ go: () => close.current(), leaving }));
    return () => {
      offBack();
      stack.splice(stack.indexOf(me), 1);
      window.removeEventListener("keydown", onKey, true);
      // Callers unmount the dialog instead of closing it, so Base UI never runs its own return.
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  const bare = variant === "palette" || variant === "fullscreen" || variant === "pages" || variant === "compact";
  const closeButton = (
    <Base.Close render={<Button variant="ghost" size="icon-sm" className="dialog-close phone:size-9" aria-label="Close" />}>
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
          )}
        />
        <Base.Popup
          ref={box}
          role={alert ? "alertdialog" : "dialog"}
          initialFocus={() =>
            box.current?.querySelector<HTMLElement>("[data-autofocus]") ??
            // On a phone a focused field opens the keyboard over the dialog: only when it's what the dialog is for.
            (isPhone() ? box.current : null) ??
            box.current?.querySelector<HTMLElement>("input, select, textarea, button:not(.dialog-close)") ??
            true
          }
          finalFocus={false}
          className={cn(
            // .dialog / .is-wide: hooks for tests, no styles.
            "dialog fixed z-80 flex flex-col overflow-hidden bg-background text-xs text-foreground outline-none",
            variant !== "fullscreen" &&
              "duration-100 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-[0.98] motion-reduce:animate-none",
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
            <div className="dialog-head flex flex-none items-center justify-between gap-2 pt-3 pr-2.5 pb-1 pl-4 phone:pt-2 phone:pr-1.5">
              <Base.Title className="m-0 min-w-0 truncate text-base font-semibold">{title}</Base.Title>
              {closeButton}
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
