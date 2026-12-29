/**
 * Tool calls as a timeline of steps, after AI Elements' Chain of Thought, in
 * plain words ("Drew Landing", "Searched for “Start free”"). Each step has its
 * status (spinner, check, cross), and a failed one what went wrong under it.
 * Looking steps stay quiet: no check mark, and a run of them folds into one
 * "Looked around (3)" step. A run of several steps gets a header that names
 * the step under way ("3/7") and opens while they run, then folds to one
 * line of what they did ("Looked around and drew Landing") a moment after.
 */
import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Eye, LoaderCircle, X } from "@/ui/icons";
import { cn } from "@/lib/utils";
import { Collapsible, CollapsibleContent, CollapsibleTrigger, collapsibleMotion } from "@/ui/collapsible";
import type { Part } from "../store";
import { Shimmer } from "./shimmer";
import { chevron, stepTrigger } from "./reasoning";

export type ToolPart = Extract<Part, { kind: "tool" }>;
type Status = ToolPart["status"];

const SAID = { running: "running", ok: "done", error: "failed" } as const;
const FOLD_AFTER = 1000;

/** What a step says in its state: "Drawing Landing", "Drew Landing", "Couldn't draw Landing". */
export const stepText = (t: ToolPart) => (t.status === "running" ? t.doing : t.status === "error" ? t.failed : undefined) ?? t.title;

function StatusIcon({ status, look, className }: { status: Status; look?: boolean; className?: string }) {
  if (status === "running") return <LoaderCircle className={cn("spin size-4 flex-none animate-spin text-ai", className)} aria-hidden />;
  if (status === "error") return <X className={cn("size-4 flex-none text-destructive-text", className)} aria-hidden />;
  if (look) return <Eye className={cn("size-4 flex-none text-muted-foreground/80", className)} aria-hidden />;
  return <Check className={cn("size-4 flex-none text-ok", className)} aria-hidden />;
}

/** The rail beside a step: its icon, and the line down to the next one. */
function Rail({ status, look, last }: { status: Status; look?: boolean; last: boolean }) {
  return (
    <div className="relative flex flex-none flex-col items-center">
      <span className="grid size-5 place-items-center rounded-full bg-background">
        <StatusIcon status={status} look={look} className="size-3.5" />
      </span>
      {!last && <span className="absolute top-5.5 -bottom-1 w-px bg-border" aria-hidden />}
    </div>
  );
}

/** One step: icon, words, and what came back. */
function Step({ part, last }: { part: ToolPart; last: boolean }) {
  const label = stepText(part);
  return (
    // `chat-tool is-<status>`: test hooks.
    <div
      className={cn(
        "chat-tool relative flex min-w-0 gap-2.5 animate-in fade-in-0 slide-in-from-top-1 duration-200",
        `is-${part.status}`,
        part.look && "is-look",
      )}
    >
      <Rail status={part.status} look={part.look} last={last} />
      <div className={cn("flex min-w-0 flex-1 flex-col pb-2.5", last && "pb-0")}>
        {part.status === "running" ? (
          <Shimmer className="chat-tool-title truncate text-xs leading-5">{label}</Shimmer>
        ) : (
          <span
            className={cn(
              "chat-tool-title truncate text-xs leading-5",
              part.status === "error" ? "text-foreground" : "text-muted-foreground",
            )}
            title={label}
          >
            {label}
          </span>
        )}
        <span className="sr-only">({SAID[part.status]})</span>
        {/* What came back matters when it failed; a success is already said by the step. */}
        {part.summary && part.status === "error" && (
          <span className="chat-tool-result line-clamp-2 text-2xs/relaxed text-muted-foreground wrap-anywhere" title={part.summary}>
            {part.summary}
          </span>
        )}
      </div>
    </div>
  );
}

/** Several looking steps in a row, as one quiet step that opens to show them. */
function LookRun({ tools, last }: { tools: ToolPart[]; last: boolean }) {
  const current = tools.findLast((t) => t.status === "running");
  const failed = tools.some((t) => t.status === "error");
  const status: Status = current ? "running" : failed ? "error" : "ok";
  return (
    <Collapsible className="chat-tool chat-looks is-look relative flex min-w-0 gap-2.5">
      <Rail status={status} look last={last} />
      <div className={cn("flex min-w-0 flex-1 flex-col items-start pb-2.5", last && "pb-0")}>
        <CollapsibleTrigger className={cn(stepTrigger, "h-5 gap-1")}>
          {current ? (
            <Shimmer className="chat-tool-title truncate leading-5">{stepText(current)}</Shimmer>
          ) : (
            <span className="chat-tool-title truncate leading-5">Looked around ({tools.length})</span>
          )}
          <ChevronDown className={chevron} aria-hidden />
        </CollapsibleTrigger>
        <CollapsibleContent className={cn("w-full", collapsibleMotion)}>
          <ul className="m-0 flex list-none flex-col gap-0.5 py-1 pl-0">
            {tools.map((t) => (
              <li
                key={t.id}
                className={cn("truncate text-2xs/relaxed", t.status === "error" ? "text-foreground" : "text-muted-foreground")}
                title={t.summary}
              >
                {stepText(t)}
              </li>
            ))}
          </ul>
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}

/** Steps in order, each run of looking steps together. */
function runsOf(tools: ToolPart[]): ToolPart[][] {
  const runs: ToolPart[][] = [];
  for (const t of tools) {
    const prev = runs[runs.length - 1];
    if (t.look && prev?.[0].look) prev.push(t);
    else runs.push([t]);
  }
  return runs;
}

/** A finished run of steps in one line: "Looked around, drew Landing and changed CTA". */
function headline(tools: ToolPart[]): string {
  const said = runsOf(tools).map((run) => (run.length > 1 ? "looked around" : stepText(run[0])));
  const phrases = said.map((p, i) => (i === 0 ? p : p[0].toLowerCase() + p.slice(1)));
  const text =
    phrases.length <= 3
      ? phrases.length > 1
        ? `${phrases.slice(0, -1).join(", ")} and ${phrases.at(-1)}`
        : phrases[0]
      : `${phrases[0]}, ${phrases[1]} and ${phrases.length - 2} more`;
  return text[0].toUpperCase() + text.slice(1);
}

/** Steps in order, with each run of two or more looking steps folded into one. */
function Steps({ tools }: { tools: ToolPart[] }) {
  const runs = runsOf(tools);
  return (
    <div className="flex flex-col pt-1.5">
      {runs.map((run, i) =>
        run.length > 1 ? (
          <LookRun key={run[0].id} tools={run} last={i === runs.length - 1} />
        ) : (
          <Step key={run[0].id} part={run[0]} last={i === runs.length - 1} />
        ),
      )}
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

  // One step, or only looking (which folds itself): no header needed.
  if (tools.length === 1 || tools.every((t) => t.look))
    return (
      <div className="chat-tools">
        <Steps tools={tools} />
      </div>
    );

  const failed = tools.filter((t) => t.status === "error").length;
  const status: Status = current ? "running" : failed ? "error" : "ok";
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className={cn("chat-tools flex min-w-0 flex-col items-stretch", failed > 0 && "has-error")}
    >
      <CollapsibleTrigger className={stepTrigger}>
        <StatusIcon status={status} />
        {current ? (
          <>
            <Shimmer className="truncate">{stepText(current)}</Shimmer>
            <span className="flex-none tabular-nums">
              {tools.indexOf(current) + 1}/{tools.length}
            </span>
          </>
        ) : (
          // `relative`: the words for screen readers at its end are cut off with it. Else they'd stand where the whole
          // line would end, and the chat could be scrolled there.
          <span className="relative truncate" title={headline(tools)}>
            {headline(tools)}
            <span className="sr-only"> ({tools.length} steps)</span>
            {failed > 0 && <span className="text-foreground">, {failed} failed</span>}
          </span>
        )}
        <ChevronDown className={chevron} aria-hidden />
      </CollapsibleTrigger>
      {/* Kept mounted (hidden) so the steps stay in the page while folded. */}
      <CollapsibleContent keepMounted className={cn("chat-tools-list w-full", collapsibleMotion)}>
        <div className="ml-0.5">
          <Steps tools={tools} />
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
