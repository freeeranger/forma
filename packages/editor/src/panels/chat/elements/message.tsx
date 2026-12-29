/**
 * Transcript messages: the person's as right-aligned bubbles, the assistant's
 * full width with hover actions, and inline blocks for notices and errors.
 */
import type { ComponentType, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Check, LoaderCircle } from "@/ui/icons";

/** Actions under or beside a message: shown on hover or focus (always on touch screens and on `shown`). */
export function MessageActions({ shown, className, children }: { shown?: boolean; className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        "chat-msg-actions flex flex-none gap-0.5 transition-opacity duration-150",
        !shown && "opacity-0 group-hover/msg:opacity-100 group-focus-within/msg:opacity-100 pointer-coarse:opacity-100",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** `images`: thumbnails of the images sent with it, above the bubble; `from`: where it was written, if not here. */
export function UserMessage({
  text,
  images,
  from,
  actions,
}: {
  text: ReactNode;
  images?: string[];
  from?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="chat-msg is-user group/msg flex min-w-0 flex-col items-end gap-1 pl-8 animate-in fade-in-0 slide-in-from-bottom-1 duration-200">
      <span className="sr-only">You:</span>
      {from}
      {!!images?.length && (
        <div className="chat-msg-images flex flex-wrap justify-end gap-1">
          {images.map((src, i) => (
            <img key={i} src={src} alt={`Attachment ${i + 1}`} className="size-16 rounded-md border bg-muted object-cover" />
          ))}
        </div>
      )}
      <div className="flex min-w-0 max-w-full flex-row-reverse items-end gap-1">
        <div className="chat-bubble min-w-0 rounded-lg bg-muted px-3 py-1.5 text-sm/relaxed whitespace-pre-wrap wrap-anywhere">{text}</div>
        {actions}
      </div>
    </div>
  );
}

/** A message sent while the reply ran, inside it: on its way, then read by the model. */
export function SteerMessage({ text, from, read }: { text: ReactNode; from?: ReactNode; read: boolean }) {
  return (
    <div className="chat-msg is-steer flex min-w-0 flex-col items-end gap-1 pl-8 animate-in fade-in-0 slide-in-from-bottom-1 duration-200">
      <span className="sr-only">You, while it worked:</span>
      {from}
      <div className="chat-bubble min-w-0 max-w-full rounded-lg bg-muted px-3 py-1.5 text-sm/relaxed whitespace-pre-wrap wrap-anywhere shadow-[inset_2px_0_0_var(--color-primary-text)]">
        {text}
      </div>
      <span className="chat-steer-status flex items-center gap-1 text-2xs text-muted-foreground">
        {read ? <Check className="size-3" aria-hidden /> : <LoaderCircle className="size-3 animate-spin" aria-hidden />}
        {read ? "Read while working" : "Waiting for its next step"}
      </span>
    </div>
  );
}

export function AssistantMessage({ children }: { children: ReactNode }) {
  return (
    <div className="chat-msg is-assistant group/msg flex min-w-0 flex-col items-stretch gap-2 animate-in fade-in-0 duration-300">
      <span className="sr-only">Assistant:</span>
      {children}
    </div>
  );
}

/** A quiet line between turns ("Stopped.", "Sonnet 5.5 continues from here"). */
export function Notice({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div
      title={title}
      className="chat-msg is-notice flex items-center gap-2 text-center text-xs text-muted-foreground animate-in fade-in-0 before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border"
    >
      <span className="max-w-[80%] text-balance wrap-anywhere">{children}</span>
    </div>
  );
}

/** An inline block for errors and other stops (usage limit, signed out), with what to do next. */
export function Alert({
  icon: Icon,
  tone,
  title,
  children,
  actions,
}: {
  icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  tone: "error" | "info";
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "chat-msg is-error flex gap-2.5 rounded-lg border p-3 animate-in fade-in-0 slide-in-from-bottom-1 duration-200",
        tone === "error" ? "border-destructive/35 bg-destructive/5" : "bg-muted/60",
      )}
      role="alert"
    >
      <Icon className={cn("mt-0.5 size-4 flex-none", tone === "error" ? "text-destructive-text" : "text-muted-foreground")} aria-hidden />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="m-0 text-sm font-semibold">{title}</p>
        {children && <div className="chat-error-detail text-xs/relaxed text-muted-foreground wrap-anywhere">{children}</div>}
        {actions && <div className="mt-1.5 flex flex-wrap gap-1.5">{actions}</div>}
      </div>
    </div>
  );
}
