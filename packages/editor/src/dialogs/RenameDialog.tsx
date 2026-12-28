/**
 * Rename several layers at once (F2 with more than one selected): a new name with the current
 * name ($&) and a number ($n) in it, or a find and replace in the names they have. The layers
 * are numbered in layer order (top to bottom), up or down.
 */
import { useState } from "react";
import { attrsOf, getNode, setAttributes } from "@forma/core";
import { doc, LOCAL, undoManager } from "../state/doc";
import { useEditor } from "../state/store";
import { elementChildren, tagOf } from "../canvas/selection";
import { currentFrames } from "../state/page";
import { Button } from "@/ui/button";
import { Input } from "@/ui/input";
import { Dialog, DialogActions, Field, Hint } from "./Dialog";
import { Select } from "@/ui/select";

const nameOf = (id: string) => attrsOf(getNode(doc, id)!)?.get("data-name") ?? tagOf(id);

/** The selection in layer order (top of the Layers panel first). */
function inLayerOrder(ids: string[]): string[] {
  const order = new Map<string, number>();
  let i = 0;
  const visit = (id: string) => {
    order.set(id, i++);
    for (const c of elementChildren(id)) visit(c);
  };
  for (const f of currentFrames()) visit(f);
  return [...ids].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The new names: `to` with $& (the current name) and $n (the number); with `find`, only that part changes. */
export function batchNames(names: string[], find: string, to: string, start: number, down: boolean): string[] {
  return names.map((name, i) => {
    const n = String(down ? start + names.length - 1 - i : start + i);
    const fill = (t: string) => t.replace(/\$n/g, n).replace(/\$&/g, name);
    if (find) return name.replace(new RegExp(escapeRe(find), "g"), fill(to));
    return fill(to) || name;
  });
}

export function RenameDialog() {
  const close = () => useEditor.getState().set({ dialog: null });
  const [ids] = useState(() => inLayerOrder(useEditor.getState().selection.filter((id) => getNode(doc, id))));
  const names = ids.map(nameOf);
  const [to, setTo] = useState("$&");
  const [find, setFind] = useState("");
  const [start, setStart] = useState("1");
  const [down, setDown] = useState(false);
  const first = Number.parseInt(start, 10);
  const next = batchNames(names, find, to, Number.isFinite(first) ? first : 1, down);
  const changes = next.filter((n, i) => n !== names[i]).length;

  const rename = () => {
    doc.transact(() => {
      ids.forEach((id, i) => {
        if (next[i] !== names[i]) setAttributes(doc, id, { "data-name": next[i].trim() || null }, LOCAL);
      });
    }, LOCAL);
    undoManager.stopCapturing();
    close();
  };

  return (
    <Dialog title={`Rename ${ids.length} layers`} onClose={close}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          rename();
        }}
      >
        <Field label="Find" note={<span className="font-normal text-muted-foreground">optional</span>}>
          <Input
            className="rename-find"
            value={find}
            placeholder="Part of the names to replace"
            onChange={(e) => setFind(e.target.value)}
          />
        </Field>
        <Field label={find ? "Replace with" : "Rename to"}>
          <Input className="rename-to font-mono" value={to} data-autofocus onChange={(e) => setTo(e.target.value)} />
        </Field>
        <div className="-mt-1 flex flex-wrap items-center gap-1.5">
          <Button type="button" size="sm" variant="outline" onClick={() => setTo((t) => `${t}$&`)}>
            Current name
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => setTo((t) => `${t}$n`)}>
            Number
          </Button>
          <Hint small>
            <code>$&</code> is the current name, <code>$n</code> a number.
          </Hint>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Start at">
            <Input inputMode="numeric" value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <Field label="Order">
            <Select
              className="w-full"
              label="Order"
              value={down ? "down" : "up"}
              options={[
                { value: "up", label: "Top to bottom" },
                { value: "down", label: "Bottom to top" },
              ]}
              onChange={(v) => setDown(v === "down")}
            />
          </Field>
        </div>
        <ol className="rename-preview m-0 flex max-h-36 list-none flex-col gap-0.5 overflow-y-auto rounded-md bg-muted/50 p-2 font-mono text-2xs">
          {names.slice(0, 50).map((n, i) => (
            <li key={ids[i]} className="flex min-w-0 gap-1.5">
              <span className="truncate text-muted-foreground">{n}</span>
              <span className="text-muted-foreground" aria-hidden>
                →
              </span>
              <span className="truncate">{next[i]}</span>
            </li>
          ))}
        </ol>
        <DialogActions>
          <Button type="button" variant="outline" data-cancel onClick={close}>
            Cancel
          </Button>
          <Button type="submit" disabled={!changes}>
            Rename {changes || ""}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
