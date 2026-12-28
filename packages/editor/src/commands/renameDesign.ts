/** Naming the open design: a server's file, or in the desktop app its folder (the window loads it again from there). */
import { designNameProblem } from "@forma/core";
import { promptDialog } from "../dialogs/ask";
import { api, fileId } from "../lib/api";
import { desktop } from "../lib/desktop";
import { canEdit, useEditor } from "../state/store";
import { Pencil } from "../ui/icons";
import type { MenuEntry } from "../ui/Menu";

async function renameDesign() {
  const { server, notify, setServerInfo } = useEditor.getState();
  const current = server?.name ?? "";
  const name = await promptDialog({
    title: "Rename design",
    label: "Name",
    value: current,
    confirm: "Rename",
    validate: desktop ? designNameProblem : undefined,
  });
  if (name === null || name === current) return;
  if (desktop) return desktop.rename(null, name);
  try {
    const { file } = await api<{ file: { name: string } }>(`/api/files/${fileId}`, { method: "PATCH", global: true, body: { name } });
    if (server) setServerInfo({ ...server, name: file.name });
  } catch (e) {
    notify(`Couldn't rename it: ${(e as Error).message}`);
  }
}

/** Its place in the menus; false where a design has no name to change (a folder opened with `forma <folder>`). */
export function renameEntry(): MenuEntry | false {
  const { hosted } = useEditor.getState();
  const can = desktop ? true : !!hosted?.user && fileId !== null && canEdit();
  return can && { label: "Rename…", icon: Pencil, run: () => void renameDesign() };
}
