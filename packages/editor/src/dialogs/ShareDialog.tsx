/** Sharing a hosted file: links (view or edit), members by email, and the MCP URL for AI connectors. */
import { useEffect, useState } from "react";
import { Copy, Trash2 } from "lucide-react";
import { api } from "../api";
import { Dialog } from "./Dialog";
import { Code } from "../ui/highlight";

type Sharing = {
  shares: { token: string; role: "edit" | "view"; url: string; createdAt: number }[];
  members: { id: string; role: "edit" | "view"; name: string; email: string }[];
  owner: { id: string; name: string; email: string };
};

export function ShareDialog({ fileId, fileName, isOwner, mcpUrl, onClose, notify }: {
  fileId: string;
  fileName: string;
  isOwner: boolean;
  mcpUrl: string;
  onClose: () => void;
  notify: (text: string) => void;
}) {
  const [sharing, setSharing] = useState<Sharing | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"edit" | "view">("edit");
  const [error, setError] = useState("");
  const base = `/api/files/${fileId}`;

  useEffect(() => {
    api<Sharing>(`${base}/sharing`, { global: true }).then(setSharing).catch((e: Error) => setError(e.message));
  }, [base]);
  const act = async (fn: () => Promise<Sharing>) => {
    setError("");
    try {
      setSharing(await fn());
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const copy = async (text: string, what: string) => {
    await navigator.clipboard.writeText(text);
    notify(`${what} copied`);
  };

  return (
    <Dialog title={`Share “${fileName}”`} onClose={onClose}>
      {!sharing ? <p className="hint">{error || "Loading…"}</p> : (
        <div className="stack">
          <h3 className="form-section">People</h3>
          <ul className="member-list">
            <li><span>{sharing.owner.name} <span className="muted small">{sharing.owner.email}</span></span><span className="muted">Owner</span></li>
            {sharing.members.map((m) => (
              <li key={m.id}>
                <span>{m.name} <span className="muted small">{m.email}</span></span>
                {isOwner ? (
                  <span className="button-row">
                    <select value={m.role} aria-label={`${m.name}'s access`} onChange={(e) => void act(() => api(`${base}/members`, { global: true, body: { email: m.email, role: e.target.value } }))}>
                      <option value="edit">Can edit</option>
                      <option value="view">Can view</option>
                    </select>
                    <button className="icon-btn" aria-label={`Remove ${m.name}`} onClick={() => void act(() => api(`${base}/members/${m.id}`, { method: "DELETE", global: true }))}><Trash2 size={14} /></button>
                  </span>
                ) : <span className="muted">{m.role === "edit" ? "Can edit" : "Can view"}</span>}
              </li>
            ))}
          </ul>
          {isOwner && (
            <form className="inline-form" onSubmit={(e) => {
              e.preventDefault();
              void act(() => api(`${base}/members`, { global: true, body: { email, role } })).then(() => setEmail(""));
            }}>
              <input type="email" required placeholder="Add by email" aria-label="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
              <select value={role} aria-label="Access" onChange={(e) => setRole(e.target.value as "edit" | "view")}>
                <option value="edit">Can edit</option>
                <option value="view">Can view</option>
              </select>
              <button className="btn btn-primary">Add</button>
            </form>
          )}

          <h3 className="form-section">Links</h3>
          <p className="hint small">View links work without an account. Edit links ask people to sign in, then add them as editors.</p>
          <ul className="member-list">
            {sharing.shares.map((s) => (
              <li key={s.token}>
                <span className="mono small share-url">{s.url}</span>
                <span className="button-row">
                  <span className="badge">{s.role === "edit" ? "Edit" : "View"}</span>
                  <button className="icon-btn" aria-label="Copy link" onClick={() => void copy(s.url, "Link")}><Copy size={14} /></button>
                  {isOwner && <button className="icon-btn" aria-label="Delete link" onClick={() => void act(() => api(`${base}/shares/${s.token}`, { method: "DELETE", global: true }))}><Trash2 size={14} /></button>}
                </span>
              </li>
            ))}
          </ul>
          {isOwner && (
            <div className="button-row">
              <button className="btn" onClick={() => void act(() => api(`${base}/shares`, { global: true, body: { role: "view" } }))}>New view link</button>
              <button className="btn" onClick={() => void act(() => api(`${base}/shares`, { global: true, body: { role: "edit" } }))}>New edit link</button>
            </div>
          )}

          <h3 className="form-section">AI connectors</h3>
          <p className="hint small">Add this URL as a custom connector in claude.ai or ChatGPT (or any remote MCP client). You'll sign in and approve access.</p>
          <div className="command">
            <Code code={mcpUrl} lang="shell" />
            <button className="btn" onClick={() => void copy(mcpUrl, "Connector URL")}>Copy</button>
          </div>
          {error && <p className="form-error" role="alert">{error}</p>}
        </div>
      )}
    </Dialog>
  );
}
