/** What the Settings pages are built from: sections of rows, a value to copy, a dot for a state. */
import { useState, type ReactNode } from "react";
import { Check, Copy } from "@/ui/icons";
import { Button } from "@/ui/button";
import { Code, type Lang } from "@/ui/highlight";
import { cn } from "../lib/utils";

/** A run of rows under an optional small heading. */
export function Section({ title, action, children }: { title?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col">
      {(title || action) && (
        <div className="flex h-8 items-center justify-between gap-2 border-b pointer-coarse:h-11">
          {title && <h3 className="m-0 text-xs font-medium text-muted-foreground">{title}</h3>}
          {action}
        </div>
      )}
      <div className="flex flex-col divide-y">{children}</div>
    </section>
  );
}

/**
 * One setting: its name (and, rarely, a short note) on the left, the control in a fixed column on
 * the right (`below`: under it, for things as wide as a command; `action`: only as wide as its buttons).
 * On a phone the column goes under the name too, but for a choice from a list (`pick`), which is what's picked at the
 * end of the same line. `htmlFor` makes the name the control's label.
 */
export function Row({
  title,
  description,
  htmlFor,
  below,
  action,
  pick,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  htmlFor?: string;
  below?: boolean;
  action?: boolean;
  pick?: boolean;
  children?: ReactNode;
}) {
  const Title = htmlFor ? "label" : "p";
  return (
    <div
      className={cn(
        "group/row flex min-h-12 gap-x-6 gap-y-2 py-2",
        below ? "flex-col py-3" : "items-center",
        !below && !action && children && "max-sm:flex-col max-sm:items-stretch max-sm:py-3",
        // Its note goes under both, as wide as the page.
        pick && "phone-tall:grid phone-tall:grid-cols-[auto_minmax(0,1fr)] phone-tall:items-center phone-tall:gap-y-0 phone-tall:py-2",
      )}
      data-pick={pick || undefined}
    >
      <div className={cn("flex min-w-0 flex-1 flex-col gap-0.5", pick && "phone-tall:contents")}>
        <Title htmlFor={htmlFor} className="m-0 flex min-w-0 items-center gap-2 text-sm">
          {title}
        </Title>
        {description && (
          <div
            className={cn(
              "m-0 text-xs text-muted-foreground",
              pick && "phone-tall:order-last phone-tall:col-span-2 phone-tall:-mt-1.5 phone-tall:pb-1.5",
            )}
          >
            {description}
          </div>
        )}
      </div>
      {children && (
        <div
          className={cn(
            "flex min-w-0 items-center gap-2",
            below ? "w-full" : action ? "flex-none" : "w-72 flex-none max-sm:w-full phone-wide:w-56",
            pick && "phone-tall:w-auto phone-tall:justify-end",
          )}
        >
          {children}
        </div>
      )}
    </div>
  );
}

/** Code to paste somewhere, with a copy button. */
export function CopyField({ code, lang, label }: { code: string; lang: Lang; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="flex min-h-8 w-full min-w-0 items-start rounded-md bg-muted pl-2.5">
      <Code code={code} lang={lang} className="min-w-0 flex-1 py-1.5 text-code/5 wrap-anywhere whitespace-pre-wrap select-all" />
      <Button
        variant="ghost"
        size="icon"
        className="flex-none text-muted-foreground"
        aria-label={`Copy ${label}`}
        title={copied ? "Copied" : "Copy"}
        onClick={() => void copy()}
      >
        {copied ? <Check /> : <Copy />}
      </Button>
    </div>
  );
}

/** A small round dot for a state: ready (green), not yet, or checking. */
export const Dot = ({ tone }: { tone: "ok" | "off" | "busy" }) => (
  <span
    aria-hidden
    className={cn(
      "size-2 flex-none rounded-full",
      tone === "ok" ? "bg-ok" : tone === "off" ? "bg-destructive" : "animate-pulse bg-muted-foreground motion-reduce:animate-none",
    )}
  />
);
