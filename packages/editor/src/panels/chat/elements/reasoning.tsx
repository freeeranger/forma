/**
 * The model's thinking, after AI Elements' Reasoning: it opens by itself while
 * the model thinks ("Thinking…" shimmering, newest thought in view), folds away
 * a second after it ends ("Thought for 4 seconds"), and can be opened again. A
 * reply loaded from earlier starts folded.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Brain, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { Collapsible, CollapsibleContent, CollapsibleTrigger, collapsibleMotion } from "@/ui/collapsible";
import { Markdown } from "../markdown";
import { Shimmer } from "./shimmer";

/** How long a finished thought stays open before folding. */
const FOLD_AFTER = 1000;

const seconds = (ms: number) => {
  const s = Math.max(1, Math.round(ms / 1000));
  return `${s} second${s === 1 ? "" : "s"}`;
};

/** Trigger styling shared by the thinking and steps rows. */
export const stepTrigger =
  "group/step flex h-7 max-w-full min-w-0 items-center gap-2 rounded-md text-xs text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring";
export const chevron =
  "size-3.5 flex-none transition-transform duration-200 group-data-panel-open/step:rotate-180 motion-reduce:transition-none";

export function Reasoning({ text, active, ms }: { text: string; active: boolean; ms?: number }) {
  const [open, setOpen] = useState(active);
  const streamed = useRef(active);
  const [folded, setFolded] = useState(false);

  useEffect(() => {
    if (!active) return;
    streamed.current = true;
    setOpen(true);
  }, [active]);
  // Once, after it streamed here: fold it away (the reader can open it again).
  useEffect(() => {
    if (active || !streamed.current || folded || !open) return;
    const t = setTimeout(() => {
      setOpen(false);
      setFolded(true);
    }, FOLD_AFTER);
    return () => clearTimeout(t);
  }, [active, open, folded]);

  // While it streams, keep the newest thought in view inside the capped box.
  const body = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: keeps the newest thought in view as the text grows (text is the trigger)
  useLayoutEffect(() => {
    if (active && body.current) body.current.scrollTop = body.current.scrollHeight;
  }, [active, text]);

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="chat-thinking flex flex-col items-start">
      <CollapsibleTrigger className={stepTrigger}>
        <Brain className="size-4 flex-none" aria-hidden />
        {active ? <Shimmer>Thinking…</Shimmer> : <span>{ms ? `Thought for ${seconds(ms)}` : "Thought for a few seconds"}</span>}
        <ChevronDown className={chevron} aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent className={cn("w-full", collapsibleMotion)}>
        <div
          ref={body}
          tabIndex={0}
          className="chat-thinking-text mt-1 ml-2 max-h-56 overflow-y-auto border-l-2 py-0.5 pl-3.5 outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring"
        >
          <Markdown text={text} streaming={active} className="text-xs/relaxed text-muted-foreground" />
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
