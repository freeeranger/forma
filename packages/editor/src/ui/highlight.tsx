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

/** A token rule: a pattern anchored at the current position, and the token's kind (or a function choosing it). */
type Rule = [RegExp, string | undefined | ((m: RegExpExecArray, rest: string) => string | undefined)];

/** Tokenize with the first rule that matches at each position; a character no rule takes is plain text. */
function lex(src: string, rules: Rule[], out: Tok[]) {
  let i = 0;
  while (i < src.length) {
    const rest = src.slice(i);
    let len = 0;
    for (const [re, kind] of rules) {
      const m = re.exec(rest);
      if (!m?.[0]) continue;
      const c = typeof kind === "function" ? kind(m, rest) : kind;
      out.push(c ? { t: m[0], c } : { t: m[0] });
      len = m[0].length;
      break;
    }
    if (!len) {
      out.push({ t: rest[0] });
      len = 1;
    }
    i += len;
  }
}

const CSS_VALUE: Rule[] = [
  [/^\/\*[\s\S]*?(\*\/|$)/, "comment"],
  [/^("(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?)/, "string"],
  [/^var(?=\()/, "fn"],
  [/^--[\w-]+/, "var"],
  [COLOR, "color"],
  [/^[a-zA-Z-]+(?=\()/, "fn"],
  [NUMBER, "number"],
  [/^!important\b/, "keyword"],
  [/^[a-zA-Z_][\w-]*/, "value"],
  [/^[(),/:;{}]/, "punct"],
];

/** A CSS value: functions, var(--x), colors, numbers with units, strings, !important. */
function cssValue(src: string, out: Tok[]) {
  lex(src, CSS_VALUE, out);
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
  for (let i = 0; i < src.length; ) i += htmlToken(src.slice(i), out);
}

/** The HTML token at the start of `rest` (pushed to `out`); returns its length. */
function htmlToken(rest: string, out: Tok[]): number {
  const comment = /^<!--[\s\S]*?(-->|$)/.exec(rest);
  if (comment) {
    out.push({ t: comment[0], c: "comment" });
    return comment[0].length;
  }
  const style = /^<style\b[^>]*>([\s\S]*?)(<\/style>|$)/i.exec(rest);
  if (style) {
    tag(style[0].slice(0, style[0].length - style[1].length - style[2].length), out);
    css(style[1], out);
    if (style[2]) tag(style[2], out);
    return style[0].length;
  }
  const element = /^<\/?[a-zA-Z][\w-]*(?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"?|'[^']*'?|[^\s>]+))?)*\s*\/?>?/.exec(rest);
  if (element) {
    tag(element[0], out);
    return element[0].length;
  }
  const entity = /^&[#\w]+;/.exec(rest);
  if (entity) {
    out.push({ t: entity[0], c: "keyword" });
    return entity[0].length;
  }
  const text = /^[^<&]+|^[<&]/.exec(rest)!;
  out.push({ t: text[0], c: "text" });
  return text[0].length;
}

function tag(src: string, out: Tok[]) {
  const head = /^(<\/?)([a-zA-Z][\w-]*)/.exec(src);
  if (!head) return void out.push({ t: src });
  out.push({ t: head[1], c: "punct" }, { t: head[2], c: "tag" });
  const re = /(\s+)([^\s=>/]+)(?:(\s*=\s*)("[^"]*"?|'[^']*'?|[^\s>]+))?|(\s*\/?>)|([\s\S]+?)/g;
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

const JS_KEYWORDS =
  /^(const|let|var|function|return|if|else|for|while|import|export|from|default|class|new|async|await|true|false|null|undefined|typeof|interface|type)\b/;
const jsRules = (json: boolean): Rule[] => [
  [/^\/\/[^\n]*|^\/\*[\s\S]*?(\*\/|$)/, "comment"],
  // A JSON key ("name": …) reads differently from a string value.
  [
    /^("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|`(?:[^`\\]|\\.)*`?)/,
    (m, rest) => (json && /^\s*:/.test(rest.slice(m[0].length)) ? "prop" : "string"),
  ],
  [/^-?\d+\.?\d*(e[+-]?\d+)?/i, "number"],
  [JS_KEYWORDS, "keyword"],
  [/^[A-Za-z_$][\w$]*(?=\s*\()/, "fn"],
  [/^[A-Za-z_$][\w$]*/, undefined],
  [/^[{}()[\].,;:=<>+\-*/!?&|]/, "punct"],
];
const JS = jsRules(false);
const JSON_RULES = jsRules(true);

function js(src: string, out: Tok[], json = false) {
  lex(src, json ? JSON_RULES : JS, out);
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
    return (
      <span key={i} className={`hl-${tok.c}`}>
        {tok.t}
      </span>
    );
  });
}

/** Highlighted code: inline (a command, a property) or a block (wrap it in <pre>). */
export function Code({ code, lang, className }: { code: string; lang: Lang; className?: string }) {
  return <code className={`hl${className ? ` ${className}` : ""}`}>{highlight(code, lang)}</code>;
}

const TEXT = "m-0 px-2.5 py-2 font-mono text-code/normal tracking-normal whitespace-pre [tab-size:2]";

/**
 * An editable, highlighted code box: a transparent textarea over the highlighted text,
 * kept scrolled together (the textarea stays the real control for typing, selection and screen readers).
 */
export function CodeEditor({
  value,
  onChange,
  lang,
  ariaLabel,
  readOnly,
  onKeyDown,
}: {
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
      <pre ref={under} className={cn(TEXT, "code-editor-under pointer-events-none absolute inset-0 overflow-hidden")} aria-hidden>
        <code className="hl">
          {highlight(value, lang, { swatches: false })}
          {"\n"}
        </code>
      </pre>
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
