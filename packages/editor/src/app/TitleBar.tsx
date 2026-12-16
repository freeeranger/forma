/**
 * The desktop app's title bar on Windows and Linux (the system's is hidden; the window's own buttons are drawn
 * over its right end by the app). On the left, the design you're in: its mark, whether it's live, its name, and
 * behind it what you do to this design and the other designs to switch to. Beside it, the menu bar: everything
 * about the app and the editor. The rest of the bar moves the window (double-click: maximize).
 */
import { Menubar } from "@base-ui/react/menubar";
import { ChevronDown } from "@/ui/icons";
import { cn } from "../lib/utils";
import { useEditor } from "../state/store";
import { buttonVariants } from "../ui/button";
import { BarMenu, MenuButton } from "../ui/Menu";
import { Mark, Status, useMenus } from "./FileMenu";

const TRIGGER =
  "h-7 cursor-default rounded-md px-2.5 text-[13px] text-foreground/85 outline-none select-none " +
  "hover:bg-muted hover:text-foreground data-popup-open:bg-muted data-popup-open:text-foreground " +
  "focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring";

export function TitleBar() {
  const menus = useMenus();
  const name = useEditor((s) => s.server?.name);
  const bar: [string, () => ReturnType<typeof menus.file>][] = [
    ["File", menus.file],
    ["Edit", menus.edit],
    ["View", menus.view],
    ["Object", menus.object],
    ["Plugins", menus.plugins],
    ["Help", menus.help],
  ];
  return (
    <header className="titlebar titlebar-end window-drag flex h-9 flex-none items-center border-b bg-(--of-titlebar) pl-1.5 [--status-ring:var(--of-titlebar)]">
      {/* The name starts with the visible text (for voice control), then says what it is. */}
      <span className="relative flex min-w-0 flex-none">
        <MenuButton
          className={cn(
            buttonVariants({ variant: "ghost" }),
            "h-7 max-w-64 min-w-0 gap-2 pr-1.5 pl-1 text-[13px] font-normal hover:bg-muted aria-expanded:bg-muted",
          )}
          label={`${name ?? "design"}, design menu`}
          title="This design, and the others"
          items={menus.design}
        >
          <Mark className="size-5 rounded-md" />
          <span className="min-w-0 truncate font-semibold tracking-[-0.01em] text-foreground">{name ?? "…"}</span>
          <ChevronDown className="size-3 flex-none text-muted-foreground" aria-hidden />
        </MenuButton>
        {/* On the mark's corner (4px padding + 20px mark). */}
        <Status className="top-[calc(50%+5px)] left-5.25" />
      </span>
      <span className="mx-1.5 h-4 w-px flex-none bg-border" aria-hidden />
      <Menubar modal={false} className="flex items-center" aria-label="Menu bar">
        {bar.map(([label, items]) => (
          <BarMenu key={label} label={label} items={items} className={TRIGGER} />
        ))}
      </Menubar>
    </header>
  );
}
