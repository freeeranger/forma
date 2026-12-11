/**
 * A small Markdown renderer for chat replies. It builds React elements, never
 * HTML strings, so model output can't inject markup; links are kept only for
 * http(s) and mailto. It tolerates half-written Markdown: while a reply
 * streams, the last block closes open emphasis and code at the end and hides
 * link syntax until the link is complete, so text doesn't flash raw markers.
 */
import { Fragment, memo, useEffect, useMemo, useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/ui/button";
import { Code, langOf } from "../../ui/highlight";

type Align = "left" | "right" | "center" | undefined;
type Block = { src?: string } & (
  | { t: "p"; text: string }
  /** `tag`: the HTML level, set per reply so its top heading sits right under the panel's h2. */
  | { t: "h"; level: number; text: string; tag?: number }
  | { t: "code"; lang: string; code: string }
  | { t: "quote"; blocks: Block[] }
  | { t: "list"; ordered: boolean; start: number; tight: boolean; items: Block[][] }
  | { t: "table"; head: string[]; align: Align[]; rows: string[][] }
  | { t: "hr" }
);

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/;
const HEADING = /^ {0,3}(#{1,6})(?:\s+(.*?))?(?:\s+#+)?\s*$/;
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}\s*$/;
const QUOTE = /^ {0,3}> ?(.*)$/;
const ITEM = /^( *)([-*+]|\d{1,9}[.)])(?:[ \t]+(.*)|$)/;
const TABLE_SEP = /^ *\|? *:?-+:? *(?:\| *:?-+:? *)*\|? *$/;

const indentOf = (s: string) => s.length - s.trimStart().length;
const startsBlock = (l: string) => FENCE.test(l) || HEADING.test(l) || HR.test(l) || QUOTE.test(l) || ITEM.test(l);

function cells(row: string): string[] {
  let r = row.trim();
  if (r.startsWith("|")) r = r.slice(1);
  if (r.endsWith("|") && !r.endsWith("\\|")) r = r.slice(0, -1);
  return r.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
}

function parseList(lines: string[], i: number): [Block, number] {
  const first = ITEM.exec(lines[i])!;
  const ordered = /\d/.test(first[2]);
  const base = first[1].length;
  const items: string[][] = [];
  let content = 0; // where the current item's text starts; deeper lines belong to it
  let tight = true;
  let blank = false;
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) {
      blank = true;
      continue;
    }
    const m = ITEM.exec(line);
    if (m && m[1].length <= base) {
      if (/\d/.test(m[2]) !== ordered) break;
      if (blank && items.length) tight = false;
      items.push([m[3] ?? ""]);
      content = m[1].length + m[2].length + 1;
    } else if (indentOf(line) > base) {
      if (blank) {
        items[items.length - 1].push("");
        tight = false;
      }
      items[items.length - 1].push(line.slice(Math.min(indentOf(line), content)));
    } else if (!blank && !startsBlock(line)) {
      items[items.length - 1].push(line); // a lazy continuation of the item's paragraph
    } else break;
    blank = false;
  }
  const start = ordered ? parseInt(first[2], 10) : 1;
  return [{ t: "list", ordered, start, tight, items: items.map((it) => parseBlocks(it)) }, i];
}

function parseBlocks(lines: string[]): Block[] {
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const from = i;
    const add = (b: Block) => out.push({ ...b, src: lines.slice(from, i).join("\n") });
    let m: RegExpExecArray | null;
    if (!line.trim()) {
      i++;
    } else if ((m = FENCE.exec(line))) {
      const fence = m[1];
      const indent = indentOf(line);
      const body: string[] = [];
      // An unclosed fence runs to the end: that's what a streaming code block looks like.
      for (i++; i < lines.length; i++) {
        const l = lines[i].trim();
        if (l.length >= fence.length && l === fence[0].repeat(l.length)) {
          i++;
          break;
        }
        body.push(lines[i].slice(Math.min(indent, indentOf(lines[i]))));
      }
      add({ t: "code", lang: m[2], code: body.join("\n") });
    } else if (HR.test(line)) {
      i++;
      add({ t: "hr" });
    } else if ((m = HEADING.exec(line))) {
      i++;
      add({ t: "h", level: m[1].length, text: m[2] ?? "" });
    } else if (QUOTE.test(line)) {
      const inner: string[] = [];
      for (; i < lines.length && (m = QUOTE.exec(lines[i])); i++) inner.push(m[1]);
      add({ t: "quote", blocks: parseBlocks(inner) });
    } else if (ITEM.test(line)) {
      const [list, next] = parseList(lines, i);
      i = next;
      add(list);
    } else if (line.includes("|") && i + 1 < lines.length && lines[i + 1].includes("|") && TABLE_SEP.test(lines[i + 1])) {
      const head = cells(line);
      const align = cells(lines[i + 1]).map((c): Align => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : c.startsWith(":") ? "left" : undefined));
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes("|"); i++) rows.push(cells(lines[i]));
      add({ t: "table", head, align, rows });
    } else {
      const para: string[] = [];
      for (; i < lines.length && lines[i].trim() && (i === from || !startsBlock(lines[i])); i++) para.push(lines[i].trim());
      add({ t: "p", text: para.join("\n") });
    }
  }
  return out;
}

export function parseMarkdown(text: string): Block[] {
  return parseBlocks(text.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n"));
}

/** Only web and mail links; anything else (javascript:, data:, relative paths) renders as plain text. */
export function safeHref(url: string): string | null {
  const u = url.trim();
  if (/^mailto:[^\s<>"]+$/i.test(u)) return u;
  if (!/^https?:\/\//i.test(u)) return null;
  try {
    const parsed = new URL(u);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}

const PUNCT = /[!-/:-@[-`{-~]/;
const isSpace = (c: string | undefined) => c === undefined || /\s/.test(c);
const isWord = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);
const runAt = (s: string, i: number, c: string) => {
  let j = i;
  while (s[j] === c) j++;
  return j - i;
};

/** Index of a run of exactly n backticks at or after `from`, or -1. */
function findTicks(s: string, n: number, from: number): number {
  for (let j = s.indexOf("`", from); j >= 0; j = s.indexOf("`", j)) {
    const r = runAt(s, j, "`");
    if (r === n) return j;
    j += r;
  }
  return -1;
}

/** Closing delimiter run for emphasis, skipping code spans and escapes, or -1. */
function findClose(s: string, c: string, n: number, from: number): number {
  for (let j = from; j < s.length; j++) {
    const ch = s[j];
    if (ch === "\\") j++;
    else if (ch === "`") {
      const r = runAt(s, j, "`");
      const end = findTicks(s, r, j + r);
      j = end >= 0 ? end + r - 1 : j + r - 1;
    } else if (ch === c) {
      const r = runAt(s, j, c);
      if (r === n && j > from && !isSpace(s[j - 1]) && (c !== "_" || !isWord(s[j + r]))) return j;
      j += r - 1;
    }
  }
  return -1;
}

/** Index of the bracket that closes the one at `open`, or -1. */
function matchClose(s: string, open: number, o: string, c: string): number {
  let depth = 0;
  for (let j = open; j < s.length; j++) {
    const ch = s[j];
    if (ch === "\\") j++;
    else if (ch === "\n" && o === "(") return -1;
    else if (ch === o) depth++;
    else if (ch === c && --depth === 0) return j;
  }
  return -1;
}

const URL_RE = /https?:\/\/[^\s<>]+/iy;
/** Drop trailing punctuation a bare URL rarely ends with, and a ")" that closes surrounding text. */
function trimUrl(url: string): string {
  let u = url.replace(/[.,:;!?*_~'"]+$/, "");
  while (u.endsWith(")") && (u.match(/\(/g)?.length ?? 0) < (u.match(/\)/g)?.length ?? 0)) u = u.slice(0, -1).replace(/[.,:;!?*_~'"]+$/, "");
  return u;
}

const link = (href: string, key: number, children: ReactNode) => (
  <a
    key={key}
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    className="rounded-xs text-primary-text underline underline-offset-2 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring"
  >
    {children}
  </a>
);

/** Inline Markdown to React nodes. `partial`: the text may stop mid-construct (a streaming reply). */
function inline(src: string, partial: boolean, links = true): ReactNode[] {
  const out: ReactNode[] = [];
  let buf = "";
  let key = 0;
  const flush = () => {
    buf.split("\n").forEach((line, j) => {
      if (j) out.push(<br key={key++} />);
      if (line) out.push(line);
    });
    buf = "";
  };
  const emit = (node: ReactNode) => {
    flush();
    out.push(<Fragment key={key++}>{node}</Fragment>);
  };

  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === "\\" && PUNCT.test(src[i + 1] ?? "")) {
      buf += src[i + 1];
      i += 2;
    } else if (c === "`") {
      const n = runAt(src, i, "`");
      const close = findTicks(src, n, i + n);
      if (close >= 0 || (partial && i + n < src.length)) {
        const code = src.slice(i + n, close >= 0 ? close : undefined);
        emit(<code className="rounded-sm bg-muted px-1 py-px text-2xs">{/^ .* $/.test(code) ? code.slice(1, -1) : code}</code>);
        i = close >= 0 ? close + n : src.length;
      } else {
        if (!partial) buf += "`".repeat(n);
        i += n;
      }
    } else if (c === "*" || c === "_" || c === "~") {
      const n = runAt(src, i, c);
      const canOpen = n <= 3 && (c !== "~" || n === 2) && !isSpace(src[i + n]) && !(c === "_" && isWord(src[i - 1]));
      const close = canOpen ? findClose(src, c, n, i + n) : -1;
      if (close >= 0 || (canOpen && partial)) {
        let node: ReactNode = inline(src.slice(i + n, close >= 0 ? close : undefined), partial && close < 0, links);
        if (c === "~") node = <del>{node}</del>;
        else {
          if (n !== 2) node = <em>{node}</em>;
          if (n >= 2) node = <strong>{node}</strong>;
        }
        emit(node);
        i = close >= 0 ? close + n : src.length;
      } else {
        // A marker at the very end of a streaming reply is probably about to open something.
        if (!(partial && i + n === src.length)) buf += c.repeat(n);
        i += n;
      }
    } else if (c === "[" || (c === "!" && src[i + 1] === "[")) {
      const open = c === "!" ? i + 1 : i;
      const close = matchClose(src, open, "[", "]");
      const label = close >= 0 ? src.slice(open + 1, close) : "";
      const end = close >= 0 && src[close + 1] === "(" ? matchClose(src, close + 1, "(", ")") : -1;
      if (end >= 0) {
        const dest = src.slice(close + 2, end).trim();
        const href = links ? safeHref(dest.startsWith("<") ? dest.slice(1, dest.indexOf(">") >>> 0) : dest.split(/\s/)[0]) : null;
        // Images aren't loaded (privacy, CSP): their alt text stands in, linked when the URL is safe.
        const text = c === "!" ? label : inline(label, false, false);
        emit(href ? link(href, 0, text) : text);
        i = end + 1;
      } else if (partial && close >= 0 && (close === src.length - 1 || src[close + 1] === "(")) {
        emit(inline(label, false, false)); // a link still arriving: show its text, not its syntax
        i = src.length;
      } else {
        buf += src.slice(i, open + 1);
        i = open + 1;
      }
    } else if (c === "<" && links && /^<(?:https?|mailto):[^\s<>]+>/i.test(src.slice(i, i + 2048))) {
      const end = src.indexOf(">", i);
      const url = src.slice(i + 1, end);
      const href = safeHref(url);
      emit(href ? link(href, 0, url.replace(/^mailto:/i, "")) : url);
      i = end + 1;
    } else if ((c === "h" || c === "H") && links && !isWord(src[i - 1])) {
      URL_RE.lastIndex = i;
      const m = URL_RE.exec(src);
      const url = m ? trimUrl(m[0]) : "";
      const href = url ? safeHref(url) : null;
      if (href) {
        emit(link(href, 0, url));
        i += url.length;
      } else {
        buf += c;
        i++;
      }
    } else {
      buf += c;
      i++;
    }
  }
  flush();
  return out;
}

/** A copy-to-clipboard button that says "Copied" for a moment. */
export function CopyButton({ text, label, className, showText = false }: { text: () => string; label: string; className?: string; showText?: boolean }) {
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
      onClick={() => void navigator.clipboard.writeText(text()).then(() => setCopied(true), () => {})}
    >
      <Icon className={cn("size-3.5", copied && "text-ok")} aria-hidden />
      {showText && <span aria-hidden>{copied ? "Copied" : "Copy"}</span>}
    </Button>
  );
}

/** Code block: a header with the language and Copy, then the highlighted code (scrolls both ways). */
function CodeBlock({ lang, code }: { lang: string; code: string }) {
  return (
    <div className="md-code overflow-hidden rounded-md border bg-muted">
      <div className="md-code-head flex h-7 items-center justify-between gap-2 border-b pr-0.5 pl-2.5 text-2xs text-muted-foreground">
        <span className="truncate font-mono">{lang || "text"}</span>
        <CopyButton text={() => code} label="Copy code" showText className="md-copy h-6 hover:bg-background" />
      </div>
      <pre
        tabIndex={0}
        className="m-0 max-h-90 overflow-auto px-2.5 py-2 font-mono text-2xs/[1.6] whitespace-pre outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <Code code={code} lang={langOf(lang)} />
      </pre>
    </div>
  );
}

function renderBlocks(blocks: Block[], partial: boolean, tight = false): ReactNode {
  return blocks.map((b, i) => <Fragment key={i}>{renderBlock(b, partial && i === blocks.length - 1, tight)}</Fragment>);
}

/** By the Markdown level: # and ## read as section titles, ### as a subhead, deeper ones quieter. */
const HEADING_CLASS = ["", "mt-2 text-sm", "mt-2 text-sm", "mt-1.5 text-xs", "mt-1 text-xs text-muted-foreground"];

function renderBlock(b: Block, partial: boolean, tight = false): ReactNode {
  switch (b.t) {
    case "p":
      return tight ? <span className="md-line block">{inline(b.text, partial)}</span> : <p className="m-0">{inline(b.text, partial)}</p>;
    case "h": {
      const Tag = `h${b.tag ?? Math.min(6, b.level + 2)}` as "h3";
      return <Tag className={cn("leading-snug font-semibold first:mt-0", HEADING_CLASS[Math.min(4, b.level)])}>{inline(b.text, partial)}</Tag>;
    }
    case "hr":
      return <hr className="my-1 border-0 border-t" />;
    case "code":
      return <CodeBlock lang={b.lang} code={b.code} />;
    case "quote":
      return <blockquote className="m-0 flex flex-col gap-2 border-l-2 pl-2.5 text-muted-foreground">{renderBlocks(b.blocks, partial)}</blockquote>;
    case "list": {
      // Tailwind's reset drops list markers: put them back, muted, with room for "10."
      const items = b.items.map((it, j) => (
        <li key={j} className={cn("pl-0.5 marker:text-muted-foreground", !b.tight && "[&>*+*]:mt-1.5")}>
          {renderBlocks(it, partial && j === b.items.length - 1, b.tight)}
        </li>
      ));
      const cls = cn("m-0 flex flex-col pl-5", b.tight ? "gap-0.5" : "gap-1.5", "[li_&]:mt-0.5");
      return b.ordered
        ? <ol start={b.start === 1 ? undefined : b.start} className={cn(cls, "list-decimal marker:tabular-nums")}>{items}</ol>
        : <ul className={cn(cls, "list-disc [li_&]:list-[circle]")}>{items}</ul>;
    }
    case "table":
      return (
        <div className="md-table overflow-x-auto rounded-md border outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring" tabIndex={0}>
          <table className="w-full border-collapse text-2xs">
            <thead className="bg-muted">
              <tr>{b.head.map((h, j) => <th key={j} className="border-b px-2 py-1 font-semibold not-last:border-r" style={{ textAlign: b.align[j] ?? "left" }}>{inline(h, false)}</th>)}</tr>
            </thead>
            <tbody>{b.rows.map((r, j) => (
              <tr key={j} className="not-last:border-b">
                {b.head.map((_, k) => <td key={k} className="px-2 py-1 align-top not-last:border-r" style={{ textAlign: b.align[k] }}>{inline(r[k] ?? "", false)}</td>)}
              </tr>
            ))}</tbody>
          </table>
        </div>
      );
  }
}

// Finished blocks keep their source text, so only the block still streaming re-renders.
const BlockView = memo(
  ({ block, partial }: { block: Block; partial: boolean }) => <>{renderBlock(block, partial)}</>,
  (a, b) => a.block.src === b.block.src && a.partial === b.partial && tagOf(a.block) === tagOf(b.block),
);

const tagOf = (b: Block) => (b.t === "h" ? b.tag : undefined);

export function Markdown({ text, streaming = false, className }: { text: string; streaming?: boolean; className?: string }) {
  const blocks = useMemo(() => {
    const parsed = parseMarkdown(text);
    // The panel's title is an h2: the reply's biggest heading becomes an h3, and the rest follow from there.
    const top = Math.min(...parsed.map((b) => (b.t === "h" ? b.level : 7)));
    return parsed.map((b) => (b.t === "h" ? { ...b, tag: Math.min(6, 3 + b.level - top) } : b));
  }, [text]);
  return (
    <div className={cn("md flex min-w-0 flex-col gap-2 text-xs leading-[1.6] wrap-anywhere", className)}>
      {blocks.map((b, i) => <BlockView key={i} block={b} partial={streaming && i === blocks.length - 1} />)}
    </div>
  );
}

/** One line of Markdown without blocks (e.g. an error message that mentions `a command`). */
export function InlineMarkdown({ text }: { text: string }) {
  return <>{inline(text, false)}</>;
}
