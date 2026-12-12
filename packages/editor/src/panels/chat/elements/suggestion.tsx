/** Suggestion chips for the empty chat: one click sends the idea. */
import { Button } from "@/ui/button";

export function Suggestions({ items, onPick, disabled }: { items: string[]; onPick: (s: string) => void; disabled?: boolean }) {
  return (
    <div className="flex flex-wrap justify-center gap-1.5">
      {items.map((s) => (
        <Button
          key={s}
          variant="outline"
          size="sm"
          disabled={disabled}
          className="chat-suggestion h-auto min-h-7 rounded-full px-3 py-1 text-left text-xs font-normal whitespace-normal shadow-xs transition-colors"
          onClick={() => onPick(s)}
        >
          {s}
        </Button>
      ))}
    </div>
  );
}
