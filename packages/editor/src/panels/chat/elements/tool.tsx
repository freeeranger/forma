/**
 * Tool calls as compact steps: status, title ("Draw: Pricing"), and the result
 * or error on demand. A run of several calls folds into one "N steps" row that
 * shows the step under way while it runs.
 */
import { useState } from "react";
import { Check, ChevronRight, LoaderCircle, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/ui/collapsible";
import type { Part } from "../store";
import { Shimmer } from "./shimmer";
import { chevron, stepTrigger } from "./reasoning";

export type ToolPart = Extract<Part, { kind: "tool" }>;
type Status = ToolPart["status"];

const SAID = { running: "running", ok: "done", error: "failed" } as const;
/** Runs this long or longer fold into one group. */
export const GROUP_FROM = 3;

function StatusIcon({ status }: { status: Status }) {
  if (status === "running") return <LoaderCircle className="spin size-3.5 flex-none animate-spin" aria-hidden />;
  if (status === "ok") return <Check className="size-3.5 flex-none text-ok" aria-hidden />;
  return <X className="size-3.5 flex-none text-destructive" aria-hidden />;
}

export function ToolRow({ part }: { part: ToolPart }) {
  const label = (
    <>
      <StatusIcon status={part.status} />
      {part.status === "running" ? <Shimmer className="chat-tool-title truncate">{part.title}</Shimmer> : <span className="chat-tool-title truncate">{part.title}</span>}
      <span className="sr-only">({SAID[part.status]})</span>
    </>
  );
  const root = cn("chat-tool flex min-w-0 flex-col items-start", `is-${part.status}`);
  if (!part.summary) return <div className={root}><div className={cn(stepTrigger, "hover:bg-transparent hover:text-muted-foreground")}>{label}</div></div>;
  return (
    <Collapsible className={root}>
      <CollapsibleTrigger className={cn(stepTrigger, part.status === "error" && "text-foreground")}>
        {label}
        <ChevronRight className={chevron} aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent className="w-full">
        <div
          tabIndex={0}
          className={cn(
            "chat-tool-result mt-0.5 mb-1 ml-3 max-h-40 overflow-y-auto border-l-2 pl-3 text-2xs whitespace-pre-wrap text-muted-foreground wrap-anywhere outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring",
            part.status === "error" && "border-destructive/40 text-foreground",
          )}
        >
          {part.summary}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

export function ToolGroup({ tools }: { tools: ToolPart[] }) {
  const [open, setOpen] = useState(false);
  if (tools.length < GROUP_FROM) return <>{tools.map((t) => <ToolRow key={t.id} part={t} />)}</>;
  const current = tools.findLast((t) => t.status === "running");
  const failed = tools.filter((t) => t.status === "error").length;
  const status: Status = current ? "running" : failed ? "error" : "ok";
  return (
    <Collapsible open={open} onOpenChange={setOpen} className={cn("chat-tools flex min-w-0 flex-col items-start", failed > 0 && "has-error")}>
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
            {failed > 0 && <span className="text-foreground">, {failed} failed</span>}
          </span>
        )}
        <ChevronRight className={chevron} aria-hidden />
      </CollapsibleTrigger>
      {/* Kept mounted (hidden) so the steps stay in the page while folded. */}
      <CollapsibleContent keepMounted className="chat-tools-list w-full">
        <div className="mt-0.5 ml-3 flex flex-col border-l-2 pl-1.5">{tools.map((t) => <ToolRow key={t.id} part={t} />)}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}
