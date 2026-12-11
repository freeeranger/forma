/** Import: capture a live web page into layers, or import a Figma file. */
import { useState } from "react";
import { api } from "../api";
import { useEditor } from "../state";
import { Dialog } from "./Dialog";

export function ImportDialog() {
  const [tab, setTab] = useState<"url" | "figma">("url");
  const [url, setUrl] = useState("");
  const [width, setWidth] = useState(1440);
  const [figmaUrl, setFigmaUrl] = useState("");
  const [token, setToken] = useState("");
  const [saveToken, setSaveToken] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const st = useEditor.getState();
  const close = () => st.set({ dialog: null });

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setError("");
    try {
      st.notify(await fn());
      close();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title="Import" onClose={close}>
      <div className="segmented" role="tablist" aria-label="Import from">
        <button role="tab" aria-selected={tab === "url"} className={tab === "url" ? "is-active" : ""} onClick={() => setTab("url")}>Web page</button>
        <button role="tab" aria-selected={tab === "figma"} className={tab === "figma" ? "is-active" : ""} onClick={() => setTab("figma")}>Figma</button>
      </div>
      {tab === "url" ? (
        <form className="stack" onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            const r = await api<{ id: string; warnings: string[] }>("/api/capture", { body: { url, width, page: st.page } });
            st.select(r.id);
            return `Captured into a new frame${r.warnings.length ? ` (${r.warnings.length} notes)` : ""}.`;
          });
        }}>
          <p className="hint">Opens the page in a browser and turns what you see into editable layers: layout, text, images, fonts.</p>
          <label className="form-field">URL<input type="url" required placeholder="https://example.com" value={url} onChange={(e) => setUrl(e.target.value)} /></label>
          <label className="form-field">Browser width
            <select value={width} onChange={(e) => setWidth(Number(e.target.value))}>
              {[390, 768, 1280, 1440, 1920].map((w) => <option key={w} value={w}>{w}px</option>)}
            </select>
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="btn btn-primary" disabled={busy}>{busy ? "Capturing…" : "Capture"}</button>
        </form>
      ) : (
        <form className="stack" onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            if (token && saveToken) await api("/api/settings", { method: "PUT", body: { figmaToken: token }, global: true });
            const r = await api<{ pages: string[]; frames: string[]; warnings: string[] }>("/api/figma", { body: { url: figmaUrl, token: token || undefined } });
            if (r.pages[0]) st.set({ page: r.pages[0], selection: [] });
            return `Imported ${r.frames.length} frames on ${r.pages.length} page${r.pages.length === 1 ? "" : "s"}${r.warnings.length ? ` (${r.warnings.length} notes)` : ""}.`;
          });
        }}>
          <p className="hint">Brings in pages, frames, auto layout, text, images, vectors and components. Add ?node-id=… to the link to import one frame.</p>
          <label className="form-field">Figma file link<input required placeholder="https://www.figma.com/design/…" value={figmaUrl} onChange={(e) => setFigmaUrl(e.target.value)} /></label>
          <label className="form-field">Personal access token
            <input type="password" autoComplete="off" placeholder="Leave empty to use your saved token" value={token} onChange={(e) => setToken(e.target.value)} />
          </label>
          <p className="hint small">Create one in Figma under Settings → Security → Personal access tokens (file read access).</p>
          <label className="checkbox"><input type="checkbox" checked={saveToken} onChange={(e) => setSaveToken(e.target.checked)} />Remember this token (stored on the server, never in the design)</label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="btn btn-primary" disabled={busy}>{busy ? "Importing…" : "Import"}</button>
        </form>
      )}
    </Dialog>
  );
}
