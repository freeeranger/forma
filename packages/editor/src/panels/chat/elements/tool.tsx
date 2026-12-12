/**
 * Tool calls as a timeline of steps, after AI Elements' Chain of Thought: each
 * step has its status (spinner, check, cross), its title ("Draw: Pricing") and
 * the result's first line under it. A single step shows as one row. A run of
 * several gets a header that names the step under way ("3/7") and opens while
 * the steps run, then folds to "7 steps" a moment after they finish.
 */
import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, LoaderCircle, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Collapsible, CollapsibleContent, CollapsibleTrigger, collapsibleMotion } from "@/ui/collapsible";
import type { Part } from "../store";
import { Shimmer } from "./shimmer";
import { chevron, stepTrigger } from "./reasoning";

export type ToolPart = Extract<Part, { kind: "tool" }>;
type Status = ToolPart["status"];

const SAID = { running: "running", ok: "done", error: "failed" } as const;
const FOLD_AFTER = 1000;

function StatusIcon({ status, className }: { status: Status; className?: string }) {
  if (status === "running") return <LoaderCircle className={cn("spin size-4 flex-none animate-spin text-ai", className)} aria-hidden />;
  if (status === "ok") return <Check className={cn("size-4 flex-none text-ok", className)} aria-hidden />;
  return <X className={cn("size-4 flex-none text-destructive", className)} aria-hidden />;
}

/** One step: icon (with the line down to the next step), title, and what came back. */
function Step({ part, last }: { part: ToolPart; last: boolean }) {
  return (
    // `chat-tool is-<status>`: test hooks.
    <div className={cn("chat-tool relative flex min-w-0 gap-2.5 animate-in fade-in-0 slide-in-from-top-1 duration-200", `is-${part.status}`)}>
      <div className="relative flex flex-none flex-col items-center">
        <span className="grid size-5 place-items-center rounded-full bg-background">
          <StatusIcon status={part.status} className="size-3.5" />
        </span>
        {!last && <span className="absolute top-5.5 -bottom-1 w-px bg-border" aria-hidden />}
      </div>
      <div className={cn("flex min-w-0 flex-1 flex-col pb-2.5", last && "pb-0")}>
        {part.status === "running"
          ? <Shimmer className="chat-tool-title truncate text-xs leading-5">{part.title}</Shimmer>
          : <span className={cn("chat-tool-title truncate text-xs leading-5", part.status === "error" ? "text-foreground" : "text-muted-foreground")}>{part.title}</span>}
        <span className="sr-only">({SAID[part.status]})</span>
        {part.summary && (
          <span
            className={cn("chat-tool-result line-clamp-2 text-2xs/relaxed wrap-anywhere", part.status === "error" ? "text-destructive" : "text-muted-foreground/80")}
            title={part.summary}
          >
            {part.summary}
          </span>
        )}
      </div>
    </div>
  );
}

export function ToolGroup({ tools, live }: { tools: ToolPart[]; live: boolean }) {
  const current = tools.findLast((t) => t.status === "running");
  const running = live && !!current;
  const [open, setOpen] = useState(running);
  const ran = useRef(running);
  const [folded, setFolded] = useState(false);
  useEffect(() => {
    if (!running) return;
    ran.current = true;
    setOpen(true);
  }, [running]);
  useEffect(() => {
    if (running || !ran.current || folded || !open) return;
    const t = setTimeout(() => {
      setOpen(false);
      setFolded(true);
    }, FOLD_AFTER);
    return () => clearTimeout(t);
  }, [running, open, folded]);

  const list = <div className="flex flex-col pt-1.5">{tools.map((t, i) => <Step key={t.id} part={t} last={i === tools.length - 1} />)}</div>;
  if (tools.length === 1) return <div className="chat-tools">{list}</div>;

  const failed = tools.filter((t) => t.status === "error").length;
  const status: Status = current ? "running" : failed ? "error" : "ok";
  return (
    <Collapsible open={open} onOpenChange={setOpen} className={cn("chat-tools flex min-w-0 flex-col items-stretch", failed > 0 && "has-error")}>
      <CollapsibleTrigger className={stepTrigger}>
        <StatusIcon status={status} />
        {current ? (
          <>
            <Shimmer className="truncate">{current.title}</Shimmer>
            <span className="flex-none tabular-nums">{tools.indexOf(current) + 1}/{tools.length}</span>
          </>
        ) : (
          <span className="truncate">
            {tools.length} steps
            {failed > 0 && <span className="text-destructive">, {failed} failed</span>}
          </span>
        )}
        <ChevronDown className={chevron} aria-hidden />
      </CollapsibleTrigger>
      {/* Kept mounted (hidden) so the steps stay in the page while folded. */}
      <CollapsibleContent keepMounted className={cn("chat-tools-list w-full", collapsibleMotion)}>
        <div className="ml-0.5">{list}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}
