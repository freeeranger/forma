/**
 * The desktop app's title bar on Windows and Linux (the system's is hidden; the window's own buttons are drawn
 * over its right end by the app). On the left, the design you're in: its mark, whether it's live, its name, and
 * behind it what you do to this design and the other designs to switch to. Beside it, the menu bar: everything
 * about the app and the editor. The rest of the bar moves the window (double-click: maximize).
 *
 * Like a Windows or Linux app, Alt and a menu's underlined letter opens it (the letters show while Alt is
 * down), and F10 opens the first. The letters avoid the Alt shortcuts the editor already has (Alt+A, D, H,
 * L, S, V, W: align and collapse layers).
 */
import { useEffect, useRef, useState } from "react";
import { Menubar } from "@base-ui/react/menubar";
import { ChevronDown } from "@/ui/icons";
import { cn } from "../lib/utils";
import { useEditor } from "../state/store";
import { buttonVariants } from "../ui/button";
import { BarMenu, MenuButton } from "../ui/Menu";
import { Mark } from "../ui/brand";
import { Status, useMenus } from "./FileMenu";

const TRIGGER =
  "h-7 cursor-default rounded-md px-2.5 text-[13px] text-foreground/85 outline-none select-none " +
  "hover:bg-muted hover:text-foreground data-popup-open:bg-muted data-popup-open:text-foreground " +
  "focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring";

/** The menu bar's menus, each with its access key: a letter of its name. */
const BAR = [
  ["File", "f"],
  ["Edit", "e"],
  ["View", "i"],
  ["Object", "o"],
  ["Plugins", "g"],
  ["Help", "p"],
] as const;
type BarLabel = (typeof BAR)[number][0];

/** A menu's name, its access key underlined while Alt is down. */
function AccessLabel({ label, letter, show }: { label: string; letter: string; show: boolean }) {
  const i = label.toLowerCase().indexOf(letter);
  if (!show || i < 0) return label;
  return (
    <>
      {label.slice(0, i)}
      <span className="underline decoration-1 underline-offset-2">{label[i]}</span>
      {label.slice(i + 1)}
    </>
  );
}

/** Is Alt down, alone (AltGr types characters on many keyboards)? */
function useAltDown() {
  const [down, setDown] = useState(false);
  useEffect(() => {
    const key = (e: KeyboardEvent) => setDown(e.altKey && !e.ctrlKey && !e.metaKey && !e.getModifierState("AltGraph"));
    const off = () => setDown(false);
    window.addEventListener("keydown", key, true);
    window.addEventListener("keyup", key, true);
    window.addEventListener("blur", off);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("keyup", key, true);
      window.removeEventListener("blur", off);
    };
  }, []);
  return down;
}

export function TitleBar() {
  const menus = useMenus();
  const name = useEditor((s) => s.server?.name);
  const items: Record<BarLabel, () => ReturnType<typeof menus.file>> = {
    File: menus.file,
    Edit: menus.edit,
    View: menus.view,
    Object: menus.object,
    Plugins: menus.plugins,
    Help: menus.help,
  };
  const triggers = useRef(new Map<string, HTMLButtonElement>());
  const altDown = useAltDown();

  // Alt+letter opens that menu, F10 the first; with its first item highlighted, as from the keyboard.
  useEffect(() => {
    const open = (label: string) => {
      const trigger = triggers.current.get(label);
      if (!trigger) return;
      trigger.focus();
      trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", code: "ArrowDown", bubbles: true, cancelable: true }));
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey || e.repeat) return;
      if (e.key === "F10" && !e.altKey) {
        e.preventDefault();
        open(BAR[0][0]);
        return;
      }
      if (!e.altKey || e.getModifierState("AltGraph")) return;
      // The letter typed, or the key's place where Alt changes what it types.
      const letter = /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : "";
      const menu = BAR.find(([, l]) => l === letter);
      if (!menu) return;
      e.preventDefault();
      e.stopPropagation();
      open(menu[0]);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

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
        {BAR.map(([label, letter]) => (
          <BarMenu
            key={label}
            label={label}
            items={items[label]}
            className={TRIGGER}
            keyShortcut={`Alt+${letter.toUpperCase()}`}
            triggerRef={(el) => {
              if (el) triggers.current.set(label, el);
              else triggers.current.delete(label);
            }}
          >
            <AccessLabel label={label} letter={letter} show={altDown} />
          </BarMenu>
        ))}
      </Menubar>
    </header>
  );
}
