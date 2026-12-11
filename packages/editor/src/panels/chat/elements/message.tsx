/**
 * Transcript messages: the person's as right-aligned bubbles, the assistant's
 * full width with hover actions, and inline blocks for notices and errors.
 */
import type { ComponentType, ReactNode } from "react";
import { cn } from "@/lib/utils";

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

export function UserMessage({ text, actions }: { text: string; actions?: ReactNode }) {
  return (
    <div className="chat-msg is-user group/msg flex min-w-0 flex-row-reverse items-end gap-1 pl-6">
      <span className="sr-only">You:</span>
      <div className="chat-bubble min-w-0 rounded-lg bg-primary-soft px-2.5 py-1.5 text-xs/[1.5] whitespace-pre-wrap wrap-anywhere">{text}</div>
      {actions}
    </div>
  );
}

export function AssistantMessage({ children }: { children: ReactNode }) {
  return (
    <div className="chat-msg is-assistant group/msg flex min-w-0 flex-col items-stretch gap-1.5">
      <span className="sr-only">Assistant:</span>
      {children}
    </div>
  );
}

/** A quiet line between turns ("Stopped.", "Started a new conversation…"). */
export function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="chat-msg is-notice flex items-center gap-2 text-center text-2xs text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
      <span className="max-w-[80%]">{children}</span>
    </div>
  );
}

/** An inline block for errors and other stops (usage limit, signed out), with what to do next. */
export function Alert({ icon: Icon, tone, title, children, actions }: {
  icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  tone: "error" | "info";
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "chat-msg is-error flex gap-2 rounded-lg border p-2.5",
        tone === "error" ? "border-destructive/35 bg-destructive/5" : "bg-muted/60",
      )}
      role="alert"
    >
      <Icon className={cn("mt-px size-3.5 flex-none", tone === "error" ? "text-destructive" : "text-muted-foreground")} aria-hidden />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="m-0 text-xs font-semibold">{title}</p>
        {children && <div className="chat-error-detail text-2xs/[1.5] text-muted-foreground wrap-anywhere">{children}</div>}
        {actions && <div className="mt-1.5 flex flex-wrap gap-1.5">{actions}</div>}
      </div>
    </div>
  );
}
