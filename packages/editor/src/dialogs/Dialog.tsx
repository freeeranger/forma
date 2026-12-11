/** A modal dialog: Escape or the close button closes it; focus starts inside and returns afterwards. */
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { X } from "lucide-react";

/** Keep Tab inside a modal. */
export function trapTab(e: KeyboardEvent, root: HTMLElement | null) {
  if (e.key !== "Tab" || !root) return;
  const items = [...root.querySelectorAll<HTMLElement>("button, input, select, textarea, a[href], iframe, [tabindex]:not([tabindex='-1'])")]
    .filter((el) => !el.hasAttribute("disabled") && el.offsetParent !== null);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

/** Open modals, innermost last: Escape closes only the top one. */
const stack: object[] = [];
/** Is a modal dialog open? (Editor shortcuts stay off while one is.) */
export const modalOpen = () => stack.length > 0;

export function Dialog({ title, onClose, children, wide, alert, className }: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  /** A question that needs an answer (confirmations): announced as an alert dialog. */
  alert?: boolean;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  // Callers often pass a new function each render; the effect below must run once, not on every keystroke.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const me = {};
    stack.push(me);
    const previous = document.activeElement as HTMLElement | null;
    const first = box.current?.querySelector<HTMLElement>("[data-autofocus]")
      ?? box.current?.querySelector<HTMLElement>("input, select, textarea, button:not(.dialog-close)");
    first?.focus();
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape" && stack[stack.length - 1] === me) {
        e.stopPropagation();
        close.current();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      stack.splice(stack.indexOf(me), 1);
      window.removeEventListener("keydown", onKey, true);
      previous?.focus?.();
    };
  }, []);
  return (
    <div className="dialog-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={box}
        className={"dialog" + (wide ? " is-wide" : "") + (className ? ` ${className}` : "")}
        role={alert ? "alertdialog" : "dialog"}
        aria-modal="true"
        aria-label={title}
        onKeyDown={(e) => {
          e.stopPropagation();
          trapTab(e, box.current);
        }}
      >
        <div className="dialog-head">
          <h2>{title}</h2>
          <button className="icon-btn dialog-close" aria-label="Close" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="dialog-body">{children}</div>
      </div>
    </div>
  );
}
