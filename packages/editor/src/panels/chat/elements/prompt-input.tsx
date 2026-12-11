/**
 * The message box: a textarea that grows with its text (then scrolls), Enter to
 * send, Shift+Enter for a new line, Escape to stop, and a toolbar inside the box
 * for context, the model and Send / Stop.
 */
import { useLayoutEffect, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { ArrowUp, Square } from "lucide-react";
import { Button } from "@/ui/button";
import { Textarea } from "@/ui/textarea";

const MAX_HEIGHT = 200;

export function PromptInput({ inputRef: ref, value, onChange, onSubmit, onStop, busy, placeholder, toolbar }: {
  inputRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  busy: boolean;
  placeholder: string;
  /** Controls at the start of the toolbar (context, model). */
  toolbar?: ReactNode;
}) {
  // Grow with the text, up to a limit (then it scrolls). Measured, since field-sizing isn't everywhere yet.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`;
  }, [value, ref]);

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Typing here (Ctrl+Z, Ctrl+A, Escape…) is about the text, never the canvas.
    e.stopPropagation();
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!busy) onSubmit();
    } else if (e.key === "Escape" && busy) {
      e.preventDefault();
      onStop();
    }
  };

  return (
    <form
      className="chat-input flex-none px-2.5 pt-1 pb-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) onSubmit();
      }}
    >
      <div
        className="flex cursor-text flex-col rounded-lg border border-transparent bg-muted transition-colors hover:border-border has-[textarea:focus-visible]:border-ring has-[textarea:focus-visible]:bg-background"
        // Clicks on the box's padding focus the text, like one big field.
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) {
            e.preventDefault();
            ref.current?.focus();
          }
        }}
      >
        <Textarea
          ref={ref}
          value={value}
          rows={1}
          placeholder={placeholder}
          aria-label="Message"
          aria-keyshortcuts="Enter"
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKey}
          className="field-sizing-fixed min-h-9 overflow-y-auto rounded-lg border-0 bg-transparent px-2.5 pt-2 pb-1 text-xs/[1.5] hover:border-0 focus-visible:bg-transparent"
          style={{ maxHeight: MAX_HEIGHT }}
        />
        <div className="flex min-w-0 items-center gap-1 px-1.5 pb-1.5" onMouseDown={(e) => e.target === e.currentTarget && (e.preventDefault(), ref.current?.focus())}>
          {toolbar}
          <span className="flex-1" />
          {busy ? (
            <Button type="button" size="icon-sm" aria-label="Stop" title="Stop (Esc)" onClick={onStop}>
              <Square className="size-2.5 fill-current" aria-hidden />
            </Button>
          ) : (
            <Button type="submit" size="icon-sm" aria-label="Send" title="Send (Enter)" disabled={!value.trim()}>
              <ArrowUp className="size-3.5" aria-hidden />
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}
