/** Keyboard shortcuts sheet (press ?), generated from the action list so it never drifts from the menus. */
import { useState } from "react";
import { ACTIONS, type ActionGroup } from "../actions";
import { formatKeys } from "../keys";
import { useEditor } from "../state";
import { Dialog } from "./Dialog";

const GROUPS: ActionGroup[] = ["Tools", "Edit", "Arrange", "Components", "View", "File"];

/** "Mod+Shift+K" → separate keycaps; alternatives ("A / B") stay readable. */
function Keys({ keys }: { keys: string }) {
  return (
    <span className="keys">
      {keys.split(" / ").map((alt, i) => (
        <span key={i} className="keys-alt">
          {i > 0 && <span className="muted"> or </span>}
          <kbd>{formatKeys(alt)}</kbd>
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
    <Dialog title="Keyboard shortcuts" onClose={close} wide className="shortcuts-dialog">
      <input className="dialog-search" type="search" value={query} placeholder="Search shortcuts" aria-label="Search shortcuts" onChange={(e) => setQuery(e.target.value)} />
      <div className="shortcut-groups">
        {GROUPS.map((g) => {
          const list = shown.filter((a) => a.group === g);
          if (!list.length) return null;
          return (
            <section key={g} className="shortcut-group" aria-label={g}>
              <h3>{g}</h3>
              <dl>
                {list.map((a) => (
                  <div key={a.id} className="shortcut-row">
                    <dt>{a.label}</dt>
                    <dd><Keys keys={a.keys!} /></dd>
                  </div>
                ))}
              </dl>
            </section>
          );
        })}
        {!shown.length && <p className="hint">No shortcut matches “{query}”.</p>}
      </div>
    </Dialog>
  );
}
