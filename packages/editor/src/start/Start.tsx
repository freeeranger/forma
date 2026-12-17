/**
 * The desktop app's start window (packages/desktop, served at /start by its design server): recent,
 * pinned and example designs with thumbnails, the folders they're in, new and open. Everything it
 * does goes through the app's bridge (lib/desktop.ts); thumbnails come from /start/<key>/thumbnail.
 */
import { type KeyboardEvent, type MouseEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { designNameProblem } from "@forma/core";
import { cn } from "@/lib/utils";
import { Button, buttonVariants } from "@/ui/button";
import {
  BookOpen,
  ChevronDown,
  ClipboardCopy,
  Download,
  ExternalLink,
  Folder,
  FolderOpen,
  History,
  Info,
  LayoutGrid,
  List,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  X,
} from "@/ui/icons";
import { Input } from "@/ui/input";
import { Select } from "@/ui/select";
import { Segmented } from "@/ui/segmented";
import { formatKeys } from "../commands/keys";
import { Thumb } from "../dashboard/Thumb";
import { AskHost, confirmDialog, promptDialog } from "../dialogs/ask";
import { desktop, type Library, type LibraryItem } from "../lib/desktop";
import { ContextMenuHost, type MenuEntry, MenuButton, openContextMenu, tidy } from "../ui/Menu";
import { BRAND, Mark, Wordmark } from "../ui/brand";
import { TooltipHost } from "../ui/Tooltip";
import { SettingsDialog } from "../dialogs/SettingsDialog";
import { AboutDialog } from "../dialogs/AboutDialog";
import { useEditor } from "../state/store";

type View = { kind: "recent" | "pinned" | "examples" } | { kind: "folder"; folder: string };
type Prefs = { sort: "opened" | "name"; layout: "grid" | "list" };

const PREFS = "forma-start";
function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) ?? "{}") as Partial<Prefs>;
    return { sort: p.sort === "name" ? "name" : "opened", layout: p.layout === "list" ? "list" : "grid" };
  } catch {
    return { sort: "opened", layout: "grid" };
  }
}

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
function ago(at: number): string {
  const s = (at - Date.now()) / 1000;
  const steps: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 31_536_000],
    ["month", 2_592_000],
    ["week", 604_800],
    ["day", 86_400],
    ["hour", 3600],
    ["minute", 60],
  ];
  for (const [unit, size] of steps) if (Math.abs(s) >= size) return relative.format(Math.round(s / size), unit);
  return relative.format(0, "minute");
}

const SHOW_IN = desktop?.platform === "darwin" ? "Show in Finder" : desktop?.platform === "win32" ? "Show in Explorer" : "Show in folder";
const TRASH = desktop?.platform === "win32" ? "Recycle Bin" : "Trash";
/** A path's folder names (without the ~ that stands for the home folder). */
const segments = (path: string) => path.split(/[\\/]/).filter((p) => p && p !== "~");

/** Folders as the sidebar names them: the last part of the path, or more of it where two would read alike. */
function folderLabels(folders: string[]): Map<string, string> {
  const labels = new Map<string, string>();
  const tail = (path: string, n: number) => segments(path).slice(-n).join("/");
  for (const f of folders) {
    let n = 1;
    const alike = () => folders.some((o) => o !== f && tail(o, n).toLowerCase() === tail(f, n).toLowerCase());
    while (n < segments(f).length && alike()) n++;
    labels.set(f, tail(f, n) || f);
  }
  return labels;
}

const openSettings = () => useEditor.getState().set({ dialog: "settings", settingsSection: null });

export function Start() {
  const [lib, setLib] = useState<Library | null>(null);
  const [version, setVersion] = useState("");
  const [update, setUpdate] = useState<{ checked: boolean; version: string | null }>({ checked: false, version: null });
  const dialog = useEditor((s) => s.dialog);
  // The logo's menu: the app's own things, and which version this is.
  const appMenu = (): MenuEntry[] =>
    tidy([
      { label: "Settings…", icon: Settings, keys: "Mod+,", run: openSettings },
      update.version
        ? { label: `Download ${BRAND} ${update.version}…`, icon: Download, run: () => desktop?.downloadUpdate() }
        : { label: "Check for updates…", icon: RefreshCw, run: () => desktop?.checkForUpdates() },
      { label: `About ${BRAND}`, icon: Info, run: () => useEditor.getState().set({ dialog: "about" }) },
      "separator",
      { note: `Version ${shortVersion(version)}${update.checked && !update.version ? " · Up to date" : ""}` },
    ]);
  const [view, setView] = useState<View>({ kind: "recent" });
  const [query, setQuery] = useState("");
  const [prefs, setPrefs] = useState(loadPrefs);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.title = BRAND;
    const load = () => void desktop?.library().then((l) => l && setLib(l));
    load();
    void desktop?.version().then(setVersion);
    void desktop?.update().then(setUpdate);
    const focusSearch = (e: globalThis.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key === ",") {
        e.preventDefault();
        openSettings();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener("keydown", focusSearch);
    const stop = desktop?.onRecentChanged(load);
    return () => {
      window.removeEventListener("keydown", focusSearch);
      stop?.();
    };
  }, []);
  useEffect(() => localStorage.setItem(PREFS, JSON.stringify(prefs)), [prefs]);

  // Your designs (recent and pinned, once each) by the folder they're in.
  const mine = useMemo(() => {
    const byDir = new Map<string, LibraryItem>();
    for (const item of [...(lib?.recent ?? []), ...(lib?.pinned ?? [])]) if (!byDir.has(item.dir)) byDir.set(item.dir, item);
    return [...byDir.values()];
  }, [lib]);
  const folders = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of mine) counts.set(item.folder, (counts.get(item.folder) ?? 0) + 1);
    const labels = folderLabels([...counts.keys()]);
    return [...counts]
      .map(([folder, count]) => ({ folder, count, label: labels.get(folder) ?? folder }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }, [mine]);
  // A folder whose designs all left the lists: back to Recent.
  const current: View = view.kind === "folder" && !folders.some((f) => f.folder === view.folder) ? { kind: "recent" } : view;

  const items = useMemo(() => {
    if (!lib) return [];
    let list =
      current.kind === "folder"
        ? mine.filter((i) => i.folder === current.folder)
        : current.kind === "pinned"
          ? lib.pinned
          : lib[current.kind];
    const q = query.trim().toLowerCase();
    if (q) list = list.filter((i) => i.name.toLowerCase().includes(q) || i.folder.toLowerCase().includes(q));
    if (current.kind === "examples") return list;
    return [...list].sort((a, b) =>
      prefs.sort === "name" ? a.name.localeCompare(b.name) : (b.openedAt ?? 0) - (a.openedAt ?? 0) || a.name.localeCompare(b.name),
    );
  }, [lib, mine, current, query, prefs.sort]);

  const title =
    current.kind === "folder"
      ? (folders.find((f) => f.folder === current.folder)?.label ?? "Folder")
      : { recent: "Recent", pinned: "Pinned", examples: "Examples" }[current.kind];
  const go = (next: View) => {
    setView(next);
    document.querySelector<HTMLElement>(".start-content")?.scrollTo(0, 0);
  };

  let body: ReactNode = null;
  if (lib && !items.length) {
    body = query.trim() ? (
      <Empty layout={prefs.layout} title={`No designs match “${query.trim()}”`} />
    ) : current.kind === "pinned" ? (
      <Empty layout={prefs.layout} title="Nothing pinned yet" text="Pin a design from its menu to keep it here." />
    ) : current.kind === "examples" ? (
      <Empty layout={prefs.layout} title="No examples" />
    ) : (
      <Empty layout={prefs.layout} title="No recent designs" text="Designs you open show up here.">
        {lib.examples.length > 0 && (
          <button
            type="button"
            className="mt-2 cursor-pointer rounded-sm text-sm text-primary-text outline-none hover:underline focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
            onClick={() => go({ kind: "examples" })}
          >
            Browse examples →
          </button>
        )}
      </Empty>
    );
  } else if (lib) {
    body = <Designs items={items} layout={prefs.layout} examples={current.kind === "examples"} />;
  }

  return (
    <div className="flex h-full bg-background text-xs">
      <div className="window-corner window-drag" aria-hidden />
      <aside className="flex w-56 flex-none flex-col border-r" aria-label="Designs">
        <div className="window-drag flex h-12 flex-none items-center px-2.5 [html[data-desktop=darwin]:not([data-fullscreen])_&]:pl-[80px]">
          <MenuButton
            className={cn(buttonVariants({ variant: "ghost" }), "start-app-menu h-8 gap-2 px-1.5")}
            label={`${BRAND} menu`}
            title={`${BRAND} menu`}
            items={appMenu}
          >
            <Mark className="size-6" />
            <Wordmark className="h-3 text-foreground" />
            <ChevronDown className="size-3 text-muted-foreground" aria-hidden />
          </MenuButton>
        </div>
        <div className="px-2 pb-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              ref={search}
              type="search"
              className="start-search pl-7 [&::-webkit-search-cancel-button]:hidden"
              placeholder="Search"
              aria-label="Search designs"
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && query) {
                  e.preventDefault();
                  setQuery("");
                }
              }}
            />
          </div>
        </div>
        <nav className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-2" aria-label="Lists">
          <ul className="m-0 flex list-none flex-col gap-px p-0">
            <NavItem icon={<History />} label="Recent" current={current.kind === "recent"} onClick={() => go({ kind: "recent" })} />
            <NavItem
              icon={<Pin />}
              label="Pinned"
              count={lib?.pinned.length || undefined}
              current={current.kind === "pinned"}
              onClick={() => go({ kind: "pinned" })}
            />
            {!!lib?.examples.length && (
              <NavItem
                icon={<BookOpen />}
                label="Examples"
                current={current.kind === "examples"}
                onClick={() => go({ kind: "examples" })}
              />
            )}
          </ul>
          {folders.length > 1 && (
            <>
              <h2 className="m-0 px-2 pt-4 pb-1 text-2xs font-semibold text-muted-foreground">Folders</h2>
              <ul className="m-0 flex list-none flex-col gap-px p-0">
                {folders.map((f) => (
                  <NavItem
                    key={f.folder}
                    icon={<Folder />}
                    label={f.label}
                    title={f.folder}
                    count={f.count}
                    current={current.kind === "folder" && current.folder === f.folder}
                    onClick={() => go({ kind: "folder", folder: f.folder })}
                  />
                ))}
              </ul>
            </>
          )}
        </nav>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="titlebar-end window-drag flex h-12 flex-none items-center gap-2 border-b pr-3 pl-5">
          <h1 className="m-0 min-w-0 flex-1 truncate text-sm font-semibold">{title}</h1>
          {current.kind !== "examples" && (
            <Select
              label="Sort by"
              value={prefs.sort}
              options={[
                { value: "opened", label: "Last opened" },
                { value: "name", label: "Name" },
              ]}
              onChange={(v) => setPrefs((p) => ({ ...p, sort: v === "name" ? "name" : "opened" }))}
            />
          )}
          <Segmented
            label="Show as"
            value={prefs.layout}
            onChange={(layout) => setPrefs((p) => ({ ...p, layout }))}
            options={[
              { value: "grid", label: "Grid", icon: <LayoutGrid className="size-3.5" /> },
              { value: "list", label: "List", icon: <List className="size-3.5" /> },
            ]}
          />
          <span className="mx-1 h-4 w-px bg-border" aria-hidden />
          <Button variant="outline" title={`Open… (${formatKeys("Mod+O")})`} onClick={() => desktop?.openDesign()}>
            Open…
          </Button>
          <Button className="start-new" title={`New design (${formatKeys("Mod+N")})`} onClick={() => desktop?.newDesign()}>
            <Plus aria-hidden /> New design
          </Button>
        </header>
        <div className="start-content min-h-0 flex-1 overflow-y-auto p-5">{body}</div>
      </main>
      {dialog === "settings" && <SettingsDialog />}
      {dialog === "about" && <AboutDialog />}
      <ContextMenuHost />
      <TooltipHost />
      <AskHost />
    </div>
  );
}

function NavItem({
  icon,
  label,
  title,
  count,
  current,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  title?: string;
  count?: number;
  current: boolean;
  onClick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        title={title}
        aria-current={current ? "page" : undefined}
        onClick={onClick}
        className={cn(
          "start-nav flex h-7 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left outline-hidden",
          "focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
          "[&_svg]:size-3.5 [&_svg]:flex-none [&_svg]:text-muted-foreground",
          current ? "bg-muted font-medium" : "hover:bg-muted/60",
        )}
      >
        {icon}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {count !== undefined && <span className="text-2xs text-muted-foreground tabular-nums">{count}</span>}
      </button>
    </li>
  );
}

/**
 * Nothing to show: faint placeholder designs where they'd be (cards or rows, as the view is set), fading out,
 * and the message under them.
 */
function Empty({ layout, title, text, children }: { layout: string; title: string; text?: string; children?: ReactNode }) {
  const bar = "rounded-sm bg-muted";
  const ghosts =
    layout === "list" ? (
      <div className="flex flex-col gap-1 pt-7">
        {[0, 1, 2].map((i) => (
          <div key={i} className="grid h-14 grid-cols-[64px_minmax(0,2fr)_minmax(0,3fr)_144px] items-center gap-4 px-2">
            <div className="aspect-4/3 w-16 rounded-sm border bg-canvas" />
            <div className={cn(bar, "h-2.5 w-3/5")} />
            <div className={cn(bar, "h-2 w-2/5")} />
            <div className={cn(bar, "h-2 w-1/2")} />
          </div>
        ))}
      </div>
    ) : (
      // One row of cards, however many fit (later rows are 0 high).
      <div className="grid auto-rows-[0] grid-cols-[repeat(auto-fill,minmax(200px,1fr))] grid-rows-[auto] gap-x-4 overflow-hidden">
        {Array.from({ length: 12 }, (_, i) => (
          <div key={i} className="flex min-w-0 flex-col gap-2 overflow-hidden">
            <div className="aspect-4/3 rounded-lg border bg-canvas" />
            <div className="flex flex-col gap-1.5 px-0.5 pt-0.5 pb-1">
              <div className={cn(bar, "h-2.5 w-3/5")} />
              <div className={cn(bar, "h-2 w-2/5")} />
            </div>
          </div>
        ))}
      </div>
    );
  return (
    <div className="start-empty flex flex-col">
      <div className="pointer-events-none mask-b-from-0% mask-b-to-100% opacity-80 select-none" aria-hidden>
        {ghosts}
      </div>
      <div className="mt-6 flex flex-col items-center gap-1 text-center text-sm">
        <p className="m-0 font-semibold">{title}</p>
        {text && <p className="m-0 max-w-[46ch] text-muted-foreground">{text}</p>}
        {children}
      </div>
    </div>
  );
}

function open(item: LibraryItem, example: boolean) {
  if (example) desktop?.openExample(item.key);
  else desktop?.openRecent(item.dir);
}

async function rename(item: LibraryItem) {
  const name = await promptDialog({
    title: "Rename design",
    label: "Name",
    value: item.name,
    confirm: "Rename",
    validate: designNameProblem,
  });
  if (name !== null && name !== item.name) await desktop?.rename(item.dir, name);
}

async function trash(item: LibraryItem) {
  const ok = await confirmDialog({
    title: `Move “${item.name}” to the ${TRASH}?`,
    message: `Its folder goes to the ${TRASH}, where you can get it back.`,
    confirm: `Move to ${TRASH}`,
    danger: true,
  });
  if (ok) desktop?.trash(item.dir);
}

function menuFor(item: LibraryItem, example: boolean): MenuEntry[] {
  if (example) return [{ label: "Open a copy", icon: ExternalLink, run: () => open(item, true) }];
  const recent = item.openedAt !== null;
  return tidy([
    item.exists && { label: "Open", icon: ExternalLink, run: () => open(item, false) },
    item.pinned
      ? { label: "Unpin", icon: PinOff, run: () => desktop?.pin(item.dir, false) }
      : item.exists && { label: "Pin", icon: Pin, run: () => desktop?.pin(item.dir, true) },
    "separator",
    item.exists && { label: "Rename…", icon: Pencil, run: () => void rename(item) },
    item.exists && { label: "Duplicate", icon: ClipboardCopy, run: () => desktop?.duplicate(item.dir) },
    item.exists && { label: SHOW_IN, icon: FolderOpen, run: () => desktop?.revealDir(item.dir) },
    "separator",
    recent && { label: "Remove from recent", icon: X, run: () => desktop?.forgetRecent(item.dir) },
    item.exists && { label: `Move to ${TRASH}`, icon: Trash2, danger: true, run: () => void trash(item) },
  ]);
}

function meta(item: LibraryItem, example: boolean): string {
  if (example) return "Opens as a copy";
  if (!item.exists) return "Moved or deleted";
  return item.openedAt !== null ? `Opened ${ago(item.openedAt)}` : item.folder;
}

/** Arrow keys move between designs (up and down by a row of the grid); Delete takes one off the recent list; F2 renames. */
function onListKeys(e: KeyboardEvent<HTMLUListElement>, items: LibraryItem[], examples: boolean) {
  const links = [...e.currentTarget.querySelectorAll<HTMLButtonElement>(".start-open")];
  const i = links.indexOf(document.activeElement as HTMLButtonElement);
  if (i < 0) return;
  if (e.key === "F2" && !examples && items[i]?.exists) {
    e.preventDefault();
    void rename(items[i]);
    return;
  }
  if (e.key === "Delete" || e.key === "Backspace") {
    const item = items[i];
    if (item?.openedAt != null) {
      e.preventDefault();
      desktop?.forgetRecent(item.dir);
      requestAnimationFrame(() => (links[i + 1] ?? links[i - 1])?.focus());
    }
    return;
  }
  const top = (el: HTMLElement) => el.getBoundingClientRect().top;
  const columns = Math.max(1, links.filter((l) => top(l) === top(links[0])).length);
  const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns, Home: -i, End: links.length }[e.key];
  if (step === undefined) return;
  e.preventDefault();
  links[Math.min(links.length - 1, Math.max(0, i + step))]?.focus();
}

function Designs({ items, layout, examples }: { items: LibraryItem[]; layout: Prefs["layout"]; examples: boolean }) {
  const thumbSrc = (item: LibraryItem) => (w: number, h: number) => `/start/${item.key}/thumbnail?w=${w}&h=${h}&v=${item.openedAt ?? 0}`;
  const contextMenu = (item: LibraryItem) => (e: MouseEvent) => {
    e.preventDefault();
    const keyboard = !e.clientX && !e.clientY;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    openContextMenu(
      keyboard ? { x: r.left + 24, y: r.top + 24 } : { x: e.clientX, y: e.clientY },
      menuFor(item, examples),
      item.name,
      keyboard,
    );
  };
  const more = (item: LibraryItem, className: string) => (
    <MenuButton
      label={`More actions for ${item.name}`}
      title="More"
      items={() => menuFor(item, examples)}
      align="end"
      className={cn(buttonVariants({ variant: "ghost", size: "icon-sm" }), "start-more z-2", className)}
    >
      <MoreHorizontal />
    </MenuButton>
  );
  const name = (item: LibraryItem) => (
    <button
      type="button"
      className={cn(
        "start-open min-w-0 cursor-pointer truncate text-left font-medium outline-none after:absolute after:inset-0 after:z-1",
        !item.exists && "text-muted-foreground",
      )}
      onClick={() => open(item, examples)}
      onKeyDown={(e) => {
        if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
          e.preventDefault();
          const r = e.currentTarget.getBoundingClientRect();
          openContextMenu({ x: r.left, y: r.bottom }, menuFor(item, examples), item.name, true);
        }
      }}
    >
      {item.name}
    </button>
  );
  const thumb = (item: LibraryItem, className: string, compact = false) =>
    item.exists ? (
      <Thumb className={className} name={item.name} src={thumbSrc(item)} compact={compact} />
    ) : (
      <div className={cn("relative bg-canvas opacity-60", className)} aria-hidden />
    );

  if (layout === "list") {
    const row = "grid grid-cols-[64px_minmax(0,2fr)_minmax(0,3fr)_144px] items-center gap-4 px-2";
    return (
      <div className="flex flex-col">
        <div className={cn(row, "h-7 text-2xs font-semibold text-muted-foreground")} aria-hidden>
          <span className="col-start-2">Name</span>
          {!examples && <span>Folder</span>}
          {!examples && <span>Opened</span>}
        </div>
        <ul className="m-0 flex list-none flex-col p-0" aria-label="Designs" onKeyDown={(e) => onListKeys(e, items, examples)}>
          {items.map((item) => (
            <li
              key={item.key}
              className={cn(
                row,
                "start-item group/row relative h-14 rounded-md text-sm hover:bg-muted/60",
                "has-[.start-open:focus-visible]:outline-2 has-[.start-open:focus-visible]:outline-solid has-[.start-open:focus-visible]:-outline-offset-2 has-[.start-open:focus-visible]:outline-ring",
              )}
              onContextMenu={contextMenu(item)}
            >
              {thumb(item, "aspect-4/3 w-16 rounded-sm border", true)}
              <span className="flex min-w-0 items-center gap-1.5">
                {name(item)}
                {item.pinned && <Pin className="size-3 flex-none text-muted-foreground" aria-label="Pinned" />}
              </span>
              <span className="truncate text-xs text-muted-foreground" title={examples ? undefined : item.dir}>
                {examples ? "" : item.folder}
              </span>
              <span className="flex min-w-0 items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="truncate">
                  {examples ? "" : item.exists ? (item.openedAt !== null ? ago(item.openedAt) : "") : "Moved or deleted"}
                </span>
                {more(item, "flex-none opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100")}
              </span>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <ul
      className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-x-4 gap-y-5 p-0"
      aria-label="Designs"
      onKeyDown={(e) => onListKeys(e, items, examples)}
    >
      {items.map((item) => (
        <li key={item.key} className="start-item group/card relative flex min-w-0 flex-col gap-2 text-sm" onContextMenu={contextMenu(item)}>
          {thumb(
            item,
            cn(
              "aspect-4/3 rounded-lg border transition-[border-color] duration-100",
              "group-hover/card:border-[color-mix(in_srgb,var(--of-text)_22%,var(--of-border))]",
              "group-has-[.start-open:focus-visible]/card:outline-2 group-has-[.start-open:focus-visible]/card:outline-offset-2 group-has-[.start-open:focus-visible]/card:outline-ring",
            ),
          )}
          <div className="flex min-w-0 flex-col gap-0.5 px-0.5">
            <span className="flex min-w-0 items-center gap-1.5">
              {name(item)}
              {item.pinned && <Pin className="size-3 flex-none text-muted-foreground" aria-label="Pinned" />}
            </span>
            <span className="truncate text-xs text-muted-foreground" title={examples ? undefined : item.dir}>
              {meta(item, examples)}
            </span>
          </div>
          {more(
            item,
            "absolute top-2 right-2 bg-background shadow-overlay hover:bg-background opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 [@media(hover:none)]:opacity-100",
          )}
        </li>
      ))}
    </ul>
  );
}

/** "0.2.0" for a release; a development build's "0.2.0-dev.13+9c8b3e7" reads "0.2.0 dev". */
function shortVersion(v: string): string {
  const m = /^(\d+\.\d+\.\d+)-([a-z]+)/i.exec(v);
  return m ? `${m[1]} ${m[2]}` : v;
}
