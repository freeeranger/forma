/** Version history: save named versions, restore older ones (the current state is saved first). */
import { useEffect, useState } from "react";
import { api } from "../api";
import { canEdit, useEditor } from "../state";
import { confirmDialog, promptDialog } from "./ask";
import { Dialog } from "./Dialog";

type Version = { id: string; name: string; at: number; author: string; auto: boolean; frames: number };

export function VersionsDialog() {
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [showAuto, setShowAuto] = useState(true);
  const notify = useEditor((s) => s.notify);
  const close = () => useEditor.getState().set({ dialog: null });
  const editable = canEdit();

  const refresh = () => api<{ versions: Version[] }>("/api/versions").then((r) => setVersions(r.versions)).catch((e: Error) => notify(e.message));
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

  const shown = versions?.filter((v) => showAuto || !v.auto) ?? [];
  return (
    <Dialog title="Version history" onClose={close}>
      {editable && (
        <form className="inline-form" onSubmit={(e) => {
          e.preventDefault();
          void act(() => api("/api/versions", { body: { name } }), "Version saved").then(() => setName(""));
        }}>
          <input value={name} placeholder="Name this version, e.g. “Before rebrand”" aria-label="Version name" onChange={(e) => setName(e.target.value)} />
          <button className="btn btn-primary" disabled={busy}>Save version</button>
        </form>
      )}
      <label className="checkbox"><input type="checkbox" checked={showAuto} onChange={(e) => setShowAuto(e.target.checked)} />Show autosaves</label>
      {versions === null && <p className="hint">Loading…</p>}
      {versions && !shown.length && <p className="hint">No versions yet. Autosaves happen every 10 minutes while the design changes.</p>}
      <ul className="version-list">
        {shown.map((v) => (
          <li key={v.id}>
            <div>
              <strong>{v.name}</strong>
              <span className="muted small"> · {new Date(v.at).toLocaleString()} · {v.author} · {v.frames} frames</span>
            </div>
            {editable && (
              <span className="button-row">
                <button className="btn btn-small" disabled={busy} onClick={async () => {
                  if (await confirmDialog({ title: `Restore “${v.name}”?`, message: "The current design is saved as a version first, so you can come back to it.", confirm: "Restore" })) {
                    void act(() => api(`/api/versions/${v.id}/restore`, { method: "POST" }), "Restored");
                  }
                }}>Restore</button>
                <button className="btn btn-small" disabled={busy} onClick={async () => {
                  const n = await promptDialog({ title: "Rename version", label: "Name", value: v.name, confirm: "Rename" });
                  if (n && n !== v.name) void act(() => api(`/api/versions/${v.id}`, { method: "PATCH", body: { name: n } }));
                }}>Rename</button>
                <button className="btn btn-small" aria-label={`Delete ${v.name}`} disabled={busy} onClick={async () => {
                  if (await confirmDialog({ title: `Delete “${v.name}”?`, message: "This version can't be brought back.", confirm: "Delete", danger: true })) {
                    void act(() => api(`/api/versions/${v.id}`, { method: "DELETE" }));
                  }
                }}>Delete</button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
