/**
 * Chat replies as Markdown, rendered by Streamdown (the streaming Markdown
 * renderer behind Vercel's AI Elements): half-written Markdown renders cleanly
 * while a reply streams, and new words fade in. Code blocks use the editor's
 * own highlighter (one look everywhere, no second highlighter to ship); links
 * open safely in a new tab, and anything but http(s) and mailto stays text.
 */
import { useEffect, useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { Streamdown, type Components } from "streamdown";
import { cn } from "@/lib/utils";
import { Button } from "@/ui/button";
import { Code, langOf } from "../../ui/highlight";

/** A link target that is safe to open: http(s) and mailto only. */
export function safeHref(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url, location.href);
    return u.protocol === "http:" || u.protocol === "https:" || u.protocol === "mailto:" ? u.href : null;
  } catch {
    return null;
  }
}

export function CopyButton({
  text,
  label,
  className,
  showText = false,
}: {
  text: () => string;
  label: string;
  className?: string;
  showText?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  const Icon = copied ? Check : Copy;
  return (
    <Button
      variant="ghost"
      size={showText ? "sm" : "icon-sm"}
      className={cn("text-muted-foreground", showText && "px-1.5 text-2xs", className)}
      aria-label={copied ? "Copied" : label}
      title={copied ? "Copied" : label}
      onClick={() =>
        void navigator.clipboard.writeText(text()).then(
          () => setCopied(true),
          () => {},
        )
      }
    >
      <Icon className={cn("size-3.5", copied && "text-ok")} aria-hidden />
      {showText && <span aria-hidden>{copied ? "Copied" : "Copy"}</span>}
    </Button>
  );
}

/** Code block: a header with the language and Copy, then the highlighted code (scrolls both ways). */
function CodeBlock({ lang, code }: { lang: string; code: string }) {
  return (
    // `md-code`: a test hook.
    <div className="md-code mt-2.5 overflow-hidden first:mt-0 rounded-lg border bg-muted/60">
      <div className="flex h-7 items-center justify-between gap-2 border-b pr-0.5 pl-2.5 text-2xs text-muted-foreground">
        <span className="truncate font-mono">{lang || "text"}</span>
        <CopyButton text={() => code} label="Copy code" showText className="h-6 hover:bg-background" />
      </div>
      <pre
        tabIndex={0}
        className="m-0 max-h-90 overflow-auto px-3 py-2.5 font-mono text-2xs/[1.6] whitespace-pre outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <Code code={code} lang={langOf(lang)} />
      </pre>
    </div>
  );
}

const textOf = (n: ReactNode): string =>
  typeof n === "string" || typeof n === "number" ? String(n) : Array.isArray(n) ? n.map(textOf).join("") : "";

/** Headings sit under the panel's h2, so a reply's top level is h3. */
/**
 * Space between blocks. While streaming, Streamdown renders each block as its own child (the
 * wrapper's space-y spaces them); a finished reply renders as one, so siblings space themselves.
 */
const GAP = "mt-2.5 first:mt-0";

function Heading({ as: Tag, className, children }: { as: "h3" | "h4" | "h5"; className: string; children?: ReactNode }) {
  return <Tag className={cn("mb-0 font-semibold mt-3.5 first:mt-0", className)}>{children}</Tag>;
}

const COMPONENTS: Components = {
  h1: ({ children }) => (
    <Heading as="h3" className="text-base">
      {children}
    </Heading>
  ),
  h2: ({ children }) => (
    <Heading as="h3" className="text-sm">
      {children}
    </Heading>
  ),
  h3: ({ children }) => (
    <Heading as="h4" className="text-sm">
      {children}
    </Heading>
  ),
  h4: ({ children }) => (
    <Heading as="h5" className="text-xs">
      {children}
    </Heading>
  ),
  h5: ({ children }) => (
    <Heading as="h5" className="text-xs text-muted-foreground">
      {children}
    </Heading>
  ),
  h6: ({ children }) => (
    <Heading as="h5" className="text-xs text-muted-foreground">
      {children}
    </Heading>
  ),
  // Real <strong>/<em> (Streamdown's default is a styled span): screen readers announce emphasis.
  strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
  em: ({ children }) => <em>{children}</em>,
  p: ({ children }) => <p className={cn(GAP, "mb-0")}>{children}</p>,
  ul: ({ children }) => <ul className={cn(GAP, "mb-0 list-disc space-y-1 pl-4.5 marker:text-muted-foreground")}>{children}</ul>,
  ol: ({ children }) => <ol className={cn(GAP, "mb-0 list-decimal space-y-1 pl-5 marker:text-muted-foreground")}>{children}</ol>,
  li: ({ children }) => <li className="pl-0.5 [&>p]:mt-0">{children}</li>,
  blockquote: ({ children }) => <blockquote className={cn(GAP, "mb-0 border-l-2 pl-3 text-muted-foreground")}>{children}</blockquote>,
  hr: () => <hr className={cn(GAP, "mb-0 border-border")} />,
  a: ({ href, children }) => {
    const safe = safeHref(href);
    if (!safe) return <span>{children}</span>;
    return (
      <a href={safe} target="_blank" rel="noopener noreferrer" className="text-primary-text underline underline-offset-2">
        {children}
      </a>
    );
  },
  table: ({ children }) => (
    <div className={cn(GAP, "overflow-x-auto rounded-lg border")}>
      <table className="w-full border-collapse text-xs">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border-b bg-muted/60 px-2 py-1 text-left font-semibold">{children}</th>,
  td: ({ children }) => <td className="border-b px-2 py-1 align-top">{children}</td>,
  inlineCode: ({ children }) => <code className="rounded-sm bg-muted px-1 py-px font-mono text-[0.92em]">{children}</code>,
  // Fenced blocks (Streamdown marks them with data-block).
  code: ({ className, children }) => {
    const lang = /language-([\w+-]+)/.exec(String(className ?? ""))?.[1] ?? "";
    return <CodeBlock lang={lang} code={textOf(children as ReactNode).replace(/\n$/, "")} />;
  },
};

/** A Markdown reply; `streaming`: it's still arriving (repair half-written Markdown, fade new words in). */
export function Markdown({ text, streaming = false, className }: { text: string; streaming?: boolean; className?: string }) {
  return (
    // `md`: a test hook.
    <Streamdown
      // Block spacing (Streamdown's default space-y-4 is roomy for a narrow column).
      className={cn("md min-w-0 space-y-2.5 text-sm/relaxed wrap-anywhere", className)}
      mode={streaming ? "streaming" : "static"}
      isAnimating={streaming}
      animated={{ animation: "fadeIn", duration: 220, sep: "word" }}
      components={COMPONENTS}
      controls={false}
      linkSafety={{ enabled: false }}
    >
      {text}
    </Streamdown>
  );
}

/** One line of Markdown without blocks (e.g. an error message that mentions `a command`). */
export function InlineMarkdown({ text }: { text: string }) {
  return (
    <Streamdown
      className="md-inline inline"
      mode="static"
      components={{ ...COMPONENTS, p: ({ children }) => <>{children}</> }}
      controls={false}
      linkSafety={{ enabled: false }}
    >
      {text}
    </Streamdown>
  );
}
