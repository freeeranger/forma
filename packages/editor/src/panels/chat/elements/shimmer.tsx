/** Loading text for the chat: a shimmer while something is under way (plain text with reduced motion). */
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function Shimmer({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("shimmer shimmer-spread-5 shimmer-duration-1600", className)}>{children}</span>;
}

/** Shown before the first token, and while the model decides its next step after a tool call. */
export function Working() {
  return (
    <div className="chat-working flex h-7 items-center gap-2 text-xs text-muted-foreground animate-in fade-in-0 duration-300">
      <span className="relative flex size-2 flex-none" aria-hidden>
        <span className="absolute inset-0 animate-ping rounded-full bg-ai/60 motion-reduce:animate-none" />
        <span className="relative size-2 rounded-full bg-ai" />
      </span>
      <Shimmer>Working…</Shimmer>
    </div>
  );
}
