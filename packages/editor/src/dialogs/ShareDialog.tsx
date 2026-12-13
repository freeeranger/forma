/** Sharing a hosted file: links (view or edit), members by email, and the MCP URL for AI connectors. */
import { useEffect, useState } from "react";
import { Copy, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Input } from "@/ui/input";
import { NativeSelect, NativeSelectOption } from "@/ui/native-select";
import { Dialog, FormError, Hint, SectionTitle } from "./Dialog";
import { CopyRow } from "./CopyRow";

const ROW = "flex min-h-10 items-center justify-between gap-2 border-b py-1.5 last:border-b-0";

function Access({ value, label, onChange }: { value: "edit" | "view"; label: string; onChange: (v: "edit" | "view") => void }) {
  return (
    <NativeSelect size="sm" value={value} aria-label={label} onChange={(e) => onChange(e.target.value as "edit" | "view")}>
      <NativeSelectOption value="edit">Can edit</NativeSelectOption>
      <NativeSelectOption value="view">Can view</NativeSelectOption>
    </NativeSelect>
  );
}

function Person({ name, email }: { name: string; email: string }) {
  return (
    <span className="min-w-0">
      <span className="block truncate font-medium">{name}</span>
      <span className="block truncate text-2xs text-muted-foreground">{email}</span>
    </span>
  );
}

type Sharing = {
  shares: { token: string; role: "edit" | "view"; url: string; createdAt: number }[];
  members: { id: string; role: "edit" | "view"; name: string; email: string }[];
  owner: { id: string; name: string; email: string };
};

export function ShareDialog({
  fileId,
  fileName,
  isOwner,
  mcpUrl,
  onClose,
  notify,
}: {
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
    api<Sharing>(`${base}/sharing`, { global: true })
      .then(setSharing)
      .catch((e: Error) => setError(e.message));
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
      {!sharing ? (
        <Hint>{error || "Loading…"}</Hint>
      ) : (
        <>
          <SectionTitle>People</SectionTitle>
          <ul className="member-list m-0 flex list-none flex-col p-0">
            <li className={ROW}>
              <Person name={sharing.owner.name} email={sharing.owner.email} />
              <span className="text-muted-foreground">Owner</span>
            </li>
            {sharing.members.map((m) => (
              <li key={m.id} className={ROW}>
                <Person name={m.name} email={m.email} />
                {isOwner ? (
                  <span className="flex flex-none items-center gap-1">
                    <Access
                      value={m.role}
                      label={`${m.name}'s access`}
                      onChange={(role) => void act(() => api(`${base}/members`, { global: true, body: { email: m.email, role } }))}
                    />
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Remove ${m.name}`}
                      title="Remove"
                      onClick={() => void act(() => api(`${base}/members/${m.id}`, { method: "DELETE", global: true }))}
                    >
                      <Trash2 />
                    </Button>
                  </span>
                ) : (
                  <span className="text-muted-foreground">{m.role === "edit" ? "Can edit" : "Can view"}</span>
                )}
              </li>
            ))}
          </ul>
          {isOwner && (
            <form
              className="flex gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                void act(() => api(`${base}/members`, { global: true, body: { email, role } })).then(() => setEmail(""));
              }}
            >
              <Input
                type="email"
                required
                placeholder="Add by email"
                aria-label="Email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <NativeSelect
                className="flex-none"
                value={role}
                aria-label="Access"
                onChange={(e) => setRole(e.target.value as "edit" | "view")}
              >
                <NativeSelectOption value="edit">Can edit</NativeSelectOption>
                <NativeSelectOption value="view">Can view</NativeSelectOption>
              </NativeSelect>
              <Button type="submit">Add</Button>
            </form>
          )}

          <SectionTitle className="mt-3">Links</SectionTitle>
          <Hint small>View links work without an account. Edit links ask people to sign in, then add them as editors.</Hint>
          {sharing.shares.length > 0 && (
            <ul className="member-list m-0 flex list-none flex-col p-0">
              {sharing.shares.map((s) => (
                <li key={s.token} className={ROW}>
                  <span className="share-url min-w-0 truncate font-mono text-2xs" title={s.url}>
                    {s.url}
                  </span>
                  <span className="flex flex-none items-center gap-1">
                    <Badge variant="secondary" className="text-muted-foreground">
                      {s.role === "edit" ? "Edit" : "View"}
                    </Badge>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Copy link"
                      title="Copy link"
                      onClick={() => void copy(s.url, "Link")}
                    >
                      <Copy />
                    </Button>
                    {isOwner && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Delete link"
                        title="Delete link"
                        onClick={() => void act(() => api(`${base}/shares/${s.token}`, { method: "DELETE", global: true }))}
                      >
                        <Trash2 />
                      </Button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {isOwner && (
            <div className="flex gap-1.5">
              <Button variant="outline" onClick={() => void act(() => api(`${base}/shares`, { global: true, body: { role: "view" } }))}>
                New view link
              </Button>
              <Button variant="outline" onClick={() => void act(() => api(`${base}/shares`, { global: true, body: { role: "edit" } }))}>
                New edit link
              </Button>
            </div>
          )}

          <SectionTitle className="mt-3">AI connectors</SectionTitle>
          <Hint small>
            Add this URL as a custom connector in claude.ai or ChatGPT (or any remote MCP client). You'll sign in and approve access.
          </Hint>
          <CopyRow code={mcpUrl} onCopy={() => void copy(mcpUrl, "Connector URL")} />
          {error && <FormError>{error}</FormError>}
        </>
      )}
    </Dialog>
  );
}
