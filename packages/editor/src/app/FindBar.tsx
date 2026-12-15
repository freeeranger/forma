/**
 * Find and replace (Mod+F): text on this page. Each match selects its text layer and brings it
 * into view; Replace changes the match in place (the text's own formatting stays), Replace all
 * every match on the page.
 */
import { useEffect, useRef, useState } from "react";
import { childrenOf, getNode, parentOf, type YNode } from "@design/core";
import { ChevronDown, ChevronUp, Search, X } from "@/ui/icons";
import { Button } from "@/ui/button";
import { cn } from "@/lib/utils";
import { revealSelection } from "../commands/editing";
import { isTextLayer } from "../canvas/selection";
import { useChanges } from "../state/changes";
import { doc, LOCAL, undoManager } from "../state/doc";
import { currentFrames } from "../state/page";
import { canEdit, useEditor } from "../state/store";

type Match = { node: string; layer: string; at: number };

/** Text nodes on the page, in order, with the text layer each belongs to. */
function textNodes(): { node: string; layer: string; text: string }[] {
  const out: { node: string; layer: string; text: string }[] = [];
  const visit = (id: string, layer: string | null) => {
    const n = getNode(doc, id) as YNode | undefined;
    if (!n) return;
    if (n.get("type") === "text") {
      const parent = layer ?? parentOf(n);
      if (parent) out.push({ node: id, layer: parent, text: String(n.get("text") ?? "") });
      return;
    }
    // Paragraphs and inline spans belong to the text layer around them.
    const here = layer ?? (isTextLayer(id) ? id : null);
    for (const c of childrenOf(n)?.toArray() ?? []) visit(c, here);
  };
  for (const f of currentFrames()) visit(f, null);
  return out;
}

function findAll(query: string, matchCase: boolean): Match[] {
  if (!query) return [];
  const q = matchCase ? query : query.toLowerCase();
  const out: Match[] = [];
  for (const t of textNodes()) {
    const text = matchCase ? t.text : t.text.toLowerCase();
    for (let i = text.indexOf(q); i >= 0; i = text.indexOf(q, i + q.length)) out.push({ node: t.node, layer: t.layer, at: i });
  }
  return out;
}

export function FindBar() {
  const open = useEditor((s) => s.findOpen);
  if (!open) return null;
  return <FindBarOpen />;
}

function FindBarOpen() {
  useChanges(["any"]);
  const rulers = useEditor((s) => s.rulers);
  const [query, setQuery] = useState("");
  const [replace, setReplace] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const matches = findAll(query, matchCase);
  const current = matches.length ? Math.min(index, matches.length - 1) : -1;
  const editable = canEdit();

  useEffect(() => {
    input.current?.focus();
  }, []);

  const show = (i: number) => {
    const m = matches[i];
    if (!m) return;
    setIndex(i);
    useEditor.getState().select(m.layer);
    requestAnimationFrame(() => revealSelection());
  };
  const step = (d: 1 | -1) => matches.length && show((current + d + matches.length) % matches.length);
  const close = () => {
    useEditor.getState().set({ findOpen: false });
    document.querySelector<HTMLElement>(".viewport")?.focus({ preventScroll: true });
  };

  const replaceIn = (list: Match[]) => {
    if (!editable || !list.length) return;
    // Back to front per node, so earlier positions stay right.
    const byNode = new Map<string, number[]>();
    for (const m of list) byNode.set(m.node, [...(byNode.get(m.node) ?? []), m.at]);
    doc.transact(() => {
      for (const [id, ats] of byNode) {
        const n = getNode(doc, id)!;
        let text = String(n.get("text") ?? "");
        for (const at of ats.sort((a, b) => b - a)) text = text.slice(0, at) + replace + text.slice(at + query.length);
        n.set("text", text);
      }
    }, LOCAL);
    undoManager.stopCapturing();
  };

  return (
    <div
      className={cn(
        "find-bar absolute right-3 z-30 flex w-80 flex-col gap-1 rounded-xl border bg-popover p-1.5 text-xs text-popover-foreground shadow-overlay",
        rulers ? "top-8" : "top-3",
      )}
      role="search"
      aria-label="Find and replace"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          close();
        }
      }}
    >
      <div className="flex items-center gap-1">
        <label className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md bg-muted px-2 has-focus-visible:outline-2 has-focus-visible:outline-solid has-focus-visible:-outline-offset-1 has-focus-visible:outline-ring">
          <Search className="size-3.5 flex-none text-muted-foreground" aria-hidden />
          <input
            ref={input}
            className="find-input min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
            placeholder="Find text"
            aria-label="Find"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                // The first Enter shows the first match; then on through them (Shift: back).
                if (useEditor.getState().selection[0] !== matches[current]?.layer) show(Math.max(0, current));
                else step(e.shiftKey ? -1 : 1);
              }
            }}
          />
          <span className="find-count flex-none text-2xs text-muted-foreground tabular-nums" aria-live="polite">
            {query ? (matches.length ? `${current + 1} of ${matches.length}` : "No results") : ""}
          </span>
        </label>
        <Button
          variant="ghost"
          size="icon-sm"
          className="aria-pressed:bg-accent aria-pressed:text-foreground"
          aria-pressed={matchCase}
          aria-label="Match case"
          title="Match case"
          onClick={() => setMatchCase((v) => !v)}
        >
          <span className="text-2xs font-semibold">Aa</span>
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Previous match"
          title="Previous (Shift+Enter)"
          disabled={!matches.length}
          onClick={() => step(-1)}
        >
          <ChevronUp className="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Next match"
          title="Next (Enter)"
          disabled={!matches.length}
          onClick={() => step(1)}
        >
          <ChevronDown className="size-3.5" />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Close" title="Close (Esc)" onClick={close}>
          <X className="size-3.5" />
        </Button>
      </div>
      {editable && (
        <div className="flex items-center gap-1">
          <input
            className="find-replace h-7 min-w-0 flex-1 rounded-md bg-muted px-2 outline-none placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-1 focus-visible:outline-ring"
            placeholder="Replace with"
            aria-label="Replace with"
            value={replace}
            onChange={(e) => setReplace(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (current >= 0) replaceIn([matches[current]]);
              }
            }}
          />
          <Button variant="outline" size="sm" disabled={current < 0} onClick={() => replaceIn([matches[current]])}>
            Replace
          </Button>
          <Button variant="outline" size="sm" disabled={!matches.length} onClick={() => replaceIn(matches)}>
            All
          </Button>
        </div>
      )}
    </div>
  );
}
