/**
 * Claude Code with full access asks before it runs a command, edits a file or opens a page (depending
 * on the access setting): the question, exactly what (the command, the path), Deny and Allow. Once
 * answered it shrinks to one line. Nothing is focused for you: an Enter meant for the message box
 * must never approve a command.
 */
import { Check, Shield, X } from "@/ui/icons";
import { Button } from "@/ui/button";
import { cn } from "@/lib/utils";
import type { Part } from "../store";

export type AskPart = Extract<Part, { kind: "ask" }>;

const SAID = { allowed: "Allowed", denied: "Denied", expired: "Not answered" } as const;

export function PermissionCard({ part, onAnswer }: { part: AskPart; onAnswer: (allow: boolean) => void }) {
  if (part.status !== "waiting") {
    const allowed = part.status === "allowed";
    const Icon = allowed ? Check : X;
    return (
      <div className={cn("chat-ask flex min-w-0 items-center gap-2 text-xs text-muted-foreground", `is-${part.status}`)}>
        <Icon className={cn("size-3.5 flex-none", allowed ? "text-ok" : "text-muted-foreground")} aria-hidden />
        <span className="flex-none">{SAID[part.status]}</span>
        <code className="min-w-0 truncate font-mono text-2xs" title={part.detail}>
          {part.detail}
        </code>
      </div>
    );
  }
  return (
    <div
      className="chat-ask is-waiting flex flex-col gap-2 rounded-lg border bg-card p-3 animate-in fade-in-0 slide-in-from-bottom-1 duration-200"
      role="group"
      aria-label={part.title}
    >
      <p className="m-0 flex items-center gap-2 text-sm font-medium">
        <Shield className="size-4 flex-none text-ai" aria-hidden />
        {part.title}
      </p>
      {part.detail && (
        <pre className="m-0 max-h-32 overflow-auto rounded-md bg-muted px-2.5 py-1.5 font-mono text-code/relaxed wrap-anywhere whitespace-pre-wrap">
          {part.detail}
        </pre>
      )}
      <div className="flex justify-end gap-1.5">
        <Button variant="ghost" size="sm" onClick={() => onAnswer(false)}>
          Deny
        </Button>
        <Button size="sm" onClick={() => onAnswer(true)}>
          Allow
        </Button>
      </div>
    </div>
  );
}
