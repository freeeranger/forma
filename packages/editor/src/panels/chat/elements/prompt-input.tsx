/**
 * The message box, after AI Elements' PromptInput: a textarea that grows with
 * its text (then scrolls), Enter to send, Shift+Enter for a new line, Escape to
 * stop, and a toolbar inside the box for context, the model and the send button,
 * which shows the turn's state: ready, waiting for the first token, streaming.
 * Images attach by paste or the toolbar's button (the panel takes drops) and
 * show as removable thumbnails above the text.
 */
import { useLayoutEffect, useRef, type ClipboardEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { ArrowUp, CircleAlert, ImagePlus, LoaderCircle, Square, X } from "lucide-react";
import { Button } from "@/ui/button";
import { Textarea } from "@/ui/textarea";

const MAX_HEIGHT = 200;

/** An attached image as the composer shows it. */
export type PromptAttachment = { id: string; name: string; thumb: string };

export function PromptInput({
  inputRef: ref,
  value,
  onChange,
  onSubmit,
  onStop,
  busy,
  waiting = false,
  placeholder,
  toolbar,
  attachments = [],
  onAttach,
  onRemove,
  maxAttachments = 4,
  error,
}: {
  inputRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  busy: boolean;
  /** Busy, and nothing has come back yet. */
  waiting?: boolean;
  placeholder: string;
  /** Controls at the start of the toolbar (context, model). */
  toolbar?: ReactNode;
  attachments?: PromptAttachment[];
  /** Files picked, pasted or dropped; the caller checks and prepares them. */
  onAttach?: (files: File[]) => void;
  onRemove?: (id: string) => void;
  maxAttachments?: number;
  /** Why something couldn't be attached. */
  error?: string;
}) {
  const picker = useRef<HTMLInputElement>(null);
  // Grow with the text, up to a limit (then it scrolls). Measured, since field-sizing isn't everywhere yet.
  // biome-ignore lint/correctness/useExhaustiveDependencies: resizes the box to its text when the text changes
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

  // Pasted images attach; pasted text (even with a picture of it alongside, as office apps copy) stays text.
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
    if (!onAttach || !files.length || e.clipboardData.getData("text/plain")) return;
    e.preventDefault();
    e.stopPropagation();
    onAttach(files);
  };

  return (
    <form
      className="chat-input flex-none px-3 pt-1 pb-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) onSubmit();
      }}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a click on the box's padding focuses the text (the textarea itself takes the keys) */}
      <div
        className="flex cursor-text flex-col rounded-xl border bg-background shadow-xs transition-[border-color,box-shadow] duration-150 has-[textarea:focus-visible]:border-ring has-[textarea:focus-visible]:ring-3 has-[textarea:focus-visible]:ring-ring/15"
        // Clicks on the box's padding focus the text, like one big field.
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) {
            e.preventDefault();
            ref.current?.focus();
          }
        }}
      >
        {attachments.length > 0 && (
          <ul className="chat-attachments m-0 flex list-none flex-wrap gap-1.5 px-2.5 pt-2.5 pb-0" aria-label="Attached images">
            {attachments.map((a, i) => (
              <li key={a.id} className="chat-attachment group/att relative size-12 flex-none animate-in fade-in-0 zoom-in-95 duration-150">
                <img src={a.thumb} alt={a.name} title={a.name} className="size-12 rounded-md border bg-muted object-cover" />
                <button
                  type="button"
                  className="absolute -top-1.5 -right-1.5 grid size-4.5 place-items-center rounded-full border bg-background text-muted-foreground shadow-xs outline-none hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring"
                  aria-label={`Remove image ${i + 1}`}
                  title="Remove"
                  onClick={() => {
                    onRemove?.(a.id);
                    ref.current?.focus();
                  }}
                >
                  <X className="size-3" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
        {error && (
          <p className="chat-attach-error m-0 flex gap-1.5 px-3 pt-2 text-2xs/relaxed" role="alert">
            <CircleAlert className="mt-0.5 size-3 flex-none text-destructive-text" aria-hidden />
            {error}
          </p>
        )}
        <Textarea
          ref={ref}
          value={value}
          rows={1}
          placeholder={placeholder}
          aria-label="Message"
          aria-keyshortcuts="Enter"
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKey}
          onPaste={onPaste}
          className="field-sizing-fixed min-h-11 overflow-y-auto rounded-xl border-0 bg-transparent px-3 pt-2.5 pb-1 text-sm/relaxed hover:border-0 focus-visible:bg-transparent"
          style={{ maxHeight: MAX_HEIGHT }}
        />
        {/* biome-ignore lint/a11y/noStaticElementInteractions: a click between the buttons focuses the text */}
        <div
          className="flex min-w-0 items-center gap-1 px-2 pb-2"
          onMouseDown={(e) => {
            if (e.target !== e.currentTarget) return;
            e.preventDefault();
            ref.current?.focus();
          }}
        >
          {onAttach && (
            <>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="chat-attach size-6 flex-none rounded-full text-muted-foreground [&_svg]:size-3.5"
                aria-label="Attach images"
                title={
                  attachments.length >= maxAttachments
                    ? `Up to ${maxAttachments} images per message`
                    : "Attach images (or paste or drop them)"
                }
                disabled={attachments.length >= maxAttachments}
                onClick={() => picker.current?.click()}
              >
                <ImagePlus aria-hidden />
              </Button>
              <input
                ref={picker}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                hidden
                onChange={(e) => {
                  const files = [...(e.target.files ?? [])];
                  e.target.value = "";
                  if (files.length) onAttach(files);
                }}
              />
            </>
          )}
          {toolbar}
          <span className="flex-1" />
          {busy ? (
            <Button type="button" size="icon" className="rounded-full" aria-label="Stop" title="Stop (Esc)" onClick={onStop}>
              {waiting ? (
                <LoaderCircle className="spin size-4 animate-spin" aria-hidden />
              ) : (
                <Square className="size-2.5 fill-current" aria-hidden />
              )}
            </Button>
          ) : (
            <Button
              type="submit"
              size="icon"
              className="rounded-full transition-opacity"
              aria-label="Send"
              title="Send (Enter)"
              disabled={!value.trim()}
            >
              <ArrowUp className="size-4" aria-hidden />
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}
