/** Loading text for the chat: a shimmer while something is under way (plain text with reduced motion). */
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function Shimmer({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("shimmer shimmer-spread-5 shimmer-duration-1600", className)}>{children}</span>;
}

/** Shown before the first token, and while the model decides its next step after a tool call. */
export function Working() {
  return (
    <div className="chat-working flex h-6 items-center gap-2 px-1.5 text-2xs text-muted-foreground">
      <span className="size-1.5 animate-pulse rounded-full bg-ai" aria-hidden />
      <Shimmer>Working…</Shimmer>
    </div>
  );
}
