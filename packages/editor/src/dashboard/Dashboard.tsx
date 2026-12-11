/** Hosted mode home: your files and files shared with you, sharing, connectors and settings. */
import { useEffect, useRef, useState } from "react";
import { LogOut, Pencil, Plus, Share2, Trash2 } from "lucide-react";
import { api, type ServerInfo } from "../api";
import { AskHost, confirmDialog, promptDialog } from "../dialogs/ask";
import { SettingsDialog } from "../dialogs/SettingsDialog";
import { ShareDialog } from "../dialogs/ShareDialog";
import { useEditor } from "../state";
import { Toast } from "../Toast";
import "./dashboard.css";
import { Code } from "../ui/highlight";
import { TooltipHost } from "../ui/Tooltip";

type FileView = { id: string; name: string; role: "edit" | "view"; owner: string; isOwner: boolean; updatedAt: number; url: string; mcpUrl: string };
type Connection = { clientId: string; name: string };

const ago = (t: number) => {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
};
const notify = (text: string) => useEditor.getState().notify(text);
const failed = (what: string) => (e: Error) => notify(`${what}: ${e.message}`);

export function Dashboard({ info }: { info: Extract<ServerInfo, { mode: "hosted" }> }) {
  const [files, setFiles] = useState<FileView[] | null>(null);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [sharing, setSharing] = useState<FileView | null>(null);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const dialog = useEditor((s) => s.dialog);

  const load = () => {
    setError("");
    api<{ files: FileView[] }>("/api/files", { global: true })
      .then((r) => setFiles([...r.files].sort((a, b) => b.updatedAt - a.updatedAt)))
      .catch((e: Error) => setError(e.message));
    api<{ connections: Connection[] }>("/api/connections", { global: true }).then((r) => setConnections(r.connections)).catch(() => {});
  };
  useEffect(() => {
    document.title = "Files · design";
    load();
  }, []);

  const create = async () => {
    const name = await promptDialog({ title: "New file", label: "Name", value: "Untitled", confirm: "Create" });
    if (name === null) return;
    setCreating(true);
    try {
      const r = await api<{ file: FileView }>("/api/files", { global: true, body: { name } });
      location.assign(r.file.url);
    } catch (e) {
      failed("Couldn't create the file")(e as Error);
      setCreating(false);
    }
  };
  const rename = async (f: FileView) => {
    const name = await promptDialog({ title: "Rename file", label: "Name", value: f.name, confirm: "Rename" });
    if (name === null || name === f.name) return;
    await api<{ file: FileView }>(`/api/files/${f.id}`, { method: "PATCH", global: true, body: { name } })
      .then((r) => setFiles((all) => all?.map((x) => (x.id === f.id ? { ...x, name: r.file.name } : x)) ?? all))
      .catch(failed(`Couldn't rename “${f.name}”`));
  };
  const remove = async (f: FileView) => {
    const ok = await confirmDialog(f.isOwner
      ? { title: `Delete “${f.name}”?`, message: "It's deleted for everyone it's shared with. This can't be undone.", confirm: "Delete", danger: true }
      : { title: `Leave “${f.name}”?`, message: "You'll need a new invite or link to open it again.", confirm: "Leave", danger: true });
    if (!ok) return;
    await api(`/api/files/${f.id}`, { method: "DELETE", global: true })
      .then(() => {
        // The focused button goes away with its card: move focus to a neighbour, not the page.
        const links = [...document.querySelectorAll<HTMLElement>(".dash-open")];
        const i = links.findIndex((el) => el.dataset.id === f.id);
        const next = links[i + 1] ?? links[i - 1];
        setFiles((all) => all?.filter((x) => x.id !== f.id) ?? all);
        requestAnimationFrame(() => (next ?? document.querySelector<HTMLElement>(".dash-new"))?.focus());
        notify(f.isOwner ? `Deleted “${f.name}”` : `Left “${f.name}”`);
      })
      .catch(failed(f.isOwner ? `Couldn't delete “${f.name}”` : `Couldn't leave “${f.name}”`));
  };
  const disconnect = (c: Connection) =>
    api(`/api/connections/${c.clientId}`, { method: "DELETE", global: true })
      .then(() => setConnections((all) => all.filter((x) => x.clientId !== c.clientId)))
      .catch(failed(`Couldn't disconnect ${c.name}`));
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => notify("Copied"), () => notify("Couldn't copy. Select the text and copy it instead."));

  const mine = files?.filter((f) => f.isOwner) ?? [];
  const shared = files?.filter((f) => !f.isOwner) ?? [];
  const grid = (items: FileView[]) => (
    <ul className="dash-grid">
      {items.map((f) => <FileCard key={f.id} f={f} onRename={rename} onShare={setSharing} onRemove={remove} />)}
    </ul>
  );

  let body;
  if (error) {
    body = (
      <div className="dash-state" role="alert">
        <p className="dash-state-title">Couldn't load your files</p>
        <p className="muted">{error}</p>
        <button className="btn" onClick={load}>Try again</button>
      </div>
    );
  } else if (files === null) {
    body = (
      <ul className="dash-grid" aria-busy="true">
        <li className="sr-only" role="status">Loading files…</li>
        {[0, 1, 2].map((i) => <li key={i} className="dash-card is-skeleton" aria-hidden="true"><div className="dash-thumb" /><div className="dash-info"><span /><span /></div></li>)}
      </ul>
    );
  } else {
    body = (
      <>
        {mine.length > 0 ? grid(mine) : (
          <div className="dash-state">
            <p className="dash-state-title">No files yet</p>
            <p className="muted">Start one with New file, or ask your AI to make one.</p>
          </div>
        )}
        {shared.length > 0 && <><h2>Shared with you</h2>{grid(shared)}</>}
      </>
    );
  }

  return (
    <div className="dash">
      <header className="topbar dash-topbar">
        <span className="brand">design</span>
        <span className="spacer" />
        <button className="btn btn-ghost" onClick={() => useEditor.getState().set({ dialog: "settings" })}>Settings</button>
        <span className="muted dash-user">{info.user?.name}</span>
        <form method="post" action="/logout"><button className="btn">Sign out</button></form>
      </header>
      <main className="dash-main">
        <div className="dash-head">
          <h1>Files</h1>
          <button className="btn btn-primary dash-new" disabled={creating} onClick={() => void create()}>
            <Plus size={14} aria-hidden /> New file
          </button>
        </div>
        {body}
        <section className="dash-section">
          <h2>Connect your AI</h2>
          <p className="muted">Add this URL as a custom connector in claude.ai, ChatGPT or any remote MCP client. It works on the file you have open (or ask it to list and open files).</p>
          <div className="command">
            <Code code={info.mcpUrl} lang="shell" />
            <button className="btn" onClick={() => void copy(info.mcpUrl)}>Copy</button>
          </div>
          <p className="muted small">Claude Code: <Code code={`claude mcp add --transport http design ${info.mcpUrl}`} lang="shell" /></p>
          {connections.length > 0 && (
            <>
              <h3>Connected apps</h3>
              <ul className="member-list">
                {connections.map((c) => (
                  <li key={c.clientId}>
                    <span>{c.name}</span>
                    <button className="btn btn-small" onClick={() => void disconnect(c)}>Disconnect</button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </main>
      {sharing && (
        <ShareDialog fileId={sharing.id} fileName={sharing.name} isOwner={sharing.isOwner} mcpUrl={sharing.mcpUrl} onClose={() => setSharing(null)} notify={notify} />
      )}
      {dialog === "settings" && <SettingsDialog />}
      <AskHost />
      <TooltipHost />
      <Toast />
    </div>
  );
}

function FileCard({ f, onRename, onShare, onRemove }: {
  f: FileView;
  onRename: (f: FileView) => void;
  onShare: (f: FileView) => void;
  onRemove: (f: FileView) => void;
}) {
  const meta = [f.isOwner ? "" : f.owner, f.role === "view" ? "View only" : ""].filter(Boolean);
  return (
    <li className="dash-card">
      <Thumb f={f} />
      <div className="dash-info">
        {/* Stretched over the whole card (see .dash-open::after), so the thumbnail opens the file too. */}
        <a className="dash-open" href={f.url} data-id={f.id}>{f.name}</a>
        <span className="dash-meta">
          {meta.map((m) => `${m} · `)}
          <time dateTime={new Date(f.updatedAt).toISOString()} title={new Date(f.updatedAt).toLocaleString()}>Edited {ago(f.updatedAt)}</time>
        </span>
      </div>
      <div className="dash-actions">
        {f.role === "edit" && (
          <button className="icon-btn" aria-label={`Rename ${f.name}`} title="Rename" onClick={() => onRename(f)}><Pencil size={14} /></button>
        )}
        <button className="icon-btn" aria-label={`Share ${f.name}`} title="Share" onClick={() => onShare(f)}><Share2 size={14} /></button>
        <button className="icon-btn" aria-label={`${f.isOwner ? "Delete" : "Leave"} ${f.name}`} title={f.isOwner ? "Delete" : "Leave"} onClick={() => onRemove(f)}>
          {f.isOwner ? <Trash2 size={14} /> : <LogOut size={14} />}
        </button>
      </div>
    </li>
  );
}

/**
 * The file's first frame, rendered by the server as a script-free page sized
 * to this box. The sandbox has no allow-scripts; allow-same-origin keeps
 * cookies on the design's image requests and lets us read which page loaded.
 */
function Thumb({ f }: { f: FileView }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  // "none": the server answered with something else (an error): show the bare canvas.
  const [loaded, setLoaded] = useState<{ src: string; kind: "frame" | "empty" | "none" } | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let first = true;
    const ro = new ResizeObserver(([e]) => {
      const next = { w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) };
      if (!next.w || !next.h) return;
      clearTimeout(timer);
      // Each new size reloads the preview: wait until a window resize settles.
      timer = setTimeout(() => setSize((s) => (s?.w === next.w && s.h === next.h ? s : next)), first ? 0 : 250);
      first = false;
    });
    ro.observe(box.current!);
    return () => {
      ro.disconnect();
      clearTimeout(timer);
    };
  }, []);
  const src = size && `/d/${f.id}/thumbnail?w=${size.w}&h=${size.h}&v=${f.updatedAt}`;
  const kind = loaded?.src === src ? loaded.kind : null;
  return (
    <div className="dash-thumb" ref={box} aria-hidden="true">
      {kind === "empty" && <span className="dash-empty">No frames yet</span>}
      {src && (
        <iframe
          key={src}
          src={src}
          title={`${f.name} preview`}
          sandbox="allow-same-origin"
          loading="lazy"
          tabIndex={-1}
          aria-hidden="true"
          className={kind === "frame" ? "is-ready" : undefined}
          onLoad={(e) => {
            let page: string | null | undefined;
            try {
              page = e.currentTarget.contentDocument?.querySelector('meta[name="design-thumbnail"]')?.getAttribute("content");
            } catch {
              // not readable: show the bare canvas
            }
            setLoaded({ src, kind: page === "frame" || page === "empty" ? page : "none" });
          }}
        />
      )}
    </div>
  );
}
