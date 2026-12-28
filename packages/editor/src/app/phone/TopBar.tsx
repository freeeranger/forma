/** The phone's top bar: back to the designs, which design this is (its menu), undo, who's here, and the preview. */
import { useSyncExternalStore } from "react";
import { ArrowLeft, Check, ChevronDown, Play, Redo2, Undo2 } from "@/ui/icons";
import { cn } from "@/lib/utils";
import { Button, buttonVariants } from "@/ui/button";
import { MenuButton } from "../../ui/Menu";
import { Mark } from "../../ui/brand";
import { preview } from "../../commands/actions";
import { stopTextEdit } from "../../canvas/textEdit";
import { undoManager } from "../../state/doc";
import { useEditor } from "../../state/store";
import { Badge } from "../../ui/badge";
import { Status } from "../FileMenu";
import { Avatars } from "../PanelActions";
import { phoneMenu } from "./menus";

const EVENTS = ["stack-item-added", "stack-item-popped", "stack-cleared", "stack-item-updated"] as const;
const subscribe = (fn: () => void) => {
  for (const e of EVENTS) undoManager.on(e, fn);
  return () => {
    for (const e of EVENTS) undoManager.off(e, fn);
  };
};
/** Your own undo and redo (the AI's changes have theirs, in the chat). */
const useUndo = () => ({
  undo: useSyncExternalStore(subscribe, () => undoManager.canUndo()),
  redo: useSyncExternalStore(subscribe, () => undoManager.canRedo()),
});

const ICON = "size-9 [&_svg:not([class*='size-'])]:size-4.5";

export function TopBar() {
  const hosted = useEditor((s) => s.hosted);
  const name = useEditor((s) => s.server?.name);
  const role = useEditor((s) => s.me?.role);
  const editing = useEditor((s) => s.editing);
  const { undo, redo } = useUndo();
  return (
    <header
      // `file-header`: a test hook. It fills the status bar's strip too.
      className="file-header z-50 flex flex-none items-center gap-0.5 border-b bg-background pt-(--safe-top) pr-[calc(var(--safe-right)+(--spacing(1)))] pl-[calc(var(--safe-left)+(--spacing(1)))]"
    >
      <div className="flex h-[calc(var(--bar)-1px)] min-w-0 flex-1 items-center">
        {hosted?.user ? (
          <a className={cn(buttonVariants({ variant: "ghost" }), ICON, "relative px-0")} href="/" aria-label="All designs">
            <ArrowLeft />
          </a>
        ) : (
          <span className="grid size-9 flex-none place-items-center">
            <Mark />
          </span>
        )}
        <MenuButton
          className={cn(buttonVariants({ variant: "ghost" }), "h-9 min-w-0 shrink gap-1 px-1.5 text-sm font-semibold")}
          label={`${name ?? "design"}, main menu`}
          title="Main menu"
          heading={name}
          items={phoneMenu}
        >
          <span className="min-w-0 truncate">{name ?? "…"}</span>
          <ChevronDown className="size-3 flex-none text-muted-foreground" aria-hidden />
        </MenuButton>
        <Status className="relative ml-0.5 flex-none" />
      </div>
      {role === "view" && <Badge variant="secondary">View only</Badge>}
      {editing ? (
        <Button variant="ghost" className="h-9 gap-1.5 px-3 text-sm text-primary-text" onClick={stopTextEdit}>
          <Check className="size-4" aria-hidden /> Done
        </Button>
      ) : (
        <>
          <Avatars />
          {(undo || redo) && (
            <Button variant="ghost" size="icon" className={ICON} aria-label="Undo" disabled={!undo} onClick={() => undoManager.undo()}>
              <Undo2 />
            </Button>
          )}
          {redo && (
            <Button variant="ghost" size="icon" className={ICON} aria-label="Redo" onClick={() => undoManager.redo()}>
              <Redo2 />
            </Button>
          )}
          <Button variant="ghost" size="icon" className={ICON} aria-label="Preview" onClick={preview}>
            <Play />
          </Button>
        </>
      )}
    </header>
  );
}
