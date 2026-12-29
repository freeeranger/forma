/**
 * The transcript's scroll area, on use-stick-to-bottom (as in Vercel's AI
 * Elements): it follows a streaming reply with a spring rather than jumps, lets
 * go as soon as the reader scrolls up, and then offers "Jump to latest".
 * Reduced motion: it jumps instead of gliding.
 */
import { useEffect, useImperativeHandle, useRef, type ReactNode, type Ref } from "react";
import { ArrowDown } from "@/ui/icons";
import { StickToBottom, useStickToBottomContext, type StickToBottomContext } from "use-stick-to-bottom";
import { cn } from "@/lib/utils";
import { Button } from "@/ui/button";

export type ConversationHandle = { toBottom: (smooth?: boolean) => void };

const reduce = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export function Conversation({
  ref,
  label,
  className,
  natural,
  children,
}: {
  ref?: Ref<ConversationHandle>;
  label: string;
  className?: string;
  /** As tall as what's in it, where there's room (a phone's sheet that fits what's in it). */
  natural?: boolean;
  children: ReactNode;
}) {
  const ctx = useRef<StickToBottomContext>(null);
  useImperativeHandle(
    ref,
    () => ({
      toBottom: (smooth = false) => void ctx.current?.scrollToBottom(smooth && !reduce() ? "smooth" : "instant"),
    }),
    [],
  );
  // At the latest message it stays there when the list itself gets shorter or taller: a phone's keyboard, its sheet.
  useEffect(() => {
    const el = ctx.current?.scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const state = ctx.current?.state;
      if (state?.isAtBottom && !state.animation) state.scrollTop = state.targetScrollTop;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Name the scroller as a region and make it a tab stop (StickToBottom renders that element).
  useEffect(() => {
    const el = ctx.current?.scrollRef.current;
    if (!el) return;
    el.setAttribute("role", "region");
    el.setAttribute("aria-label", label);
    el.tabIndex = 0;
  }, [label]);
  const motion = reduce() ? "instant" : "smooth";
  return (
    // On a phone the sheet is at least as tall as what's around this (contain: size, so this counts for nothing).
    <StickToBottom
      contextRef={ctx}
      initial="instant"
      resize={motion}
      className={cn("relative flex min-h-0 flex-1 flex-col", !natural && "phone-tall:contain-size")}
    >
      <StickToBottom.Content
        // `chat-list`: a test hook. Focusable, so the transcript scrolls from the keyboard. `relative`: words for screen
        // readers stay in here too, and don't make what's around this scroll. It never scrolls sideways itself: what's
        // too wide (code, a table) does so on its own.
        scrollClassName={cn(
          "chat-list relative h-full overflow-x-hidden overflow-y-auto outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
          className,
        )}
        className="flex min-h-full flex-col gap-5 px-3.5 pt-4 pb-6 phone:pt-2 phone:pb-3"
      >
        {children}
      </StickToBottom.Content>
      <JumpToLatest />
    </StickToBottom>
  );
}

function JumpToLatest() {
  const { isAtBottom, scrollToBottom } = useStickToBottomContext();
  if (isAtBottom) return null;
  return (
    <Button
      variant="outline"
      size="sm"
      // `chat-jump`: a test hook.
      className="chat-jump absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-background pr-2.5 text-2xs shadow-overlay animate-in fade-in-0 slide-in-from-bottom-1"
      onClick={() => void scrollToBottom(reduce() ? "instant" : "smooth")}
    >
      <ArrowDown className="size-3.5" aria-hidden />
      Jump to latest
    </Button>
  );
}
