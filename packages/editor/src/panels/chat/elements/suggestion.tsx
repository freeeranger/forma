/** Follow-ups under a reply: a short list, one click sends the prompt. On a phone, also a row of first things to ask. */
import type { ReactNode } from "react";
import { CornerDownRight } from "@/ui/icons";
import { Button } from "@/ui/button";
import type { FollowUp } from "../turn";

/** A suggestion: its words, and what it sends when that's longer (`prompt`). */
export type Suggestion = string | { label: string; prompt: string };

export function Suggestions({
  items,
  onPick,
  disabled,
  label,
}: {
  items: Suggestion[];
  onPick: (prompt: string) => void;
  disabled?: boolean;
  /** Names the group for screen readers. */
  label?: string;
}) {
  return (
    <div className="-ml-2 flex flex-col items-start" {...(label ? { role: "group", "aria-label": label } : {})}>
      {items.map((s) => {
        const { label: text, prompt } = typeof s === "string" ? { label: s, prompt: s } : s;
        return (
          <Button
            key={text}
            variant="ghost"
            size="sm"
            disabled={disabled}
            className="chat-suggestion h-auto min-h-7 phone:min-h-9 max-w-full justify-start gap-2 px-2 py-1 text-left text-xs font-normal whitespace-normal text-muted-foreground hover:text-foreground"
            title={prompt !== text ? prompt : undefined}
            onClick={() => onPick(prompt)}
          >
            <CornerDownRight className="size-3.5 flex-none opacity-70" aria-hidden />
            {text}
          </Button>
        );
      })}
    </div>
  );
}

/** The same as one row, on a phone: under a reply, or above the message box before anything was asked. It scrolls sideways, out to the edges.
 * `start`: what comes before them. */
export function Starters({ items, onPick, start }: { items: FollowUp[]; onPick: (prompt: string) => void; start?: ReactNode }) {
  return (
    <div className="flex flex-none items-center gap-1.5 overflow-x-auto px-2.5 pt-0.5 pb-2.5" role="group" aria-label="Suggestions">
      {start}
      {items.map(({ label, prompt }) => (
        <Button
          key={label}
          variant="secondary"
          className="chat-suggestion h-8 flex-none rounded-full px-3 text-xs font-normal"
          onClick={() => onPick(prompt)}
        >
          {label}
        </Button>
      ))}
    </div>
  );
}
