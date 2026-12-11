/**
 * The model's thinking: open and shimmering ("Thinking…") while it streams, then
 * folded to "Thought for 4s" (measured in the store), and can be opened again.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Brain, ChevronRight } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/ui/collapsible";
import { Markdown } from "../markdown";
import { Shimmer } from "./shimmer";

const seconds = (ms: number) => `${Math.max(1, Math.round(ms / 1000))}s`;

export const stepTrigger =
  "group/step flex h-6 max-w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 text-2xs text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring";
export const chevron = "size-3 flex-none transition-transform duration-150 group-data-panel-open/step:rotate-90";

export function Reasoning({ text, active, ms }: { text: string; active: boolean; ms?: number }) {
  const [open, setOpen] = useState(active);
  // Fold it away when the thinking ends (the reader can open it again).
  useEffect(() => {
    if (!active) setOpen(false);
  }, [active]);
  // While it streams, keep the newest thought in view inside the capped box.
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (active && body.current) body.current.scrollTop = body.current.scrollHeight;
  }, [active, text]);

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="chat-thinking flex flex-col items-start">
      <CollapsibleTrigger className={stepTrigger}>
        <Brain className="size-3.5 flex-none" aria-hidden />
        {active ? <Shimmer>Thinking…</Shimmer> : <span>{ms ? `Thought for ${seconds(ms)}` : "Thought"}</span>}
        <ChevronRight className={chevron} aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent className="w-full">
        <div
          ref={body}
          tabIndex={0}
          className="chat-thinking-text mt-1 ml-3 max-h-48 overflow-y-auto border-l-2 pl-3 outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring"
        >
          <Markdown text={text} streaming={active} className="gap-1.5 text-2xs leading-normal text-muted-foreground" />
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
