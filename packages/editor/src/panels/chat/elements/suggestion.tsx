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
          className="chat-suggestion h-auto min-h-6 rounded-full px-2.5 py-1 text-left font-normal whitespace-normal"
          onClick={() => onPick(s)}
        >
          {s}
        </Button>
      ))}
    </div>
  );
}
