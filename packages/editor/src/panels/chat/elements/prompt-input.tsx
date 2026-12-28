/**
 * The message box, after AI Elements' PromptInput: a textarea that grows with
 * its text (then scrolls), Enter to send, Shift+Enter for a new line, Escape to
 * stop, and a toolbar inside the box for context, the model and the send button.
 * While a reply runs, Enter steers it (the model reads the message at its next
 * step) and Alt+Enter queues the message for after it: the send button splits,
 * its arrow's menu offering both, beside a Stop button. Images attach by paste or
 * the toolbar's button (the panel takes drops) and show as removable thumbnails
 * above the text. Queued messages sit in a tray on top of the box.
 */
import { useLayoutEffect, useRef, type ClipboardEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { ArrowUp, ChevronDown, CircleAlert, Clock, CornerDownRight, ImagePlus, LoaderCircle, Mic, Square, X } from "@/ui/icons";
import { usePhone } from "@/lib/phone";
import { cn } from "@/lib/utils";
import { MenuButton } from "../../../ui/Menu";
import { Button } from "@/ui/button";
import { Textarea } from "@/ui/textarea";

const MAX_HEIGHT = 200;
/** On a phone, five lines or so: above a keyboard there's no room for more. */
const PHONE_HEIGHT = 128;
/** Held sideways with the keyboard up, two. */
const CRAMPED_HEIGHT = 67;

/** An attached image as the composer shows it. */
export type PromptAttachment = { id: string; name: string; thumb: string };

export function PromptInput({
  inputRef: ref,
  value,
  onChange,
  onSubmit,
  onQueue,
  onStop,
  busy,
  waiting = false,
  cramped = false,
  placeholder,
  toolbar,
  attachments = [],
  onAttach,
  onRemove,
  maxAttachments = 4,
  error,
  tray,
  onSpeak,
}: {
  inputRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (v: string) => void;
  /** Enter: send, or while busy, steer the reply under way. */
  onSubmit: () => void;
  /** Alt+Enter while busy: send it after the reply instead. */
  onQueue?: () => void;
  onStop: () => void;
  busy: boolean;
  /** Busy, and nothing has come back yet. */
  waiting?: boolean;
  /** There's hardly any room for it. */
  cramped?: boolean;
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
  /** Shown on top of the box (the queued messages). */
  tray?: ReactNode;
  /** Say it instead of typing (the Android app). */
  onSpeak?: () => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const phone = usePhone();
  const max = cramped ? CRAMPED_HEIGHT : phone ? PHONE_HEIGHT : MAX_HEIGHT;
  // Grow with the text, up to a limit (then it scrolls). Measured, since field-sizing isn't everywhere yet.
  // biome-ignore lint/correctness/useExhaustiveDependencies: resizes the box to its text when the text changes
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, max)}px`;
  }, [value, ref, max]);

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Typing here (Ctrl+Z, Ctrl+A, Escape…) is about the text, never the canvas.
    e.stopPropagation();
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (busy && e.altKey && onQueue) onQueue();
      else onSubmit();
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
      className="chat-input flex-none px-2.5 pt-1 pb-2.5 phone:pt-0 phone:pb-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      {tray}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a click on the box's padding focuses the text (the textarea itself takes the keys) */}
      <div
        className="flex cursor-text flex-col rounded-lg border bg-muted/30 transition-colors duration-150 hover:border-foreground/20 has-[textarea:focus-visible]:border-ring"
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
                  className="absolute -top-1.5 -right-1.5 grid size-4.5 place-items-center rounded-full border bg-background phone:before:absolute phone:before:-inset-2.5 text-muted-foreground shadow-xs outline-none hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring"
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
          enterKeyHint="send"
          aria-keyshortcuts={busy && onQueue ? "Enter Alt+Enter" : "Enter"}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKey}
          onPaste={onPaste}
          className="field-sizing-fixed min-h-10 phone:min-h-9 overflow-y-auto rounded-lg border-0 bg-transparent px-2.5 pt-2 pb-1 text-sm/relaxed hover:border-0 focus-visible:bg-transparent"
          style={{ maxHeight: max }}
        />
        {/* biome-ignore lint/a11y/noStaticElementInteractions: a click between the buttons focuses the text */}
        <div
          className="flex min-w-0 items-center gap-1 px-1.5 pb-1.5"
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
                className="chat-attach size-6 phone:size-8 flex-none text-muted-foreground [&_svg]:size-3.5"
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
          {onSpeak && !busy && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="size-7 phone:size-8 flex-none text-muted-foreground [&_svg]:size-4"
              aria-label="Speak"
              onClick={onSpeak}
            >
              <Mic aria-hidden />
            </Button>
          )}
          {busy ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                className="phone:size-8"
                aria-label="Stop"
                title="Stop (Esc)"
                onClick={onStop}
              >
                {waiting ? (
                  <LoaderCircle className="spin size-3.5 animate-spin" aria-hidden />
                ) : (
                  <Square className="size-2.5 fill-current" aria-hidden />
                )}
              </Button>
              {onQueue && <SplitSend empty={!value.trim()} onSteer={onSubmit} onQueue={onQueue} />}
            </>
          ) : (
            <Button
              type="submit"
              size="icon-sm"
              className="phone:size-8 disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100"
              aria-label="Send"
              title="Send (Enter)"
              disabled={!value.trim()}
            >
              <ArrowUp className="size-3.5" aria-hidden />
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}

/** One pill: the arrow steers, the chevron opens Steer / Queue. Flush halves, a full-height divider. */
function SplitSend({ empty, onSteer, onQueue }: { empty: boolean; onSteer: () => void; onQueue: () => void }) {
  return (
    <div
      className={cn(
        "chat-send-split flex h-6 phone:h-8 flex-none items-center rounded-md",
        empty ? "bg-muted text-muted-foreground" : "bg-primary text-primary-foreground",
      )}
    >
      <button
        type="submit"
        className="grid size-6 phone:size-8 place-items-center rounded-l-md outline-none enabled:hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring"
        aria-label="Steer"
        title="Steer: it reads this at its next step (Enter)"
        disabled={empty}
      >
        <ArrowUp className="size-3.5" aria-hidden />
      </button>
      <MenuButton
        className={cn(
          "relative grid h-6 w-4.5 phone:h-8 phone:w-7 place-items-center rounded-r-md outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring",
          "before:absolute before:inset-y-0 before:left-0 before:w-px",
          empty
            ? "before:bg-border hover:text-foreground aria-expanded:text-foreground"
            : "before:bg-primary-foreground/25 hover:bg-primary-hover aria-expanded:bg-primary-hover",
        )}
        label="Send options"
        heading="While it's working"
        side="top"
        align="end"
        items={() => [
          { label: "Steer now", icon: CornerDownRight, keys: "Enter", disabled: empty, run: onSteer },
          { label: "Queue", icon: Clock, keys: "Alt+Enter", disabled: empty, run: onQueue },
        ]}
      >
        <ChevronDown className="size-3" aria-hidden />
      </MenuButton>
    </div>
  );
}
