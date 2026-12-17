/**
 * The app's menu. On a Mac it's the menu bar; on Windows and Linux it stays hidden (the editor has its
 * own main menu) and only its shortcuts are used.
 *
 * Editor commands are sent to the focused design window by id (the editor's commands/actions.ts) and
 * run there (editor lib/desktop.ts), so a menu item does exactly what the editor's own menu does. Cut,
 * copy and paste are the system's: they reach the editor as clipboard events.
 *
 * The editor handles its own shortcuts in the page. On Windows and Linux the menu only shows those
 * (a registered Shift+1 would also swallow the "!" typed into a field); it registers the ones the page
 * doesn't have: new, open, settings, close, quit.
 */
import { app, Menu, shell, type BrowserWindow, type KeyboardEvent, type MenuItemConstructorOptions } from "electron";
import type { Recent } from "./state";
import type { Update } from "./updates";

const mac = process.platform === "darwin";
const REPO_URL = "https://github.com/freeeranger/design";

export type MenuDeps = {
  recent: readonly Recent[];
  update: Update | null;
  /** The focused design window, if a design window has the focus. */
  design: () => BrowserWindow | null;
  newDesign: () => void;
  openDesign: () => void;
  openRecent: (dir: string) => void;
  clearRecent: () => void;
  reveal: () => void;
  checkForUpdates: () => void;
};

export function buildMenu(d: MenuDeps): Menu {
  const inDesign = !!d.design();
  /** An editor command: runs in the focused design window. `pageKeys`: the editor handles its shortcut itself. */
  const cmd = (id: string, label: string, accelerator?: string, pageKeys = true): MenuItemConstructorOptions => ({
    id,
    label,
    accelerator,
    registerAccelerator: mac || !pageKeys,
    enabled: inDesign,
    click: (_item, _win, event: KeyboardEvent) => d.design()?.webContents.send("menu:command", id, !!event.triggeredByAccelerator),
  });

  const updateItem: MenuItemConstructorOptions = d.update
    ? { label: `Download Forma ${d.update.version}…`, click: () => void shell.openExternal(d.update!.url) }
    : { label: "Check for Updates…", click: () => d.checkForUpdates() };

  const recent: MenuItemConstructorOptions[] = d.recent.length
    ? [
        ...d.recent.map((r) => ({ label: r.name, sublabel: r.dir, click: () => d.openRecent(r.dir) })),
        { type: "separator" as const },
        { label: "Clear Recent", click: () => d.clearRecent() },
      ]
    : [{ label: "No Recent Designs", enabled: false }];

  const template: MenuItemConstructorOptions[] = [
    ...(mac
      ? [
          {
            role: "appMenu" as const,
            submenu: [
              { role: "about" as const },
              updateItem,
              { type: "separator" as const },
              cmd("file.settings", "Settings…", "Cmd+,", false),
              { type: "separator" as const },
              { role: "services" as const },
              { type: "separator" as const },
              { role: "hide" as const },
              { role: "hideOthers" as const },
              { role: "unhide" as const },
              { type: "separator" as const },
              { role: "quit" as const },
            ],
          },
        ]
      : []),
    {
      label: "File",
      submenu: [
        { label: "New Design…", accelerator: "CmdOrCtrl+N", click: () => d.newDesign() },
        { label: "Open…", accelerator: "CmdOrCtrl+O", click: () => d.openDesign() },
        { label: "Open Recent", submenu: recent },
        { type: "separator" },
        cmd("file.import", "Import Web Page…"),
        cmd("file.importFigma", "Import Figma File…"),
        cmd("file.export", "Export…", "CmdOrCtrl+Shift+E"),
        cmd("file.versions", "Version History…"),
        cmd("file.brief", "Design Brief…"),
        { type: "separator" },
        {
          label: mac ? "Show in Finder" : process.platform === "win32" ? "Show in Explorer" : "Show in Files",
          enabled: inDesign,
          click: () => d.reveal(),
        },
        { type: "separator" },
        ...(mac ? [] : [cmd("file.settings", "Settings…", "Ctrl+,", false), { type: "separator" as const }]),
        { role: "close" },
        ...(mac ? [] : [{ role: "quit" as const }]),
      ],
    },
    {
      label: "Edit",
      submenu: [
        cmd("edit.undo", "Undo", "CmdOrCtrl+Z"),
        cmd("edit.redo", "Redo", "CmdOrCtrl+Shift+Z"),
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        cmd("edit.duplicate", "Duplicate", "CmdOrCtrl+D"),
        cmd("edit.delete", "Delete", mac ? "Backspace" : "Delete"),
        cmd("edit.selectAll", "Select All", "CmdOrCtrl+A"),
        { type: "separator" },
        cmd("edit.copyCode", "Copy as HTML"),
        cmd("edit.rename", "Rename", "F2"),
        { type: "separator" },
        cmd("file.palette", "Quick Actions…", "CmdOrCtrl+K"),
      ],
    },
    {
      label: "View",
      submenu: [
        cmd("view.zoomIn", "Zoom In", "CmdOrCtrl+="),
        cmd("view.zoomOut", "Zoom Out", "CmdOrCtrl+-"),
        cmd("view.zoom100", "Zoom to 100%", "Shift+0"),
        cmd("view.fit", "Zoom to Fit", "Shift+1"),
        cmd("view.selection", "Zoom to Selection", "Shift+2"),
        { type: "separator" },
        cmd("view.panels", "Show/Hide Panels", "CmdOrCtrl+\\"),
        cmd("view.minimap", "Minimap"),
        cmd("view.guides", "Layout Guides", "Shift+G"),
        { type: "separator" },
        cmd("view.chat", "AI Chat", "CmdOrCtrl+L"),
        cmd("view.comments", "Comments"),
        cmd("view.preview", "Preview", "CmdOrCtrl+Alt+Enter"),
        { type: "separator" },
        { role: "togglefullscreen" },
        {
          label: "Developer",
          submenu: [{ role: "reload" }, { role: "toggleDevTools" }],
        },
      ],
    },
    { role: "windowMenu" },
    {
      role: "help",
      submenu: [
        cmd("file.shortcuts", "Keyboard Shortcuts"),
        { type: "separator" },
        { label: "Documentation", click: () => void shell.openExternal(`${REPO_URL}#readme`) },
        { label: "Report an Issue", click: () => void shell.openExternal(`${REPO_URL}/issues`) },
        ...(mac ? [] : [{ type: "separator" as const }, updateItem, { role: "about" as const }]),
      ],
    },
  ];
  return Menu.buildFromTemplate(template);
}

/** About panel details (macOS shows them; Windows and Linux show a small dialog). */
export function aboutPanel() {
  app.setAboutPanelOptions({
    applicationName: "Forma",
    applicationVersion: app.getVersion(),
    copyright: "Apache License 2.0",
    website: REPO_URL,
  });
}
