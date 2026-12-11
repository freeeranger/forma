/**
 * Syntax highlighting for code shown in the editor (Code tab, CSS and
 * attribute fields, tokens.css, chat replies, commands). Small hand-written
 * tokenizers for the languages that appear here, building React elements
 * (never HTML strings), with colors from --hl-* tokens in styles/index.css.
 * Colors get a small swatch, so a value reads at a glance.
 */
import { cn } from "@/lib/utils";
import { useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";

export type Lang = "html" | "css" | "css-value" | "css-decls" | "js" | "json" | "shell" | "text";
type Tok = { t: string; c?: string };

const COLOR = /^(#[0-9a-fA-F]{3,8}\b|(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\([^()]*\))/;
const NUMBER = /^-?(\d+\.?\d*|\.\d+)(px|rem|em|%|vh|vw|vmin|vmax|ch|ex|fr|deg|turn|rad|s|ms|dpi|x)?(?![\w-])/;

/** A CSS value: functions, var(--x), colors, numbers with units, strings, !important. */
function cssValue(src: string, out: Tok[]) {
  let i = 0;
  while (i < src.length) {
    const rest = src.slice(i);
    let m: RegExpExecArray | null;
    if ((m = /^\/\*[\s\S]*?(\*\/|$)/.exec(rest))) out.push({ t: m[0], c: "comment" });
    else if ((m = /^("(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?)/.exec(rest))) out.push({ t: m[0], c: "string" });
    else if ((m = /^var(?=\()/.exec(rest))) out.push({ t: m[0], c: "fn" });
    else if ((m = /^--[\w-]+/.exec(rest))) out.push({ t: m[0], c: "var" });
    else if ((m = COLOR.exec(rest))) out.push({ t: m[0], c: "color" });
    else if ((m = /^[a-zA-Z-]+(?=\()/.exec(rest))) out.push({ t: m[0], c: "fn" });
    else if ((m = NUMBER.exec(rest))) out.push({ t: m[0], c: "number" });
    else if ((m = /^!important\b/.exec(rest))) out.push({ t: m[0], c: "keyword" });
    else if ((m = /^[a-zA-Z_][\w-]*/.exec(rest))) out.push({ t: m[0], c: "value" });
    else if ((m = /^[(),/:;{}]/.exec(rest))) out.push({ t: m[0], c: "punct" });
    else m = /^[^]/.exec(rest)! as RegExpExecArray, out.push({ t: m[0] });
    i += m[0].length;
  }
}

/** Declarations: `prop: value; prop: value` (a style attribute, or inside a rule). */
function cssDecls(src: string, out: Tok[]) {
  const parts = src.split(/(;)/);
  for (const part of parts) {
    if (part === ";") {
      out.push({ t: ";", c: "punct" });
      continue;
    }
    const m = /^(\s*)(--[\w-]+|[a-zA-Z-]+)(\s*:)([\s\S]*)$/.exec(part);
    if (!m) {
      cssValue(part, out);
      continue;
    }
    out.push({ t: m[1] }, { t: m[2], c: m[2].startsWith("--") ? "var" : "prop" }, { t: m[3], c: "punct" });
    cssValue(m[4], out);
  }
}

/** A stylesheet: what comes before "{" is a selector or at-rule; what comes before "}" is declarations. */
function css(src: string, out: Tok[]) {
  let i = 0;
  let depth = 0;
  const prelude = (chunk: string) => {
    const a = /^(\s*)(@[\w-]+)([\s\S]*)$/.exec(chunk);
    if (a) {
      out.push({ t: a[1] }, { t: a[2], c: "keyword" });
      cssValue(a[3], out);
    } else out.push({ t: chunk, c: chunk.trim() ? "selector" : undefined });
  };
  while (i < src.length) {
    const rest = src.slice(i);
    const comment = /^\/\*[\s\S]*?(\*\/|$)/.exec(rest);
    if (comment) {
      out.push({ t: comment[0], c: "comment" });
      i += comment[0].length;
      continue;
    }
    if (rest[0] === "{" || rest[0] === "}") {
      out.push({ t: rest[0], c: "punct" });
      depth = Math.max(0, depth + (rest[0] === "{" ? 1 : -1));
      i++;
      continue;
    }
    const end = rest.search(/[{}]|\/\*/);
    const chunk = end < 0 ? rest : rest.slice(0, end);
    if (rest[chunk.length] === "{") {
      // Nested rules may follow declarations in the same block: "color: red; .child {".
      const cut = depth > 0 ? chunk.lastIndexOf(";") + 1 : 0;
      if (cut) cssDecls(chunk.slice(0, cut), out);
      prelude(chunk.slice(cut));
    } else if (depth > 0) cssDecls(chunk, out);
    else prelude(chunk); // top level without a block: @import …; or stray text
    i += chunk.length;
  }
}

function html(src: string, out: Tok[]) {
  let i = 0;
  while (i < src.length) {
    const rest = src.slice(i);
    let m: RegExpExecArray | null;
    if ((m = /^<!--[\s\S]*?(-->|$)/.exec(rest))) {
      out.push({ t: m[0], c: "comment" });
    } else if ((m = /^<style\b[^>]*>([\s\S]*?)(<\/style>|$)/i.exec(rest))) {
      const open = m[0].slice(0, m[0].length - m[1].length - m[2].length);
      tag(open, out);
      css(m[1], out);
      if (m[2]) tag(m[2], out);
    } else if ((m = /^<\/?[a-zA-Z][\w-]*(?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"?|'[^']*'?|[^\s>]+))?)*\s*\/?>?/.exec(rest))) {
      tag(m[0], out);
    } else if ((m = /^&[#\w]+;/.exec(rest))) {
      out.push({ t: m[0], c: "keyword" });
    } else {
      m = /^[^<&]+|^[<&]/.exec(rest)!;
      out.push({ t: m[0], c: "text" });
    }
    i += m[0].length;
  }
}

function tag(src: string, out: Tok[]) {
  const head = /^(<\/?)([a-zA-Z][\w-]*)/.exec(src);
  if (!head) return void out.push({ t: src });
  out.push({ t: head[1], c: "punct" }, { t: head[2], c: "tag" });
  const re = /(\s+)([^\s=>/]+)(?:(\s*=\s*)("[^"]*"?|'[^']*'?|[^\s>]+))?|(\s*\/?>)|([^]+?)/g;
  re.lastIndex = head[0].length;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    if (m[5]) out.push({ t: m[5], c: "punct" });
    else if (m[6]) out.push({ t: m[6] });
    else {
      out.push({ t: m[1] }, { t: m[2], c: "attr" });
      if (m[3]) {
        out.push({ t: m[3], c: "punct" });
        const v = m[4];
        const q = /^["']/.test(v) ? v[0] : "";
        if (m[2].toLowerCase() === "style" && q) {
          out.push({ t: q, c: "string" });
          cssDecls(v.slice(1, v.endsWith(q) && v.length > 1 ? -1 : undefined), out);
          if (v.length > 1 && v.endsWith(q)) out.push({ t: q, c: "string" });
        } else out.push({ t: v, c: "string" });
      }
    }
  }
}

const JS_KEYWORDS = /^(const|let|var|function|return|if|else|for|while|import|export|from|default|class|new|async|await|true|false|null|undefined|typeof|interface|type)\b/;
function js(src: string, out: Tok[], json = false) {
  let i = 0;
  while (i < src.length) {
    const rest = src.slice(i);
    let m: RegExpExecArray | null;
    if ((m = /^\/\/[^\n]*|^\/\*[\s\S]*?(\*\/|$)/.exec(rest))) out.push({ t: m[0], c: "comment" });
    else if ((m = /^("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|`(?:[^`\\]|\\.)*`?)/.exec(rest))) {
      // A JSON key ("name": …) reads differently from a string value.
      out.push({ t: m[0], c: json && /^\s*:/.test(rest.slice(m[0].length)) ? "prop" : "string" });
    } else if ((m = /^-?\d+\.?\d*(e[+-]?\d+)?/i.exec(rest))) out.push({ t: m[0], c: "number" });
    else if ((m = JS_KEYWORDS.exec(rest))) out.push({ t: m[0], c: "keyword" });
    else if ((m = /^[A-Za-z_$][\w$]*(?=\s*\()/.exec(rest))) out.push({ t: m[0], c: "fn" });
    else if ((m = /^[A-Za-z_$][\w$]*/.exec(rest))) out.push({ t: m[0] });
    else if ((m = /^[{}()[\].,;:=<>+\-*/!?&|]/.exec(rest))) out.push({ t: m[0], c: "punct" });
    else m = /^[^]/.exec(rest)! as RegExpExecArray, out.push({ t: m[0] });
    i += m[0].length;
  }
}

function shell(src: string, out: Tok[]) {
  for (const line of src.split(/(\n)/)) {
    if (line === "\n") {
      out.push({ t: line });
      continue;
    }
    if (/^\s*#/.test(line)) {
      out.push({ t: line, c: "comment" });
      continue;
    }
    let first = true;
    for (const m of line.matchAll(/(\s+)|("[^"]*"?|'[^']*'?)|(\S+)/g)) {
      if (m[1]) out.push({ t: m[1] });
      else if (m[2]) out.push({ t: m[2], c: "string" });
      else {
        const w = m[3];
        const c = first && !/^[$>]$/.test(w) ? "fn" : /^--?[\w-]/.test(w) ? "attr" : /^[a-z]+:\/\//i.test(w) ? "string" : undefined;
        if (!/^[$>]$/.test(w)) first = false;
        out.push({ t: w, c: /^[$>]$/.test(w) ? "punct" : c });
      }
    }
  }
}

export function tokenize(code: string, lang: Lang): Tok[] {
  const out: Tok[] = [];
  if (lang === "html") html(code, out);
  else if (lang === "css") css(code, out);
  else if (lang === "css-value") cssValue(code, out);
  else if (lang === "css-decls") cssDecls(code, out);
  else if (lang === "js") js(code, out);
  else if (lang === "json") js(code, out, true);
  else if (lang === "shell") shell(code, out);
  else out.push({ t: code });
  return out;
}

/** The language for a Markdown fence label ("tsx", "bash", "scss"…). */
export function langOf(label: string | undefined): Lang {
  const l = (label ?? "").toLowerCase();
  if (/^(html?|xml|svg|vue|svelte|jsx|tsx)$/.test(l)) return l === "jsx" || l === "tsx" ? "js" : "html";
  if (/^(css|scss|sass|less)$/.test(l)) return "css";
  if (/^(js|javascript|ts|typescript|mjs|cjs)$/.test(l)) return "js";
  if (l === "json" || l === "jsonc") return "json";
  if (/^(sh|bash|shell|zsh|console|terminal)$/.test(l)) return "shell";
  return "text";
}

/** `swatches: false` where text must keep its exact width (under an editable textarea). */
export function highlight(code: string, lang: Lang, opts: { swatches?: boolean } = {}): ReactNode[] {
  return tokenize(code, lang).map((tok, i) => {
    if (!tok.c || tok.c === "text") return tok.t;
    if (tok.c === "color" && opts.swatches !== false) {
      return (
        <span key={i} className="hl-color">
          <span className="hl-swatch" style={{ background: tok.t }} aria-hidden />
          {tok.t}
        </span>
      );
    }
    return <span key={i} className={`hl-${tok.c}`}>{tok.t}</span>;
  });
}

/** Highlighted code: inline (a command, a property) or a block (wrap it in <pre>). */
export function Code({ code, lang, className }: { code: string; lang: Lang; className?: string }) {
  return <code className={"hl" + (className ? ` ${className}` : "")}>{highlight(code, lang)}</code>;
}

const TEXT = "m-0 px-2.5 py-2 font-mono text-2xs/normal tracking-normal whitespace-pre [tab-size:2]";

/**
 * An editable, highlighted code box: a transparent textarea over the highlighted text,
 * kept scrolled together (the textarea stays the real control for typing, selection and screen readers).
 */
export function CodeEditor({ value, onChange, lang, ariaLabel, readOnly, onKeyDown }: {
  value: string;
  onChange: (v: string) => void;
  lang: Lang;
  ariaLabel: string;
  readOnly?: boolean;
  onKeyDown?: (e: ReactKeyboardEvent<HTMLTextAreaElement>) => void;
}) {
  const under = useRef<HTMLPreElement>(null);
  return (
    // `code-editor*`: test hooks. Both layers must share every text metric, or the highlighting drifts from the caret.
    <div className="code-editor relative rounded-md border border-transparent bg-muted focus-within:border-ring focus-within:bg-background">
      {/* The trailing newline keeps the last line's height when the text ends with one. */}
      <pre ref={under} className={cn(TEXT, "code-editor-under pointer-events-none absolute inset-0 overflow-hidden")} aria-hidden><code className="hl">{highlight(value, lang, { swatches: false })}{"\n"}</code></pre>
      <textarea
        className={cn(
          TEXT,
          "code-editor-input relative block min-h-90 w-full resize-y overflow-auto border-0 bg-transparent text-transparent caret-foreground outline-none",
          "selection:bg-primary/25 selection:text-transparent",
        )}
        wrap="off"
        value={value}
        spellCheck={false}
        aria-label={ariaLabel}
        readOnly={readOnly}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        onScroll={(e) => {
          if (!under.current) return;
          under.current.scrollTop = e.currentTarget.scrollTop;
          under.current.scrollLeft = e.currentTarget.scrollLeft;
        }}
      />
    </div>
  );
}
