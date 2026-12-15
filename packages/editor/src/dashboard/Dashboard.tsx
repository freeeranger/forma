/** Hosted mode home: your files and files shared with you, sharing, connectors and settings. */
import { type ReactNode, useEffect, useRef, useState } from "react";
import { LogOut, Pencil, Plus, Share2, Trash2 } from "@/ui/icons";
import { cn } from "@/lib/utils";
import { Button } from "@/ui/button";
import { api, type ServerInfo } from "../lib/api";
import { CopyRow } from "../dialogs/CopyRow";
import { AskHost, confirmDialog, promptDialog } from "../dialogs/ask";
import { SettingsDialog } from "../dialogs/SettingsDialog";
import { ShareDialog } from "../dialogs/ShareDialog";
import { useEditor } from "../state/store";
import { Toast } from "../app/Toast";
import { TooltipHost } from "../ui/Tooltip";

type FileView = {
  id: string;
  name: string;
  role: "edit" | "view";
  owner: string;
  isOwner: boolean;
  updatedAt: number;
  url: string;
  mcpUrl: string;
};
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
    api<{ connections: Connection[] }>("/api/connections", { global: true })
      .then((r) => setConnections(r.connections))
      .catch(() => {});
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: loads the files once, on mount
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
    const ok = await confirmDialog(
      f.isOwner
        ? {
            title: `Delete “${f.name}”?`,
            message: "It's deleted for everyone it's shared with. This can't be undone.",
            confirm: "Delete",
            danger: true,
          }
        : { title: `Leave “${f.name}”?`, message: "You'll need a new invite or link to open it again.", confirm: "Leave", danger: true },
    );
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
  const copy = (text: string) =>
    navigator.clipboard.writeText(text).then(
      () => notify("Copied"),
      () => notify("Couldn't copy. Select the text and copy it instead."),
    );

  const mine = files?.filter((f) => f.isOwner) ?? [];
  const shared = files?.filter((f) => !f.isOwner) ?? [];
  const grid = (items: FileView[]) => (
    <ul className={GRID}>
      {items.map((f) => (
        <FileCard key={f.id} f={f} onRename={rename} onShare={setSharing} onRemove={remove} />
      ))}
    </ul>
  );

  let body: ReactNode;
  if (error) {
    body = (
      <div className={STATE} role="alert">
        <p className="m-0 text-base font-semibold">Couldn't load your files</p>
        <p className="m-0 max-w-[46ch] text-muted-foreground">{error}</p>
        <Button variant="outline" className="mt-2.5" onClick={load}>
          Try again
        </Button>
      </div>
    );
  } else if (files === null) {
    body = (
      <ul className={GRID} aria-busy="true">
        <li className="sr-only" role="status">
          Loading files…
        </li>
        {[0, 1, 2].map((i) => (
          <li key={i} className={cn(CARD, "is-skeleton")} aria-hidden="true">
            <div className={cn(THUMB, "motion-safe:animate-pulse")} />
            <div className="flex flex-col gap-2 px-3 pt-3 pb-3.5">
              <span className="h-3 w-[55%] rounded-sm bg-muted" />
              <span className="h-2.5 w-[35%] rounded-sm bg-muted" />
            </div>
          </li>
        ))}
      </ul>
    );
  } else {
    body = (
      <>
        {mine.length > 0 ? (
          grid(mine)
        ) : (
          <div className={STATE}>
            <p className="m-0 text-base font-semibold">No files yet</p>
            <p className="m-0 max-w-[46ch] text-muted-foreground">Start one with New file, or ask your AI to make one.</p>
          </div>
        )}
        {shared.length > 0 && (
          <>
            <h2 className={H2}>Shared with you</h2>
            {grid(shared)}
          </>
        )}
      </>
    );
  }

  return (
    <div className="h-full overflow-y-auto bg-background">
      <header className="sticky top-0 z-5 flex h-12 items-center gap-2 border-b bg-background pr-3 pl-4">
        <span className="text-base font-bold tracking-tight">design</span>
        <span className="flex-1" />
        <Button variant="ghost" onClick={() => useEditor.getState().set({ dialog: "settings", settingsSection: null })}>
          Settings
        </Button>
        <span className="max-w-50 truncate text-muted-foreground max-sm:hidden">{info.user?.name}</span>
        <form method="post" action="/logout" className="m-0">
          <Button type="submit" variant="outline">
            Sign out
          </Button>
        </form>
      </header>
      <main className="mx-auto w-full max-w-[1080px] px-4 pt-7 pb-14 text-sm max-sm:pt-5">
        <div className="mb-4.5 flex items-center justify-between gap-3">
          <h1 className="m-0 text-xl font-semibold tracking-tight">Files</h1>
          <Button size="lg" className="dash-new" disabled={creating} onClick={() => void create()}>
            <Plus aria-hidden /> New file
          </Button>
        </div>
        {body}
        <section className="mt-10 flex flex-col gap-2.5 rounded-xl border p-4">
          <h2 className="m-0 text-base font-semibold">Connect your AI</h2>
          <p className="m-0 max-w-[70ch] text-muted-foreground">
            Add this URL as a custom connector in claude.ai, ChatGPT or any remote MCP client. It works on the file you have open (or ask it
            to list and open files).
          </p>
          <CopyRow code={info.mcpUrl} onCopy={() => void copy(info.mcpUrl)} />
          <p className="m-0 mt-1.5 text-muted-foreground">Claude Code</p>
          <CopyRow
            code={`claude mcp add --transport http design ${info.mcpUrl}`}
            onCopy={() => void copy(`claude mcp add --transport http design ${info.mcpUrl}`)}
          />
          {connections.length > 0 && (
            <>
              <h3 className="m-0 mt-3 text-sm font-semibold">Connected apps</h3>
              <ul className="m-0 flex list-none flex-col p-0">
                {connections.map((c) => (
                  <li key={c.clientId} className="flex min-h-10 items-center justify-between gap-2 border-b py-1.5 last:border-b-0">
                    <span className="min-w-0 truncate">{c.name}</span>
                    <Button variant="outline" size="sm" onClick={() => void disconnect(c)}>
                      Disconnect
                    </Button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </main>
      {sharing && (
        <ShareDialog
          fileId={sharing.id}
          fileName={sharing.name}
          isOwner={sharing.isOwner}
          mcpUrl={sharing.mcpUrl}
          onClose={() => setSharing(null)}
          notify={notify}
        />
      )}
      {dialog === "settings" && <SettingsDialog />}
      <AskHost />
      <TooltipHost />
      <Toast />
    </div>
  );
}

const GRID = "m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4 p-0 max-sm:gap-3";
const CARD = "dash-card group/card relative flex min-w-0 flex-col overflow-hidden rounded-xl border bg-background";
const THUMB = "dash-thumb relative aspect-[16/10] overflow-hidden border-b bg-canvas";
const STATE = "flex flex-col items-center gap-1.5 rounded-xl border border-dashed px-4 py-10 text-center";
const H2 = "mt-8 mb-3 text-base font-semibold";

function FileCard({
  f,
  onRename,
  onShare,
  onRemove,
}: {
  f: FileView;
  onRename: (f: FileView) => void;
  onShare: (f: FileView) => void;
  onRemove: (f: FileView) => void;
}) {
  const meta = [f.isOwner ? "" : f.owner, f.role === "view" ? "View only" : ""].filter(Boolean);
  return (
    <li
      className={cn(
        CARD,
        "transition-[border-color,box-shadow] duration-100",
        "hover:border-[color-mix(in_srgb,var(--of-text)_22%,var(--of-border))] hover:shadow-[0_2px_10px_rgb(0_0_0/0.06)]",
        "has-[.dash-open:focus-visible]:outline-2 has-[.dash-open:focus-visible]:outline-offset-2 has-[.dash-open:focus-visible]:outline-ring",
      )}
    >
      <Thumb f={f} />
      <div className="flex min-w-0 flex-col gap-0.5 px-3 pt-2.5 pb-3">
        {/* Stretched over the whole card (::after), so the thumbnail opens the file too. */}
        <a
          className="dash-open truncate font-semibold text-inherit no-underline outline-none after:absolute after:inset-0 after:z-1"
          href={f.url}
          data-id={f.id}
        >
          {f.name}
        </a>
        <span className="truncate text-xs text-muted-foreground">
          {meta.map((m) => `${m} · `)}
          <time dateTime={new Date(f.updatedAt).toISOString()} title={new Date(f.updatedAt).toLocaleString()}>
            Edited {ago(f.updatedAt)}
          </time>
        </span>
      </div>
      {/* Above the stretched link; shown on hover or focus (always on touch screens). */}
      <div
        className={cn(
          "dash-actions absolute top-2 right-2 z-2 flex gap-0.5 rounded-lg bg-background p-0.5 shadow-overlay",
          "opacity-0 transition-opacity duration-100 group-focus-within/card:opacity-100 group-hover/card:opacity-100 [@media(hover:none)]:opacity-100",
        )}
      >
        {f.role === "edit" && (
          <Button variant="ghost" size="icon" aria-label={`Rename ${f.name}`} title="Rename" onClick={() => onRename(f)}>
            <Pencil />
          </Button>
        )}
        <Button variant="ghost" size="icon" aria-label={`Share ${f.name}`} title="Share" onClick={() => onShare(f)}>
          <Share2 />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`${f.isOwner ? "Delete" : "Leave"} ${f.name}`}
          title={f.isOwner ? "Delete" : "Leave"}
          onClick={() => onRemove(f)}
        >
          {f.isOwner ? <Trash2 /> : <LogOut />}
        </Button>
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
    <div className={THUMB} ref={box} aria-hidden="true">
      {kind === "empty" && (
        <span className="dash-empty absolute inset-x-[22%] inset-y-[18%] grid place-items-center rounded-md border-[1.5px] border-dashed border-muted-foreground/45 text-center text-xs text-muted-foreground">
          No frames yet
        </span>
      )}
      {src && (
        <iframe
          key={src}
          src={src}
          title={`${f.name} preview`}
          sandbox="allow-same-origin"
          loading="lazy"
          tabIndex={-1}
          aria-hidden="true"
          // color-scheme matches the thumbnail page's (unset) one, so the iframe stays transparent in dark mode.
          className={cn(
            "pointer-events-none absolute inset-0 block size-full border-0 opacity-0 transition-opacity duration-200 [color-scheme:normal]",
            kind === "frame" && "is-ready opacity-100",
          )}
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
