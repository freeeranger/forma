/** Follow-ups under a reply: a short list, one click sends the prompt. */
import { CornerDownRight } from "@/ui/icons";
import { Button } from "@/ui/button";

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
