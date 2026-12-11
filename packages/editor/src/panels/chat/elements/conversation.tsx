/**
 * The transcript's scroll area. It sticks to the bottom while a reply streams,
 * lets go as soon as the reader scrolls up (wheel, keys, scrollbar), and then
 * offers "Jump to latest". Growth is watched with a ResizeObserver, so streamed
 * text, opened steps and late layout all keep the end in view.
 */
import { useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { ArrowDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/ui/button";

export type ConversationHandle = { toBottom: (smooth?: boolean) => void };

/** Closer than this to the end counts as "at the bottom". */
const NEAR = 8;

export function Conversation({ ref, label, className, children }: {
  ref?: Ref<ConversationHandle>;
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const lastTop = useRef(0);
  const [away, setAway] = useState(false);
  const release = (off: boolean) => {
    stuck.current = !off;
    setAway(off);
  };

  const toBottom = (smooth = false) => {
    const el = box.current;
    if (!el) return;
    release(false);
    const motion = smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ top: el.scrollHeight, behavior: motion ? "smooth" : "instant" });
  };
  useImperativeHandle(ref, () => ({ toBottom }), []);

  useLayoutEffect(() => {
    const el = box.current!;
    el.scrollTop = el.scrollHeight;
    const ro = new ResizeObserver(() => {
      if (stuck.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(content.current!);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const onScroll = () => {
    const el = box.current!;
    // Only a move up lets go: content growing below never does (it fires no scroll event).
    if (el.scrollHeight - el.scrollTop - el.clientHeight < NEAR) {
      if (!stuck.current) release(false);
    } else if (el.scrollTop < lastTop.current - 1 && stuck.current) release(true);
    lastTop.current = el.scrollTop;
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={box}
        className={cn("chat-list min-h-0 flex-1 overflow-y-auto outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring", className)}
        onScroll={onScroll}
        // A wheel or touch move up lets go at once, before the next token can pull the view back down.
        onWheel={(e) => e.deltaY < 0 && box.current!.scrollTop > 0 && stuck.current && release(true)}
        tabIndex={0}
        role="region"
        aria-label={label}
      >
        <div ref={content} className="flex min-h-full flex-col gap-4 px-3 pt-3 pb-4">{children}</div>
      </div>
      {away && (
        <Button
          variant="outline"
          size="sm"
          className="chat-jump absolute bottom-2.5 left-1/2 -translate-x-1/2 rounded-full pr-2.5 text-2xs shadow-overlay animate-in fade-in slide-in-from-bottom-1"
          onClick={() => toBottom(true)}
        >
          <ArrowDown className="size-3.5" aria-hidden />
          Jump to latest
        </Button>
      )}
    </div>
  );
}
