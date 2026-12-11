/**
 * Quick actions (Mod+K): type to run any command, jump to a page or a frame.
 * A combobox with a listbox; arrows move, Enter runs, Escape closes.
 */
import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { FileText, Frame } from "lucide-react";
import { framesOnPage, layerName, listPages } from "@design/core";
import { ACTIONS, available } from "../actions";
import { zoomToSelection } from "../commands";
import { doc } from "../doc";
import { formatKeys } from "../keys";
import { goToPage } from "../page";
import { useEditor } from "../state";
import { Dialog } from "./Dialog";

type Entry = { id: string; label: string; hint: string; keys?: string; icon?: ComponentType<{ size?: number }>; words: string; run: () => void };

function entries(): Entry[] {
  const out: Entry[] = ACTIONS.filter(available).map((a) => ({
    id: a.id, label: a.label, hint: a.group, keys: a.keys?.split(" / ")[0], icon: a.icon,
    words: `${a.label} ${a.aliases ?? ""} ${a.group}`.toLowerCase(), run: a.run!,
  }));
  for (const p of listPages(doc)) {
    out.push({ id: `page:${p.id}`, label: p.name, hint: "Page", icon: FileText, words: `${p.name} page go`.toLowerCase(), run: () => goToPage(p.id) });
    for (const f of framesOnPage(doc, p.id)) {
      const name = layerName(doc, f);
      out.push({
        id: `frame:${f}`, label: name, hint: `Frame on ${p.name}`, icon: Frame, words: `${name} frame ${p.name}`.toLowerCase(),
        run: () => {
          goToPage(p.id, { select: [f] });
          requestAnimationFrame(() => zoomToSelection());
        },
      });
    }
  }
  return out;
}

/** Every query word must appear; matches at the start of the label rank first. */
function search(all: Entry[], query: string): Entry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return all.filter((e) => !e.id.startsWith("frame:")).slice(0, 50);
  return all
    .filter((e) => words.every((w) => e.words.includes(w)))
    .sort((a, b) => Number(!a.label.toLowerCase().startsWith(words[0])) - Number(!b.label.toLowerCase().startsWith(words[0])))
    .slice(0, 50);
}

export function QuickActions() {
  const all = useMemo(entries, []);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const results = search(all, query);
  const close = () => useEditor.getState().set({ dialog: null });
  const run = (e: Entry | undefined) => {
    if (!e) return;
    close();
    // After the dialog is gone, so focus and keys go back to the editor first.
    requestAnimationFrame(() => e.run());
  };

  useEffect(() => setActive(0), [query]);
  // Braces matter: scrollIntoView returns a promise in newer browsers, and an effect may only return a cleanup function.
  useEffect(() => {
    list.current?.querySelector(".is-active")?.scrollIntoView({ block: "nearest" });
  }, [active]);

  return (
    <Dialog title="Quick actions" onClose={close} className="palette">
      <input
        className="dialog-search"
        role="combobox"
        aria-expanded="true"
        aria-controls="palette-list"
        aria-activedescendant={results[active] ? `palette-${active}` : undefined}
        aria-autocomplete="list"
        value={query}
        placeholder="Search commands, pages and frames"
        aria-label="Search commands, pages and frames"
        data-autofocus
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") setActive((i) => Math.min(results.length - 1, i + 1));
          else if (e.key === "ArrowUp") setActive((i) => Math.max(0, i - 1));
          else if (e.key === "Enter") run(results[active]);
          else return;
          e.preventDefault();
        }}
      />
      <ul id="palette-list" className="palette-list" role="listbox" aria-label="Results" ref={list}>
        {results.map((e, i) => {
          const Icon = e.icon;
          return (
            <li
              key={e.id}
              id={`palette-${i}`}
              role="option"
              aria-selected={i === active}
              className={"palette-item" + (i === active ? " is-active" : "")}
              onPointerMove={() => setActive(i)}
              onClick={() => run(e)}
            >
              <span className="menu-icon" aria-hidden>{Icon && <Icon size={14} />}</span>
              <span className="palette-label">{e.label}</span>
              <span className="muted small">{e.hint}</span>
              {e.keys && <kbd>{formatKeys(e.keys)}</kbd>}
            </li>
          );
        })}
        {!results.length && <li className="hint" role="presentation">Nothing matches “{query}”.</li>}
      </ul>
    </Dialog>
  );
}
