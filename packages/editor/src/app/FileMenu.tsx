/**
 * The file's corner (top of the left panel, like Figma): the main menu behind the app and file
 * name, and whether changes are live. The same menu sits atop the collapsed rail and, with the
 * left panel hidden, floats at the canvas's top left.
 */
import { useEffect, useState } from "react";
import { designNameProblem } from "@design/core";
import {
  BookOpen,
  ChevronDown,
  Contrast,
  FilePlus,
  Folder,
  FolderOpen,
  LayoutDashboard,
  MessageSquare,
  PanelLeft,
  Pencil,
  Puzzle,
  RefreshCw,
  X,
  Copy,
  History,
  Info,
  LogOut,
  Monitor,
  Moon,
  SelectMatching,
  Sun,
  Design,
  InterfaceScale,
} from "@/ui/icons";
import { setTheme, useAppearance } from "../lib/appearance";
import { promptDialog } from "../dialogs/ask";
import { item, toggleChat } from "../commands/actions";
import { api } from "../lib/api";
import { desktop, type RecentDesign } from "../lib/desktop";
import { alignSubmenu, booleanSubmenu, shapeItems } from "../commands/contextMenus";
import { withKeys } from "../commands/keys";
import { canEdit, setPanels, useEditor } from "../state/store";
import { Badge } from "../ui/badge";
import { Button, buttonVariants } from "../ui/button";
import { cn } from "../lib/utils";
import { MenuButton, tidy, type MenuEntry } from "../ui/Menu";

type PluginInfo = { id: string; name: string; description: string; main: string; builtin: boolean; width?: number; height?: number };

/** View settings, shared by the main menu's View submenu and the zoom menu. */
export function viewItems(withIcons: boolean): MenuEntry[] {
  const { panels, commentsOpen, chatOpen, rulers, pixelGrid, outlines, guidesVisible } = useEditor.getState();
  const icon = withIcons ? {} : { icon: undefined };
  return tidy([
    withIcons && item("view.zoomIn"),
    withIcons && item("view.zoomOut"),
    withIcons && item("view.zoom100"),
    withIcons && item("view.fit"),
    withIcons && item("view.selection"),
    withIcons && "separator",
    item("view.left", { checked: panels.left, ...icon }),
    panels.left && item("view.leftRail", { checked: panels.leftRail, ...icon }),
    item("view.right", { checked: panels.right, ...icon }),
    item("view.minimap", { checked: panels.minimap, ...icon }),
    item("view.followAI", { checked: useEditor.getState().followAI, ...icon }),
    item("view.panels"),
    "separator",
    item("view.rulers", { checked: rulers, ...icon }),
    item("view.guides", { checked: guidesVisible, ...icon }),
    item("view.pixelGrid", { checked: pixelGrid, ...icon }),
    item("view.outlines", { checked: outlines, ...icon }),
    withIcons && item("view.collapseLayers"),
    withIcons && "separator",
    withIcons && item("view.preview"),
    withIcons && item("view.comments", { checked: commentsOpen }),
    // A check item toggles; the shortcut (and quick actions) open the chat and go to its message box.
    withIcons && item("view.chat", { checked: chatOpen, run: toggleChat }),
  ]);
}

/** "Show in Finder", in the words of each system's file manager. */
const REVEAL = { darwin: "Show in Finder", win32: "Show in Explorer", linux: "Show in Files" } as const;
const REPO = "https://github.com/freeeranger/design";

/** Rename this design (its folder): the window reloads it from the new folder. */
async function renameDesign(app: NonNullable<typeof desktop>) {
  const current = useEditor.getState().server?.name ?? "";
  const name = await promptDialog({
    title: "Rename design",
    label: "Name",
    value: current,
    confirm: "Rename",
    validate: designNameProblem,
  });
  if (name !== null && name !== current) await app.rename(null, name);
}

const openAppearance = () => useEditor.getState().set({ dialog: "settings", settingsSection: "appearance" });

/** The theme (View › Theme): the system's, light or dark. */
export function themeItems(): MenuEntry[] {
  const { theme } = useAppearance.getState();
  return [
    { label: "System", icon: Monitor, checked: theme === "system", run: () => setTheme("system") },
    { label: "Light", icon: Sun, checked: theme === "light", run: () => setTheme("light") },
    { label: "Dark", icon: Moon, checked: theme === "dark", run: () => setTheme("dark") },
  ];
}

/**
 * The menus, as lists built when one opens (plugins and recent designs can change: they're loaded again
 * each time). `main()` is everything in one menu (the file corner, in a browser and on a Mac); the title bar
 * on Windows and Linux shows the rest as a menu bar, with `design()` behind the design's name.
 */
export function useMenus() {
  const [plugins, setPlugins] = useState<PluginInfo[] | null>(null);
  const [recent, setRecent] = useState<RecentDesign[] | null>(null);
  const hosted = useEditor((s) => s.hosted);
  const load = () => {
    void api<{ plugins: PluginInfo[] }>("/api/plugins")
      .then((r) => setPlugins(r.plugins))
      .catch(() => setPlugins([]));
    void desktop
      ?.recent()
      .then(setRecent)
      .catch(() => setRecent([]));
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: loads the lists once, when the menu mounts
  useEffect(() => void load(), []);

  const edit = (): MenuEntry[] =>
    tidy([
      item("edit.undo"),
      item("edit.redo"),
      "separator",
      item("edit.cut"),
      item("edit.copy"),
      item("edit.paste"),
      item("edit.pasteInPlace"),
      item("edit.pasteReplace"),
      {
        label: "Copy as",
        icon: Copy,
        submenu: tidy([item("edit.copyCode"), item("edit.copyPNG"), item("edit.copySVG")]),
      },
      item("edit.copyProperties"),
      item("edit.pasteProperties"),
      item("edit.duplicate"),
      item("edit.delete"),
      "separator",
      item("edit.selectAll"),
      {
        label: "Select matching",
        icon: SelectMatching,
        submenu: tidy([
          item("edit.selectMatching", { label: "Matching layers" }),
          "separator",
          item("edit.selectSameFill", { label: "Same fill" }),
          item("edit.selectSameStroke", { label: "Same stroke" }),
          item("edit.selectSameFont", { label: "Same font" }),
          item("edit.selectSameInstance", { label: "Same component" }),
        ]),
      },
      item("edit.rename"),
      "separator",
      item("edit.find"),
      item("edit.searchLayers"),
      item("edit.eyedropper"),
    ]);

  const view = (): MenuEntry[] =>
    tidy([
      ...viewItems(true),
      "separator",
      { label: "Theme", icon: Contrast, submenu: themeItems() },
      desktop && { label: "Interface scale…", icon: InterfaceScale, run: openAppearance },
    ]);

  const object = (): MenuEntry[] =>
    canEdit()
      ? tidy([
          item("arrange.group"),
          item("arrange.frame"),
          item("arrange.ungroup"),
          item("arrange.autoLayout"),
          alignSubmenu(true),
          item("arrange.tidy"),
          item("arrange.flipH"),
          item("arrange.flipV"),
          "separator",
          booleanSubmenu(true),
          ...shapeItems((id) => item(id)),
          "separator",
          item("arrange.front"),
          item("arrange.forward"),
          item("arrange.backward"),
          item("arrange.back"),
          "separator",
          item("arrange.hide"),
          item("arrange.lock"),
          "separator",
          item("component.create"),
          item("component.addVariant"),
          item("component.combine"),
          item("component.main"),
          item("component.reset"),
          item("component.detach"),
        ])
      : [{ note: "You can view this file, not change it." }];

  const pluginList = (): MenuEntry[] =>
    plugins?.length
      ? plugins.map((p) => ({
          label: p.name,
          icon: Puzzle,
          title: p.description,
          run: () => useEditor.getState().set({ plugin: { id: p.id, name: p.name, main: p.main, width: p.width, height: p.height } }),
        }))
      : [{ note: plugins ? "No plugins. Add one to the design's plugins/ folder." : "Loading…" }];

  /** This design, and the others to switch to (the title bar's design menu). */
  const design = (): MenuEntry[] => {
    void load();
    const app = desktop;
    const name = useEditor.getState().server?.name ?? "This design";
    return tidy([
      { heading: "Designs" },
      { label: name, icon: Design, checked: true },
      ...(recent ?? []).slice(0, 6).map((r) => ({ label: r.name, icon: Design, title: r.dir, run: () => app?.openRecent(r.dir) })),
      app && { label: "All designs…", icon: LayoutDashboard, run: () => app.showStart() },
      "separator",
      app && { label: "Rename…", icon: Pencil, run: () => void renameDesign(app) },
      item("file.brief"),
      item("file.import"),
      item("file.export"),
      item("file.versions"),
      app && { label: REVEAL[app.platform], icon: Folder, run: () => app.reveal() },
      "separator",
      app && { label: "Close design", icon: X, keys: "Mod+W", run: () => app.close() },
    ]);
  };

  const file = (): MenuEntry[] => {
    const app = desktop;
    return tidy([
      app && { label: "New design…", icon: FilePlus, keys: "Mod+N", run: () => app.newDesign() },
      app && { label: "Open…", icon: FolderOpen, keys: "Mod+O", run: () => app.openDesign() },
      "separator",
      item("file.settings"),
      "separator",
      app && { label: "Quit", icon: LogOut, keys: "Mod+Q", run: () => app.quit() },
    ]);
  };

  const help = (): MenuEntry[] => {
    const app = desktop;
    return tidy([
      item("file.palette"),
      item("file.shortcuts"),
      "separator",
      { label: "Documentation", icon: BookOpen, run: () => void window.open(`${REPO}#readme`, "_blank") },
      { label: "Report an issue", icon: MessageSquare, run: () => void window.open(`${REPO}/issues`, "_blank") },
      "separator",
      app && { label: "Check for updates…", icon: RefreshCw, run: () => app.checkForUpdates() },
      app && { label: "About Design", icon: Info, run: () => app.about() },
    ]);
  };

  /** Everything in one menu. */
  const main = (): MenuEntry[] => {
    void load();
    const app = desktop;
    return tidy([
      hosted?.user && { label: "All files", icon: LayoutDashboard, run: () => location.assign("/") },
      app && { label: "All designs", icon: LayoutDashboard, run: () => app.showStart() },
      "separator",
      app && { label: "New design…", icon: FilePlus, keys: "Mod+N", run: () => app.newDesign() },
      app && { label: "Open…", icon: FolderOpen, keys: "Mod+O", run: () => app.openDesign() },
      app && {
        label: "Open recent",
        icon: History,
        submenu: recent?.length
          ? recent.map((r) => ({ label: r.name, icon: Design, title: r.dir, run: () => app.openRecent(r.dir) }))
          : [{ note: recent ? "No other designs yet." : "Loading…" }],
      },
      "separator",
      app && { label: "Rename…", icon: Pencil, run: () => void renameDesign(app) },
      app && { label: REVEAL[app.platform], icon: Folder, run: () => app.reveal() },
      app && { label: "Close design", icon: X, keys: "Mod+W", run: () => app.close() },
      "separator",
      item("file.palette"),
      "separator",
      { label: "Edit", submenu: edit() },
      { label: "View", submenu: view() },
      canEdit() && { label: "Object", submenu: object() },
      { label: "Plugins", icon: Puzzle, submenu: pluginList() },
      "separator",
      item("file.brief"),
      item("file.export"),
      item("file.import"),
      item("file.versions"),
      item("file.settings"),
      item("file.shortcuts"),
    ]);
  };

  return { main, design, file, edit, view, object, plugins: pluginList, help };
}

/**
 * Connected or not, as a dot on the app mark (amber while reconnecting). `status` / `is-on`: tests wait
 * for the connection by these (exactly one on screen).
 */
export function Status({ className }: { className?: string }) {
  const connected = useEditor((s) => s.connected);
  return (
    <span
      className={cn("status pointer-events-auto absolute grid size-2 place-items-center rounded-full", connected && "is-on", className)}
      role="status"
      title={
        connected ? "Connected: changes save and sync live" : "Reconnecting… your changes are kept and sent when the connection is back"
      }
    >
      <span
        className={cn(
          "size-full rounded-full ring-2 ring-(--status-ring,var(--color-background))",
          connected ? "bg-ok" : "animate-pulse bg-amber-500 motion-reduce:animate-none",
        )}
        aria-hidden
      />
      <span className="sr-only">{connected ? "Live" : "Reconnecting…"}</span>
    </span>
  );
}

/** The app mark: a geometric "d" (drawn, so it isn't read as part of the button's name). */
export function Mark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "grid size-5.5 flex-none place-items-center rounded-[7px] bg-primary text-primary-foreground shadow-[inset_0_0_0_1px_rgb(255_255_255/0.12),0_1px_2px_rgb(0_0_0/0.25)]",
        className,
      )}
      aria-hidden
    >
      <svg
        viewBox="0 0 20 20"
        className="size-3.5 stroke-primary-foreground"
        aria-hidden
        fill="none"
        strokeWidth={2.6}
        strokeLinecap="round"
      >
        <circle cx="8.4" cy="11.6" r="3.7" />
        <path d="M12.1 4.6v10.6" />
      </svg>
    </span>
  );
}

/** The main menu and status, as the top row of the left panel (or floating, `floating`). */
export function FileHeader({ floating = false }: { floating?: boolean }) {
  const items = useMenus().main;
  const server = useEditor((s) => s.server);
  const role = useEditor((s) => s.me?.role);
  return (
    <div
      className={cn(
        "file-header flex min-w-0 items-center gap-1",
        floating
          ? "is-floating h-10 rounded-xl border bg-popover p-1 pr-1.5 shadow-overlay [--status-ring:var(--color-popover)]"
          : "window-drag h-11 flex-none border-b px-1.5",
      )}
    >
      {/* The name starts with the visible text (for voice control), then says what it is. */}
      <span className="relative flex min-w-0">
        <MenuButton
          className={cn(
            buttonVariants({ variant: "ghost", size: "lg" }),
            "h-8 min-w-0 gap-2 px-1.5 text-[13px] font-normal [&_svg]:text-muted-foreground",
          )}
          label={`${server?.name ?? "design"}, main menu`}
          title="Main menu"
          items={items}
        >
          <Mark />
          <span className="min-w-0 truncate font-semibold tracking-[-0.01em] text-foreground">{server?.name ?? "…"}</span>
          <ChevronDown className="size-3 flex-none" aria-hidden />
        </MenuButton>
        {/* On the mark's corner (6px padding + 22px mark). */}
        <Status className="top-[calc(50%+6px)] left-5.75" />
      </span>
      <span className="flex-1" />
      {role === "view" && <Badge variant="secondary">View only</Badge>}
      {floating && (
        <Button
          variant="ghost"
          size="icon"
          className="ml-0.5"
          aria-label="Show left panel"
          title={withKeys("Show left panel", "Mod+\\")}
          onClick={() => setPanels({ left: true })}
        >
          <PanelLeft />
        </Button>
      )}
    </div>
  );
}

/** The main menu atop the collapsed rail: the mark, with the status dot under it. */
export function RailMenu() {
  const items = useMenus().main;
  const server = useEditor((s) => s.server);
  return (
    <div className="relative pb-1">
      <MenuButton
        className={cn(buttonVariants({ variant: "ghost", size: "icon-lg" }))}
        label={`${server?.name ?? "design"}, main menu`}
        title="Main menu"
        items={items}
      >
        <Mark />
      </MenuButton>
      {/* On the mark's corner (5px inset + 22px mark). */}
      <Status className="top-5.5 left-5.5" />
    </div>
  );
}
