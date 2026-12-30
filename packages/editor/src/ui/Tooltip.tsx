/**
 * Tooltips in the editor's own style instead of the browser's: any element
 * with a title gets one (after a short delay on hover, or on keyboard focus),
 * except on a phone and for a finger.
 * The title moves to data-tip so the native tooltip never shows; when the
 * element has no other accessible name, it keeps the text as its aria-label.
 * A trailing "(Ctrl+K)" shows as a key cap.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { isPhone } from "@/lib/phone";
import { byTouch } from "@/lib/touch";
import { Kbd } from "./kbd";

const LANDMARK = "header, main, nav, aside, section[aria-label], [role=region], [role=dialog]";

type Tip = { text: string; keys?: string; rect: DOMRect; side: "below" | "above" | "right"; landmark: HTMLElement | null };

const DELAY = 450;
/** Moving from one tooltip to the next within this long shows the next at once. */
const WARM = 400;
const TRAILING = /^(.*?)\s*\(([^()]+)\)$/;
/** "Ctrl+K", "⇧⌘K", "V", "Esc", "F2" read as keys; "(grows)" or "(on another page)" don't. */
const isKeys = (s: string) => /[+⌘⇧⌥⌃]/.test(s) || /^(Esc|Enter|Tab|Space|Delete|F\d+|\S)$/.test(s.trim());

function take(el: Element): string | null {
  const title = el.getAttribute("title");
  if (title !== null) {
    el.removeAttribute("title");
    if (title) {
      el.setAttribute("data-tip", title);
      // Keep it accessible: as the name if there's none, else as a description.
      if (!el.getAttribute("aria-label") && !el.getAttribute("aria-labelledby") && !el.textContent?.trim())
        el.setAttribute("aria-label", title);
      else if (!el.getAttribute("aria-description") && el.getAttribute("aria-label") !== title && el.textContent?.trim() !== title) {
        el.setAttribute("aria-description", title);
      }
    } else el.removeAttribute("data-tip");
  }
  return el.getAttribute("data-tip");
}

export function TooltipHost() {
  const [tip, setTip] = useState<Tip | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let timer: number | undefined;
    let current: Element | null = null;
    let lastHidden = 0;
    const hide = () => {
      window.clearTimeout(timer);
      if (current) lastHidden = Date.now();
      current = null;
      setTip(null);
    };
    const show = (el: Element, now: boolean) => {
      const text = take(el);
      if (!text) return hide();
      if (el === current) return;
      window.clearTimeout(timer);
      current = el;
      const open = () => {
        if (current !== el || !el.isConnected) return;
        const m = TRAILING.exec(text);
        const keys = m && isKeys(m[2]) ? m[2] : undefined;
        setTip({
          text: keys ? m![1] : text,
          keys,
          rect: el.getBoundingClientRect(),
          side: ({ right: "right", top: "above" } as Record<string, Tip["side"]>)[el.getAttribute("data-tip-side") ?? ""] ?? "below",
          landmark: el.closest<HTMLElement>(LANDMARK),
        });
      };
      if (now || Date.now() - lastHidden < WARM) open();
      else timer = window.setTimeout(open, DELAY);
    };
    const target = (e: Event) => (e.target instanceof Element ? e.target.closest("[title], [data-tip]") : null);
    const over = (e: PointerEvent) => {
      if (e.pointerType === "touch" || isPhone()) return;
      const el = target(e);
      if (el) show(el, false);
      else if (current) hide();
    };
    const focusIn = (e: FocusEvent) => {
      if (byTouch() || isPhone()) return;
      const el = target(e);
      if (el && el instanceof HTMLElement && el.matches(":focus-visible")) show(el, true);
    };
    // Only when the element with the tooltip loses focus: focus moving elsewhere (a menu closing and handing it back) leaves a hover tooltip alone.
    const focusOut = (e: FocusEvent) => current && e.target instanceof Node && current.contains(e.target) && hide();
    const key = (e: KeyboardEvent) => e.key === "Escape" && current && hide();
    document.addEventListener("pointerover", over, true);
    document.addEventListener("pointerdown", hide, true);
    document.addEventListener("focusin", focusIn, true);
    document.addEventListener("focusout", focusOut, true);
    document.addEventListener("keydown", key, true);
    document.addEventListener("scroll", hide, true);
    document.addEventListener("wheel", hide, { capture: true, passive: true });
    window.addEventListener("blur", hide);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerover", over, true);
      document.removeEventListener("pointerdown", hide, true);
      document.removeEventListener("focusin", focusIn, true);
      document.removeEventListener("focusout", focusOut, true);
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("scroll", hide, true);
      document.removeEventListener("wheel", hide, true);
      window.removeEventListener("blur", hide);
    };
  }, []);

  // Below the element, or above when there's no room; always inside the window.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !tip) return;
    const r = el.getBoundingClientRect();
    const gap = 6;
    let top = tip.rect.bottom + gap;
    // data-tip-side="top": above (the floating toolbar at the bottom), unless there's no room.
    if (top + r.height > innerHeight - 4 || (tip.side === "above" && tip.rect.top - gap - r.height >= 4))
      top = tip.rect.top - gap - r.height;
    let left = Math.min(innerWidth - r.width - 6, Math.max(6, tip.rect.left + tip.rect.width / 2 - r.width / 2));
    // data-tip-side="right": beside the element (rail buttons, where below would cover the next button).
    if (tip.side === "right") {
      top = Math.min(innerHeight - r.height - 4, tip.rect.top + tip.rect.height / 2 - r.height / 2);
      left = tip.rect.right + gap;
    }
    el.style.top = `${Math.max(4, top)}px`;
    el.style.left = `${left}px`;
    el.style.visibility = "visible";
  }, [tip]);

  if (!tip) return null;
  // In the landmark of the control it describes (like the menus), fixed to the window.
  return createPortal(
    <div
      ref={box}
      // `tooltip`: a test hook. Same surface as menus and popovers in either theme; `pre-line` keeps line breaks in titles (agent status lists one per line).
      className="tooltip pointer-events-none fixed z-200 flex max-w-70 items-center gap-2 rounded-lg bg-popover px-2 py-1 text-2xs leading-snug font-medium whitespace-pre-line text-popover-foreground shadow-overlay animate-in fade-in-0 duration-100 motion-reduce:animate-none"
      role="tooltip"
      style={{ visibility: "hidden" }}
    >
      <span>{tip.text}</span>
      {tip.keys && <Kbd className="h-4 min-w-4 flex-none rounded-sm bg-muted px-1 text-3xs text-muted-foreground">{tip.keys}</Kbd>}
    </div>,
    tip.landmark ?? document.body,
  );
}
