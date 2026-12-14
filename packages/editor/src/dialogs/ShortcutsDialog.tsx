/** Keyboard shortcuts sheet (press ?), generated from the action list so it never drifts from the menus. */
import { useState } from "react";
import { ACTIONS, type ActionGroup } from "../commands/actions";
import { formatKeys } from "../commands/keys";
import { useEditor } from "../state/store";
import { Input } from "@/ui/input";
import { Kbd } from "@/ui/kbd";
import { Dialog, Hint } from "./Dialog";

const GROUPS: ActionGroup[] = ["Tools", "Edit", "Arrange", "Shape", "Components", "View", "File"];

/** One key cap per shortcut, as in menus and tooltips; alternatives ("A / B") read "A or B". */
function Keys({ keys }: { keys: string }) {
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-1">
      {keys.split(" / ").map((alt, i) => (
        <span key={i} className="inline-flex items-center gap-1 whitespace-nowrap">
          {i > 0 && <span className="text-muted-foreground">or</span>}
          <Kbd>{formatKeys(alt)}</Kbd>
        </span>
      ))}
    </span>
  );
}

export function ShortcutsDialog() {
  const [query, setQuery] = useState("");
  const close = () => useEditor.getState().set({ dialog: null });
  const q = query.trim().toLowerCase();
  const shown = ACTIONS.filter((a) => a.keys && (!q || `${a.label} ${a.aliases ?? ""} ${a.group}`.toLowerCase().includes(q)));
  return (
    <Dialog title="Keyboard shortcuts" onClose={close} wide>
      <Input
        type="search"
        value={query}
        placeholder="Search shortcuts"
        aria-label="Search shortcuts"
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="columns-[2_280px] gap-x-7">
        {GROUPS.map((g) => {
          const list = shown.filter((a) => a.group === g);
          if (!list.length) return null;
          return (
            <section key={g} className="mb-3.5 break-inside-avoid" aria-label={g}>
              <h3 className="m-0 mt-1 mb-1 text-2xs font-semibold tracking-wide text-muted-foreground uppercase">{g}</h3>
              <dl className="m-0">
                {list.map((a) => (
                  <div key={a.id} className="shortcut-row flex min-h-7 items-center justify-between gap-3 border-b py-1">
                    <dt className="min-w-0">{a.label}</dt>
                    <dd className="m-0 flex-none">
                      <Keys keys={a.keys!} />
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          );
        })}
        {!shown.length && <Hint>No shortcut matches “{query}”.</Hint>}
      </div>
    </Dialog>
  );
}
