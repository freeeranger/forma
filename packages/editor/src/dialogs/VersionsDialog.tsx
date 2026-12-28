/** Version history: save named versions, restore older ones (the current state is saved first). */
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { dateTime } from "../lib/dates";
import { isMe } from "../state/me";
import { canEdit, useEditor } from "../state/store";
import { confirmDialog, promptDialog } from "./ask";
import { Button, buttonVariants } from "@/ui/button";
import { Checkbox } from "@/ui/checkbox";
import { MoreVertical, Pencil, RotateCcw, Trash2 } from "@/ui/icons";
import { Input } from "@/ui/input";
import { MenuButton } from "@/ui/Menu";
import { usePhone } from "../lib/phone";
import { cn } from "../lib/utils";
import { Dialog, Hint } from "./Dialog";

type Version = { id: string; name: string; at: number; author: string; auto: boolean; frames: number };

export function VersionsDialog() {
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [showAuto, setShowAuto] = useState(true);
  const notify = useEditor((s) => s.notify);
  const close = () => useEditor.getState().set({ dialog: null });
  const editable = canEdit();
  const phone = usePhone();

  const refresh = () =>
    api<{ versions: Version[] }>("/api/versions")
      .then((r) => setVersions(r.versions))
      .catch((e: Error) => notify(e.message));
  // biome-ignore lint/correctness/useExhaustiveDependencies: loads the versions once, on mount
  useEffect(() => void refresh(), []);
  const act = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try {
      await fn();
      if (done) notify(done);
      await refresh();
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const restore = async (v: Version) => {
    const ok = await confirmDialog({
      title: `Restore “${v.name}”?`,
      message: "The current design is saved as a version first, so you can come back to it.",
      confirm: "Restore",
    });
    if (ok) void act(() => api(`/api/versions/${v.id}/restore`, { method: "POST" }), "Restored");
  };
  const rename = async (v: Version) => {
    const n = await promptDialog({ title: "Rename version", label: "Name", value: v.name, confirm: "Rename" });
    if (n && n !== v.name) void act(() => api(`/api/versions/${v.id}`, { method: "PATCH", body: { name: n } }));
  };
  const remove = async (v: Version) => {
    const ok = await confirmDialog({
      title: `Delete “${v.name}”?`,
      message: "This version can't be brought back.",
      confirm: "Delete",
      danger: true,
    });
    if (ok) void act(() => api(`/api/versions/${v.id}`, { method: "DELETE" }));
  };

  const shown = versions?.filter((v) => showAuto || !v.auto) ?? [];
  return (
    <Dialog title="Version history" onClose={close}>
      {editable && (
        <form
          className="flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            void act(() => api("/api/versions", { body: { name } }), "Version saved").then(() => setName(""));
          }}
        >
          <Input
            value={name}
            placeholder={phone ? "Name this version" : "Name this version, e.g. “Before rebrand”"}
            aria-label="Version name"
            onChange={(e) => setName(e.target.value)}
          />
          <Button type="submit" className="phone:h-9 phone:px-3" disabled={busy}>
            Save version
          </Button>
        </form>
      )}
      <label className="flex w-fit cursor-pointer items-center gap-2 select-none">
        <Checkbox checked={showAuto} onCheckedChange={setShowAuto} />
        Show autosaves
      </label>
      {versions === null && <Hint>Loading…</Hint>}
      {versions && !shown.length && <Hint>No versions yet. Autosaves happen every 10 minutes while the design changes.</Hint>}
      <ul className="version-list m-0 flex list-none flex-col p-0">
        {shown.map((v) => (
          <li
            key={v.id}
            className="flex min-h-10 flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b phone:flex-nowrap py-1.5 last:border-b-0"
          >
            <div className="min-w-0">
              <div className="truncate font-medium">{v.name}</div>
              <div className="text-2xs text-muted-foreground">
                <time dateTime={new Date(v.at).toISOString()} title={new Date(v.at).toLocaleString()}>
                  {dateTime(v.at)}
                </time>
                {/* Who saved it, when that wasn't you. */}
                {!v.auto && !isMe(v.author) && ` · ${v.author}`} · {v.frames} frame{v.frames === 1 ? "" : "s"}
              </div>
            </div>
            {editable && phone && (
              <MenuButton
                label={`More actions for ${v.name}`}
                heading={v.name}
                items={() => [
                  { label: "Restore…", icon: RotateCcw, disabled: busy, run: () => void restore(v) },
                  { label: "Rename…", icon: Pencil, disabled: busy, run: () => void rename(v) },
                  "separator",
                  { label: "Delete…", icon: Trash2, danger: true, disabled: busy, run: () => void remove(v) },
                ]}
                className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "-mr-2 size-10 text-muted-foreground")}
              >
                <MoreVertical className="size-4" />
              </MenuButton>
            )}
            {editable && !phone && (
              <span className="flex flex-none gap-1">
                <Button variant="outline" size="sm" disabled={busy} onClick={() => void restore(v)}>
                  Restore
                </Button>
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => void rename(v)}>
                  Rename
                </Button>
                <Button variant="ghost" size="sm" aria-label={`Delete ${v.name}`} disabled={busy} onClick={() => void remove(v)}>
                  Delete
                </Button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
