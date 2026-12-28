/**
 * Sharing a hosted file: links (view or edit), members by email, and the MCP URL for AI connectors.
 * A personal server has no accounts to share with, so only view links.
 */
import { useEffect, useState } from "react";
import { Copy, Share2, Trash2 } from "@/ui/icons";
import { api } from "../lib/api";
import { canShare, shareLink } from "../lib/app";
import { usePhone } from "../lib/phone";
import { relativeDate } from "../panels/chat/elements/history";
import { useEditor } from "../state/store";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Input } from "@/ui/input";
import { Select } from "@/ui/select";
import { Dialog, FormError, Hint, SectionTitle } from "./Dialog";
import { CopyRow } from "./CopyRow";

const ACCESS = [
  { value: "edit", label: "Can edit" },
  { value: "view", label: "Can view" },
];

const ROW = "flex min-h-10 items-center justify-between gap-2 border-b py-1.5 last:border-b-0";

function Access({ value, label, onChange }: { value: "edit" | "view"; label: string; onChange: (v: "edit" | "view") => void }) {
  return <Select size="sm" value={value} label={label} options={ACCESS} onChange={(v) => onChange(v as "edit" | "view")} />;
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
  const personal = !!useEditor((s) => s.hosted?.personal);
  const phone = usePhone();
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
  /** Through the phone's share sheet, where there is one. */
  const send = phone && canShare() ? (url: string) => void shareLink(url, fileName) : null;
  const add = (role: "edit" | "view") =>
    act(async () => {
      const next = await api<Sharing>(`${base}/shares`, { global: true, body: { role } });
      const made = next.shares.find((s) => !sharing?.shares.some((old) => old.token === s.token));
      if (made) send?.(made.url);
      return next;
    });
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
          {!personal && (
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
                  <Select
                    className="flex-none"
                    value={role}
                    label="Access"
                    options={ACCESS}
                    onChange={(v) => setRole(v as "edit" | "view")}
                  />
                  <Button type="submit">Add</Button>
                </form>
              )}
            </>
          )}

          {/* The only thing there is to share with. */}
          {!(personal && phone) && <SectionTitle className={personal ? undefined : "mt-3"}>Links</SectionTitle>}
          <Hint small>
            {personal
              ? "View links work without a code, for anyone who can reach your server. With Tailscale, that's only people on your network."
              : "View links work without an account. Edit links ask people to sign in, then add them as editors."}
          </Hint>
          {sharing.shares.length > 0 && (
            <ul className="member-list m-0 flex list-none flex-col p-0">
              {sharing.shares.map((s) => (
                <li key={s.token} className={ROW}>
                  {send ? (
                    // There's no room to tell links apart by their addresses.
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{s.role === "edit" ? "Edit link" : "View link"}</span>
                      <span className="block truncate text-2xs text-muted-foreground">Made {relativeDate(s.createdAt)}</span>
                    </span>
                  ) : (
                    <span className="share-url min-w-0 truncate font-mono text-2xs" title={s.url}>
                      {s.url}
                    </span>
                  )}
                  <span className="flex flex-none items-center gap-1">
                    {!send && (
                      <Badge variant="secondary" className="text-muted-foreground">
                        {s.role === "edit" ? "Edit" : "View"}
                      </Badge>
                    )}
                    {send ? (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="phone:size-9 phone:[&_svg:not([class*='size-'])]:size-4"
                        aria-label="Share link"
                        onClick={() => send(s.url)}
                      >
                        <Share2 />
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Copy link"
                        title="Copy link"
                        onClick={() => void copy(s.url, "Link")}
                      >
                        <Copy />
                      </Button>
                    )}
                    {isOwner && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="phone:size-9 phone:[&_svg:not([class*='size-'])]:size-4"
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
            <div className="flex gap-1.5 phone:*:h-9 phone-tall:*:flex-1">
              <Button variant="outline" onClick={() => void add("view")}>
                New view link
              </Button>
              {!personal && (
                <Button variant="outline" onClick={() => void add("edit")}>
                  New edit link
                </Button>
              )}
            </div>
          )}

          {/* For an AI on a computer: a phone has nowhere to paste it. */}
          {!phone && (
            <>
              <SectionTitle className="mt-3">AI connectors</SectionTitle>
              <Hint small>
                {personal
                  ? "Add this URL to any MCP client on your devices. You'll approve access in the browser."
                  : "Add this URL as a custom connector in claude.ai or ChatGPT (or any remote MCP client). You'll sign in and approve access."}
              </Hint>
              <CopyRow code={mcpUrl} onCopy={() => void copy(mcpUrl, "Connector URL")} />
            </>
          )}
          {error && <FormError>{error}</FormError>}
        </>
      )}
    </Dialog>
  );
}
