/** Suggestion chips (the empty chat's ideas, follow-ups under a reply): one click sends the prompt. */
import { cn } from "@/lib/utils";
import { Button } from "@/ui/button";

/** A chip: its words, and what it sends when that's longer (`prompt`). */
export type Suggestion = string | { label: string; prompt: string };

export function Suggestions({
  items,
  onPick,
  disabled,
  align = "center",
  label,
}: {
  items: Suggestion[];
  onPick: (prompt: string) => void;
  disabled?: boolean;
  align?: "center" | "start";
  /** Names the group for screen readers. */
  label?: string;
}) {
  return (
    <div
      className={cn("flex flex-wrap gap-1.5", align === "center" ? "justify-center" : "justify-start")}
      {...(label ? { role: "group", "aria-label": label } : {})}
    >
      {items.map((s) => {
        const { label: text, prompt } = typeof s === "string" ? { label: s, prompt: s } : s;
        return (
          <Button
            key={text}
            variant="outline"
            size="sm"
            disabled={disabled}
            className="chat-suggestion h-auto min-h-7 rounded-full px-3 py-1 text-left text-xs font-normal whitespace-normal shadow-xs transition-colors"
            title={prompt !== text ? prompt : undefined}
            onClick={() => onPick(prompt)}
          >
            {text}
          </Button>
        );
      })}
    </div>
  );
}
