/**
 * Hosted mode home: your files and the ones shared with you, as the desktop app's start window shows designs;
 * for a team, how to connect an AI (a personal server has that, and its devices, in Settings).
 */
import { type MouseEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ExternalLink,
  LogOut,
  MoreHorizontal,
  MoreVertical,
  Pencil,
  Plus,
  Search,
  Settings,
  Share2,
  Trash2,
  X,
} from "@/ui/icons";
import { cn } from "@/lib/utils";
import { Button, buttonVariants } from "@/ui/button";
import { Input } from "@/ui/input";
import { api, type ServerInfo } from "../lib/api";
import { app } from "../lib/app";
import { tellBack } from "../lib/back";
import { usePhone, usePhoneLayout } from "../lib/phone";
import { installUpdate, type UpdateView, updateView, useUpdated, useUpdates } from "../lib/updates";
import { CopyRow } from "../dialogs/CopyRow";
import { AskHost, confirmDialog, promptDialog } from "../dialogs/ask";
import { SettingsDialog } from "../dialogs/SettingsDialog";
import { ShareDialog } from "../dialogs/ShareDialog";
import { useEditor } from "../state/store";
import { Toast } from "../app/Toast";
import { relativeDate } from "../lib/dates";
import { AppIcon, BRAND, Mark, Wordmark } from "../ui/brand";
import { Dot } from "../dialogs/settingsLayout";
import { ContextMenuHost, type MenuEntry, MenuButton, openContextMenu, tidy } from "../ui/Menu";
import { TooltipHost } from "../ui/Tooltip";
import { Empty } from "./Empty";
import { Thumb } from "./Thumb";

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

const notify = (text: string) => useEditor.getState().notify(text);
const copy = (text: string) =>
  void navigator.clipboard.writeText(text).then(
    () => notify("Copied"),
    () => notify("Couldn't copy. Select the text and copy it instead."),
  );
const failed = (what: string) => (e: Error) => notify(`${what}: ${e.message}`);
const openSettings = () => useEditor.getState().set({ dialog: "settings", settingsSection: null });

type HostedInfo = Extract<ServerInfo, { mode: "hosted" }>;

/** The server's own name: a machine's on a private network ("studio" of studio.tail1234.ts.net), or its address. */
function serverName({ personal, publicUrl }: HostedInfo) {
  const { hostname, host } = new URL(publicUrl);
  if (personal?.tailscale) return personal.tailscale.name;
  return hostname.endsWith(".ts.net") || hostname.endsWith(".local") ? hostname.split(".")[0] : host;
}

export function Dashboard({ info }: { info: HostedInfo }) {
  const [files, setFiles] = useState<FileView[] | null>(null);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [sharing, setSharing] = useState<FileView | null>(null);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");
  const dialog = useEditor((s) => s.dialog);
  const layout = usePhoneLayout();
  const phone = layout !== null;
  // One person's own are designs, as in the desktop app; a team shares files.
  const [one, many, Many] = info.personal ? ["design", "designs", "Designs"] : ["file", "files", "Files"];

  /** `quiet`: again, over a list that's there: failing leaves it. */
  const load = (quiet = false) => {
    if (!quiet) setError("");
    api<{ files: FileView[] }>("/api/files", { global: true })
      .then((r) => setFiles([...r.files].sort((a, b) => b.updatedAt - a.updatedAt)))
      .catch((e: Error) => !quiet && setError(e.message));
    api<{ connections: Connection[] }>("/api/connections", { global: true })
      .then((r) => setConnections(r.connections))
      .catch(() => {});
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: loads the files once, on mount
  useEffect(() => {
    document.title = `${Many} · ${BRAND}`;
    load();
    // Back from somewhere else: what changed there shows.
    const back = () => document.visibilityState === "visible" && load(true);
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, []);
  useEffect(tellBack, []);

  const scroller = useRef<HTMLElement>(null);
  const there = files !== null || error !== "";
  // Back from a design, the list is where it was. (The history entry keeps the place: opened anew it starts at the top.)
  useLayoutEffect(() => {
    if (!there) return;
    const el = scroller.current!;
    const { scroll } = (history.state ?? {}) as { scroll?: number };
    if (scroll) el.scrollTop = scroll;
    let t = 0;
    const keep = () => {
      clearTimeout(t);
      t = window.setTimeout(() => history.replaceState({ ...history.state, scroll: el.scrollTop }, ""), 120);
    };
    el.addEventListener("scroll", keep, { passive: true });
    app?.ready("start");
    return () => {
      clearTimeout(t);
      el.removeEventListener("scroll", keep);
    };
  }, [there]);

  /** It opens at once; naming it can wait until there's something to name. */
  const create = async () => {
    const taken = new Set(files?.map((f) => f.name));
    let name = "Untitled";
    for (let n = 2; taken.has(name); n++) name = `Untitled ${n}`;
    setCreating(true);
    try {
      const r = await api<{ file: FileView }>("/api/files", { global: true, body: { name } });
      location.assign(r.file.url);
    } catch (e) {
      failed(`Couldn't create the ${one}`)(e as Error);
      setCreating(false);
    }
  };
  const rename = async (f: FileView) => {
    const name = await promptDialog({ title: `Rename ${one}`, label: "Name", value: f.name, confirm: "Rename" });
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

  const wanted = query.trim().toLowerCase();
  const found = files?.filter((f) => f.name.toLowerCase().includes(wanted)) ?? [];
  const mine = found.filter((f) => f.isOwner);
  const shared = found.filter((f) => !f.isOwner);
  // Once they don't fit the screen.
  const searchable = (files?.length ?? 0) > 6 || query !== "";
  const actions = { onRename: rename, onShare: setSharing, onRemove: remove };
  const list = (items: FileView[], latest = false) =>
    phone ? (
      <PhoneList items={items} latest={latest} {...actions} />
    ) : (
      <ul className={GRID}>
        {items.map((f) => (
          <FileCard key={f.id} f={f} {...actions} />
        ))}
      </ul>
    );

  let body: ReactNode;
  if (error) {
    body = (
      <div className="flex flex-col items-center gap-1 px-4 py-16 text-center" role="alert">
        <p className="m-0 font-semibold">Couldn't load your {many}</p>
        <p className="m-0 max-w-[46ch] text-muted-foreground">{error}</p>
        <Button variant="secondary" className="mt-3" onClick={() => load()}>
          Try again
        </Button>
      </div>
    );
  } else if (files === null) {
    body = phone ? (
      <PhoneList loading={`Loading ${many}…`} />
    ) : (
      <ul className={GRID} aria-busy="true">
        <li className="sr-only" role="status">
          Loading {many}…
        </li>
        {[0, 1, 2].map((i) => (
          <li key={i} className="flex min-w-0 flex-col gap-2 motion-safe:animate-pulse" aria-hidden="true">
            <div className={THUMB} />
            <div className="flex flex-col gap-1.5 px-0.5 pt-0.5 pb-1">
              <span className="h-2.5 w-3/5 rounded-sm bg-muted" />
              <span className="h-2 w-2/5 rounded-sm bg-muted" />
            </div>
          </li>
        ))}
      </ul>
    );
  } else if (wanted && !found.length) {
    body = <Empty layout={phone ? undefined : "grid"} title={`No ${many} match “${query.trim()}”`} />;
  } else {
    body = (
      <>
        {wanted && !mine.length ? null : mine.length > 0 ? (
          // What you were working on last; not when you look for something.
          list(mine, !wanted)
        ) : (
          <Empty
            layout={phone ? "phone" : "grid"}
            title={`No ${many} yet`}
            text={phone ? "Tap + to start one." : `Start with New ${one}, or ask your AI to make one.`}
          />
        )}
        {shared.length > 0 && (
          <>
            <h2 className="m-0 mt-8 mb-3 text-sm font-semibold first:mt-0">Shared with you</h2>
            {list(shared)}
          </>
        )}
      </>
    );
  }

  return (
    // `--covered`: messages stand above the button at the bottom.
    <div className="relative flex h-full flex-col bg-background text-sm phone:[--covered:calc(var(--safe-bottom)+(--spacing(16)))]">
      {phone ? (
        <PhoneHeader title={Many} server={serverName(info)}>
          {layout === "landscape" && searchable && <FileSearch many={many} value={query} onChange={setQuery} className="ml-auto w-60" />}
        </PhoneHeader>
      ) : (
        <header className="flex h-12 flex-none items-center gap-2 border-b pr-3 pl-5 max-sm:pr-2 max-sm:pl-4 pointer-coarse:h-14">
          <Mark className="size-6" />
          <Wordmark className="h-3 max-sm:hidden" />
          <span className="mx-1.5 h-4 w-px bg-border" aria-hidden />
          <h1 className="m-0 min-w-0 flex-1 truncate text-sm font-semibold">{Many}</h1>
          {searchable && <FileSearch many={many} value={query} onChange={setQuery} className="mr-1 w-56 max-sm:w-32" />}
          <Button variant="ghost" className="pointer-coarse:h-9 pointer-coarse:px-3" onClick={openSettings}>
            Settings
          </Button>
          {/* On a personal server each device signs out from the list of devices (Settings). */}
          {!info.personal && (
            <>
              <span className="max-w-50 truncate text-xs text-muted-foreground max-sm:hidden">{info.user?.name}</span>
              <form method="post" action="/logout" className="m-0">
                <Button type="submit" variant="outline" className="pointer-coarse:h-9 pointer-coarse:px-3">
                  Sign out
                </Button>
              </form>
            </>
          )}
          <Button className="dash-new pointer-coarse:h-9 pointer-coarse:px-3" disabled={creating} onClick={() => void create()}>
            <Plus aria-hidden /> New {one}
          </Button>
        </header>
      )}
      <main
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5 max-sm:p-4 phone:pt-2 phone:pr-[calc(var(--safe-right)+(--spacing(4)))] phone:pb-[calc(var(--safe-bottom)+(--spacing(20)))] phone:pl-[calc(var(--safe-left)+(--spacing(4)))]"
      >
        {app && <AppUpdate />}
        {layout === "portrait" && searchable && <FileSearch many={many} value={query} onChange={setQuery} className="mb-4" />}
        {body}
        {!info.personal && (
          <section className="mt-12 flex max-w-180 flex-col gap-2.5 border-t pt-5">
            <h2 className="m-0 text-sm font-semibold">Connect your AI</h2>
            <p className="m-0 text-muted-foreground">
              Add this URL as a custom connector in claude.ai, ChatGPT or any remote MCP client. It works on the file you have open (or ask
              it to list and open files).
            </p>
            <CopyRow code={info.mcpUrl} onCopy={() => copy(info.mcpUrl)} />
            <p className="m-0 mt-1.5 text-muted-foreground">Claude Code</p>
            <CopyRow
              code={`claude mcp add --transport http forma ${info.mcpUrl}`}
              onCopy={() => copy(`claude mcp add --transport http forma ${info.mcpUrl}`)}
            />
            {connections.length > 0 && (
              <>
                <h3 className="m-0 mt-3 text-sm font-semibold">Connected apps</h3>
                <ul className="m-0 flex list-none flex-col divide-y p-0">
                  {connections.map((c) => (
                    <li key={c.clientId} className="flex min-h-10 items-center justify-between gap-2 py-1.5">
                      <span className="min-w-0 truncate">{c.name}</span>
                      <Button variant="secondary" size="sm" aria-label={`Disconnect ${c.name}`} onClick={() => void disconnect(c)}>
                        Disconnect
                      </Button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}
      </main>
      {phone && (
        // Under the thumb, as the bar in a design is.
        <Button
          size="icon"
          className="dash-new absolute right-[calc(var(--safe-right)+(--spacing(4)))] bottom-[calc(var(--safe-bottom)+(--spacing(4)))] z-10 size-12 rounded-2xl shadow-overlay [&_svg:not([class*='size-'])]:size-5.5"
          aria-label={`New ${one}`}
          disabled={creating}
          onClick={() => void create()}
        >
          <Plus />
        </Button>
      )}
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
      <ContextMenuHost />
      <AskHost />
      <TooltipHost />
      <Toast />
    </div>
  );
}

/** The top of the page on a phone: where you are, and in the Android app which of your servers this is. (One line, held sideways.) */
function PhoneHeader({ title, server, children }: { title: string; server: string; children?: ReactNode }) {
  return (
    <header className="flex flex-none items-start gap-1 phone-wide:items-center phone-wide:gap-3 phone-wide:pb-2 pt-[calc(var(--safe-top)+(--spacing(3)))] pr-[calc(var(--safe-right)+(--spacing(4)))] pb-3 pl-[calc(var(--safe-left)+(--spacing(4)))]">
      <div className="flex min-w-0 flex-1 flex-col items-start phone-wide:flex-row phone-wide:items-center phone-wide:gap-5">
        <h1 className="m-0 max-w-full truncate text-2xl font-semibold tracking-tight phone-wide:text-xl">{title}</h1>
        {app && (
          <button
            type="button"
            className="-mx-2 flex h-8 max-w-full items-center gap-2 rounded-md px-2 text-sm text-muted-foreground active:bg-muted"
            aria-label={`Connected to ${server}. Switch server`}
            onClick={() => app?.servers()}
          >
            <Dot tone="ok" />
            <span className="min-w-0 truncate">{server}</span>
            <ChevronDown className="size-3 flex-none" aria-hidden />
          </button>
        )}
      </div>
      {children}
      <Button
        variant="ghost"
        size="icon"
        className="-mt-1 -mr-2 size-10 phone-wide:mt-0 [&_svg:not([class*='size-'])]:size-5"
        aria-label="Settings"
        onClick={openSettings}
      >
        <Settings />
      </Button>
    </header>
  );
}

/**
 * In the Android app: there's a new version of it, how installing that goes, and that it's done. (One that goes in by
 * itself when you leave the app says nothing.)
 */
function AppUpdate() {
  const s = useUpdates();
  const updated = useUpdated();
  if (!s) return null;
  const view: UpdateView | null =
    s.update && (s.error || ["available", "downloading", "installing"].includes(s.phase))
      ? updateView(s)
      : updated && { title: "Updated", version: updated.version, note: null, busy: false, progress: null, end: "ok", action: null };
  if (!view) return null;
  return (
    <section
      aria-label={`${BRAND}'s own updates`}
      className="mb-4 flex items-center gap-3 rounded-xl border p-2.5 duration-200 ease-out animate-in fade-in-0"
    >
      <button
        type="button"
        className="-m-1 flex min-w-0 flex-1 items-center gap-3 rounded-lg p-1 text-left outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring active:bg-muted"
        onClick={() => useEditor.getState().set({ dialog: "settings", settingsSection: "updates" })}
      >
        <AppIcon busy={view.busy} progress={view.progress} badge={view.end} className="size-9" />
        <span className="flex min-w-0 flex-col" role="status">
          <span className="text-sm font-medium tabular-nums">{view.title}</span>
          <span className="text-xs wrap-anywhere text-muted-foreground">
            {s.phase === "installing" && view.note ? view.note : view.version}
          </span>
        </span>
      </button>
      {view.action && (
        <Button className="h-8 px-3" onClick={() => installUpdate(s)}>
          {view.action}
        </Button>
      )}
      {view.title === "Updated" && updated?.page && (
        <a className={cn(buttonVariants({ variant: "secondary" }), "h-8 px-3")} href={updated.page} target="_blank" rel="noreferrer">
          What's new
        </a>
      )}
    </section>
  );
}

/** Find one by its name. */
function FileSearch({
  many,
  value,
  onChange,
  className,
}: {
  many: string;
  value: string;
  onChange: (v: string) => void;
  className?: string;
}) {
  return (
    <div className={cn("relative", className)} role="search">
      <Search
        className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground phone:left-3 phone:size-4"
        aria-hidden
      />
      <Input
        type="search"
        enterKeyHint="search"
        className="dash-search pl-8 phone:rounded-lg phone:pr-9 phone:pl-9.5 [&::-webkit-search-cancel-button]:hidden"
        placeholder="Search"
        aria-label={`Search ${many}`}
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && value) {
            e.preventDefault();
            onChange("");
          }
          // On a phone: the keyboard goes, the results stay.
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
      {value && (
        <button
          type="button"
          className="absolute inset-y-0 right-0 grid w-7 place-items-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring phone:w-9"
          aria-label="Clear the search"
          onClick={() => onChange("")}
        >
          <X className="size-3.5 phone:size-4" aria-hidden />
        </button>
      )}
    </div>
  );
}

const GRID = "m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-x-4 gap-y-5 p-0 max-sm:grid-cols-2 max-sm:gap-x-3";
const THUMB = "dash-thumb aspect-4/3 rounded-lg border bg-canvas transition-[border-color] duration-100";

type Actions = Record<"onRename" | "onShare" | "onRemove", (f: FileView) => void>;

/** What a card and a row of the list share: when it was edited, and what can be done with it. */
function useFile(f: FileView, { onRename, onShare, onRemove }: Actions) {
  const phone = usePhone();
  const src = (fit: "one" | "several" | "fill") => (w: number, h: number) =>
    `/d/${f.id}/thumbnail?w=${w}&h=${h}&fit=${fit}&v=${f.updatedAt}`;
  const meta = [f.isOwner ? "" : f.owner, f.role === "view" ? "View only" : ""].filter(Boolean);
  const edited = (
    <>
      {meta.map((m) => `${m} · `)}
      <time dateTime={new Date(f.updatedAt).toISOString()} title={new Date(f.updatedAt).toLocaleString()}>
        Edited {relativeDate(f.updatedAt)}
      </time>
    </>
  );
  /** Which one the menu is about, when it covers the list. */
  const heading = (
    <span className="flex min-w-0 items-center gap-3 pt-1 pb-1.5">
      <Thumb className={cn(TILE, "size-11 rounded-lg")} name={f.name} src={src("fill")} />
      <span className="flex min-w-0 flex-col">
        <span className="truncate">{f.name}</span>
        <span className="truncate text-xs font-normal text-muted-foreground">{edited}</span>
      </span>
    </span>
  );
  const items = (): MenuEntry[] =>
    tidy([
      // On a phone that's a tap on it.
      !phone && { label: "Open", icon: ExternalLink, run: () => location.assign(f.url) },
      { label: "Share…", icon: Share2, run: () => onShare(f) },
      f.role === "edit" && { label: "Rename…", icon: Pencil, run: () => onRename(f) },
      "separator",
      f.isOwner
        ? { label: "Delete…", icon: Trash2, danger: true, run: () => onRemove(f) }
        : { label: "Leave…", icon: LogOut, danger: true, run: () => onRemove(f) },
    ]);
  const onContextMenu = (e: MouseEvent<HTMLElement>) => {
    e.preventDefault();
    const keyboard = !e.clientX && !e.clientY;
    const r = e.currentTarget.getBoundingClientRect();
    openContextMenu(keyboard ? { x: r.left + 24, y: r.top + 24 } : { x: e.clientX, y: e.clientY }, items(), f.name, keyboard, heading);
  };
  return {
    src,
    edited,
    onContextMenu,
    /** Stretched over all of it (::after), so the picture opens the file too. */
    link: (className?: string) => (
      <a
        className={cn("dash-open font-medium text-inherit no-underline outline-none after:absolute after:inset-0 after:z-1", className)}
        href={f.url}
        data-id={f.id}
        title={f.name}
        draggable={!phone}
      >
        {f.name}
      </a>
    ),
    more: (className?: string) => (
      <MenuButton
        label={`More actions for ${f.name}`}
        title="More"
        heading={heading}
        items={items}
        align="end"
        className={cn(buttonVariants({ variant: "ghost", size: "icon-sm" }), "dash-more z-2", className)}
      >
        {phone ? <MoreVertical className="size-4" /> : <MoreHorizontal />}
      </MenuButton>
    ),
  };
}

/** A file as a card: its first frame, its name, and what to do with it in a menu (the ⋯ button or a right-click). */
function FileCard({ f, ...actions }: { f: FileView } & Actions) {
  const { src, edited, onContextMenu, link, more } = useFile(f, actions);
  return (
    <li className="dash-card group/card relative flex min-w-0 flex-col gap-2" onContextMenu={onContextMenu} data-hold>
      <Thumb
        className={cn(
          THUMB,
          "group-hover/card:border-[color-mix(in_srgb,var(--of-text)_22%,var(--of-border))]",
          "keys:group-has-[.dash-open:focus-visible]/card:outline-2 keys:group-has-[.dash-open:focus-visible]/card:outline-offset-2 keys:group-has-[.dash-open:focus-visible]/card:outline-ring",
        )}
        name={f.name}
        src={src("one")}
      />
      <div className="flex min-w-0 flex-col gap-0.5 px-0.5 pointer-coarse:pr-10">
        {link("truncate")}
        <span className="truncate text-xs text-muted-foreground">{edited}</span>
      </div>
      {more(
        cn(
          "absolute top-2 right-2 bg-background opacity-0 shadow-overlay group-hover/card:opacity-100 hover:bg-background focus-visible:opacity-100 aria-expanded:opacity-100",
          // Without hover it can't hide: beside the name instead, off the picture.
          "pointer-coarse:top-auto pointer-coarse:-right-2 pointer-coarse:bottom-0 pointer-coarse:size-10 pointer-coarse:bg-transparent pointer-coarse:text-muted-foreground pointer-coarse:opacity-100 pointer-coarse:shadow-none",
        ),
      )}
    </li>
  );
}

/** A small picture of a design, filled with the top of its first frame. */
const TILE = "dash-thumb flex-none border bg-canvas";
const PRESSED =
  "transition-[scale] duration-150 ease-out not-has-[button:active]:active:scale-98 motion-reduce:transition-none keys:has-[.dash-open:focus-visible]:outline-2 keys:has-[.dash-open:focus-visible]:outline-offset-4 keys:has-[.dash-open:focus-visible]:outline-ring";

/**
 * On a phone: the design you worked on last as wide as the screen, with as many of its frames as fit side by side, and
 * a row for each of the others, where a name has room. Held sideways the two are beside each other. (Holding a finger
 * on one opens its menu too.)
 */
function PhoneList({
  items = [],
  latest = false,
  loading,
  ...actions
}: { items?: FileView[]; latest?: boolean; loading?: string } & Partial<Actions>) {
  const wide = usePhoneLayout() === "landscape";
  const does = actions as Actions;
  const [first, rest] = latest ? [items[0], items.slice(1)] : [undefined, items];
  if (loading)
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          {loading}
        </p>
        <div className="flex flex-col gap-5 motion-safe:animate-pulse phone-wide:flex-row" aria-hidden="true">
          <div className={cn(LATEST, "phone-wide:w-60")} />
          <div className="flex flex-1 flex-col gap-4">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-3.5">
                <div className={cn(TILE, "size-14 rounded-xl")} />
                <div className="flex flex-1 flex-col gap-2">
                  <span className="h-2.5 w-3/5 rounded-sm bg-muted" />
                  <span className="h-2 w-2/5 rounded-sm bg-muted" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  return (
    <ul
      className={cn("m-0 grid list-none p-0", wide && (first ? "grid-cols-[--spacing(60)_minmax(0,1fr)] gap-x-6" : "grid-cols-2 gap-x-6"))}
    >
      {first && <Latest key={first.id} f={first} {...does} />}
      {rest.map((f) => (
        <FileRow key={f.id} f={f} className={wide && first ? "col-start-2" : undefined} {...does} />
      ))}
    </ul>
  );
}

const LATEST = "dash-thumb aspect-16/10 rounded-2xl border bg-canvas";

function Latest({ f, ...actions }: { f: FileView } & Actions) {
  const { src, edited, onContextMenu, link, more } = useFile(f, actions);
  return (
    <li
      className={cn(
        "dash-card relative mb-3 flex min-w-0 flex-col gap-2 rounded-2xl phone-wide:sticky phone-wide:top-0 phone-wide:row-span-40 phone-wide:self-start",
        PRESSED,
      )}
      onContextMenu={onContextMenu}
      data-hold
    >
      <Thumb className={LATEST} name={f.name} src={src("several")} />
      <div className="flex min-w-0 items-center">
        <div className="flex min-w-0 flex-1 flex-col px-0.5">
          {link("truncate text-base")}
          <span className="truncate text-xs text-muted-foreground">{edited}</span>
        </div>
        {more("relative -mr-2 size-10 flex-none text-muted-foreground")}
      </div>
    </li>
  );
}

function FileRow({ f, className, ...actions }: { f: FileView; className?: string } & Actions) {
  const { src, edited, onContextMenu, link, more } = useFile(f, actions);
  return (
    <li
      className={cn("dash-card relative flex min-w-0 items-center gap-3.5 rounded-xl py-2", PRESSED, className)}
      onContextMenu={onContextMenu}
      data-hold
    >
      <Thumb className={cn(TILE, "size-14 rounded-xl")} name={f.name} src={src("fill")} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {link("line-clamp-2 leading-snug wrap-anywhere")}
        <span className="truncate text-xs text-muted-foreground">{edited}</span>
      </div>
      {more("relative -mr-2 size-10 flex-none text-muted-foreground")}
    </li>
  );
}
