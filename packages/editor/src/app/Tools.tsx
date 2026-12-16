/**
 * The toolbar, floating at the bottom of the canvas (like Figma): tools, the shape tools button
 * and menu, boolean operations, the Insert menu, and at the end what you talk in: the comment tool
 * and the AI chat. Its menus open upward, tooltips above.
 */
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { SquarePlus, ChevronDown, Sparkle } from "@/ui/icons";
import { attrsOf, getNode, type BoolOp } from "@design/core";
import { canBoolean, booleanSelection } from "../commands/shapes";
import { setBooleanPreview } from "../canvas/shapeBuilder";
import { isBoolean } from "../canvas/selection";
import { doc } from "../state/doc";
import { ACTIONS, item, toggleChat } from "../commands/actions";
import { useUnreadCount } from "../panels/comments/unread";
import { withKeys } from "../commands/keys";
import { useEditor, type Tool } from "../state/store";
import { Button } from "../ui/button";
import { cn } from "../lib/utils";
import { MenuButton, tidy } from "../ui/Menu";

/** Tools in the toolbar, in groups (separators between them). */
const TOOL_GROUPS: Tool[][] = [["move", "hand"], ["frame", "rect", "pen", "text", "image"], ["comment"]];
/** The shape tools share one toolbar button (the last one used) with a menu of all of them; so do move and scale. */
const SHAPES: Tool[] = ["rect", "line", "arrow", "ellipse", "polygon", "star"];
const MOVES: Tool[] = ["move", "scale"];
const toolAction = (t: Tool) => ACTIONS.find((a) => a.id === `tool.${t}`)!;
/** Toolbar buttons: 32px, 16px icons. */
const ICON = "size-4";
/** The active tool is solid, like a pressed key; toggles elsewhere use the soft look. */
const PRESSED = "aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:hover:bg-primary-hover";
/**
 * A split button is one pill: solid as a whole when its tool is active, with a hairline between the
 * halves; each half lights up on its own when pointed at. (No border on the halves, so they're flush.)
 */
const SPLIT_GROUP = "flex items-center rounded-md";
const SPLIT_ON = "bg-primary text-primary-foreground";
const MAIN_HALF = "rounded-r-none border-0 active:not-aria-[haspopup]:translate-y-0";
const MENU_HALF =
  "relative grid h-8 w-4 place-items-center rounded-r-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring";
/** The halves of an active split button: clear on the pill, a shade darker when pointed at or open. */
const HALF_ON =
  "bg-transparent text-primary-foreground aria-pressed:bg-transparent aria-pressed:text-primary-foreground hover:bg-primary-hover hover:text-primary-foreground aria-pressed:hover:bg-primary-hover aria-expanded:bg-primary-hover aria-expanded:text-primary-foreground";
const DIVIDER = "before:absolute before:inset-y-0 before:left-0 before:w-px before:bg-primary-foreground/25";

/** One button for the last tool of a set used, and a menu for the others (shapes; move and scale). */
function SplitTools({ tools, label }: { tools: Tool[]; label: string }) {
  const tool = useEditor((s) => s.tool);
  const [last, setLast] = useState<Tool>(tools[0]);
  useEffect(() => {
    if (tools.includes(tool)) setLast(tool);
  }, [tool, tools]);
  const a = toolAction(last);
  const Icon = a.icon!;
  const active = tools.includes(tool);
  return (
    <div className={cn(SPLIT_GROUP, active && SPLIT_ON)}>
      <Button
        variant="ghost"
        size="icon-lg"
        className={cn(MAIN_HALF, active && HALF_ON)}
        data-tip-side="top"
        aria-pressed={active}
        aria-label={a.label}
        title={withKeys(a.label, a.keys)}
        tabIndex={active ? 0 : -1}
        onClick={a.run}
      >
        <Icon className={ICON} />
      </Button>
      <MenuButton
        label={label}
        side="top"
        className={cn(MENU_HALF, active && cn(HALF_ON, DIVIDER))}
        items={() =>
          tools.map((t) => {
            const s = toolAction(t);
            return { label: s.label, icon: s.icon, keys: s.keys, checked: tool === t, run: s.run };
          })
        }
      >
        <ChevronDown className="size-3" aria-hidden />
      </MenuButton>
    </div>
  );
}

const OPS: BoolOp[] = ["union", "subtract", "intersect", "exclude"];

/**
 * Boolean operations, with two or more shapes selected (or a boolean group): one button for the
 * last operation used, a menu with the others and the related shape commands. Pointing at an
 * operation shows its result on the canvas first.
 */
function BooleanTools() {
  const selection = useEditor((s) => s.selection);
  useEditor((s) => s.version);
  const [last, setLast] = useState<BoolOp>("union");
  // Always there (no toolbar jump when the selection changes); usable with shapes selected.
  const usable = canBoolean();
  const group = selection.length === 1 && isBoolean(selection[0]) ? selection[0] : null;
  const current = group ? ((attrsOf(getNode(doc, group)!)?.get("data-op") as BoolOp | undefined) ?? "union") : null;
  const shown = current ?? last;
  const a = ACTIONS.find((x) => x.id === `shape.${shown}`)!;
  const Icon = a.icon!;
  const runOp = (op: BoolOp) => {
    setBooleanPreview(null);
    setLast(op);
    void booleanSelection(op);
  };
  return (
    <div className={cn("boolean-tools", SPLIT_GROUP)} role="group" aria-label="Boolean operations">
      <Button
        variant="ghost"
        size="icon-lg"
        className={MAIN_HALF}
        data-tip-side="top"
        disabled={!usable}
        aria-label={group ? `Boolean operation: ${a.label}` : a.label}
        title={
          usable
            ? withKeys(group ? `${a.label} (this group's operation)` : `${a.label} selection`, a.keys)
            : "Boolean operations: select two or more shapes"
        }
        onClick={() => runOp(shown)}
        onPointerEnter={() => !group && setBooleanPreview(shown)}
        onPointerLeave={() => setBooleanPreview(null)}
        onFocus={() => !group && setBooleanPreview(shown)}
        onBlur={() => setBooleanPreview(null)}
      >
        <Icon className={ICON} />
      </Button>
      <MenuButton
        label="More boolean and path operations"
        side="top"
        className={MENU_HALF}
        onClose={() => setBooleanPreview(null)}
        items={() =>
          tidy([
            ...OPS.map((op) => {
              const x = ACTIONS.find((y) => y.id === `shape.${op}`)!;
              return {
                label: x.label,
                icon: x.icon,
                keys: x.keys,
                disabled: !usable,
                ...(group ? { checked: current === op } : {}),
                run: () => runOp(op),
                onHighlight: (on: boolean) => setBooleanPreview(on && !group ? op : null),
              };
            }),
            "separator",
            item("shape.flatten"),
            item("shape.outlineStroke"),
            item("shape.divide", {}, true),
            item("tool.shapeBuilder", {}, true),
            "separator",
            item("shape.mask"),
          ])
        }
      >
        <ChevronDown className="size-3" aria-hidden />
      </MenuButton>
    </div>
  );
}

/** Insert: form controls and video (insert.ts), from the same list as the command palette. */
function InsertMenu() {
  return (
    <MenuButton
      label="Insert"
      title="Insert"
      side="top"
      className="grid size-8 place-items-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
      items={() =>
        tidy(
          ACTIONS.filter((a) => a.group === "Insert").flatMap((a) =>
            a.id === "insert.video" ? ["separator" as const, item(a.id)] : [item(a.id)],
          ),
        )
      }
    >
      <SquarePlus className={ICON} aria-hidden />
    </MenuButton>
  );
}

export function Tools() {
  const tool = useEditor((s) => s.tool);
  const unread = useUnreadCount();
  const chatOpen = useEditor((s) => s.chatOpen);
  const chatUnseen = useEditor((s) => s.chatUnseen);
  const chat = useEditor((s) => s.features.chat);
  const toolButton = (t: Tool) => {
    const a = toolAction(t);
    const Icon = a.icon!;
    const badge = t === "comment" && unread > 0;
    return (
      <Button
        key={t}
        variant="ghost"
        size="icon-lg"
        className={cn(PRESSED, badge && "relative")}
        data-tip-side="top"
        aria-pressed={tool === t}
        aria-label={badge ? `${a.label}, ${unread} unread` : a.label}
        title={withKeys(a.label, a.keys)}
        tabIndex={tool === t ? 0 : -1}
        onClick={a.run}
      >
        <Icon className={ICON} />
        {badge && (
          <span
            className="pointer-events-none absolute -top-0.5 -right-0.5 h-3.5 min-w-3.5 rounded-full bg-primary px-1 text-center text-[9px] leading-3.5 font-bold text-primary-foreground ring-2 ring-popover"
            aria-hidden
          >
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </Button>
    );
  };
  const editable = useEditor((s) => s.me?.role !== "view");
  const groups = TOOL_GROUPS.map((g) => g.filter((t) => editable || !toolAction(t).edit)).filter((g) => g.length);
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => centerInWindow(bar.current!), []);
  return (
    // `toolbar`: a test hook. Floating at the bottom of the canvas, centred on the window.
    <div
      ref={bar}
      className="toolbar absolute bottom-3 left-3 z-30 flex max-w-[calc(100%-1.5rem)] items-center gap-0.5 overflow-x-auto rounded-xl border bg-popover p-1 text-popover-foreground shadow-overlay [scrollbar-width:none]"
      role="toolbar"
      aria-label="Tools"
      onKeyDown={(e) => {
        // One tab stop for the toolbar; arrows move between tools.
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        const buttons = [...e.currentTarget.querySelectorAll<HTMLElement>("button")];
        const i = buttons.indexOf(document.activeElement as HTMLElement);
        buttons[(i + (e.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
        e.preventDefault();
      }}
    >
      {groups.map((g, gi) => (
        <Fragment key={gi}>
          {gi > 0 && <span className="mx-1 h-5 w-px flex-none bg-border" aria-hidden />}
          {g.map((t) => {
            if (t === "rect") return <SplitTools key="shapes" tools={SHAPES} label="Shape tools" />;
            if (t === "move") return editable ? <SplitTools key="moves" tools={MOVES} label="Move tools" /> : toolButton(t);
            if (t === "pen")
              return (
                <Fragment key="pen">
                  {toolButton(t)}
                  {editable && <BooleanTools />}
                </Fragment>
              );
            if (t === "image")
              return (
                <Fragment key="image">
                  {toolButton(t)}
                  {editable && <InsertMenu />}
                </Fragment>
              );
            if (t === "comment")
              return (
                <Fragment key="comment">
                  {toolButton(t)}
                  {chat && editable && (
                    // The AI chat in the side column (Mod+L): a toggle, soft when on, not a tool.
                    <Button
                      variant="ghost"
                      size="icon-lg"
                      className="relative aria-pressed:bg-ai-soft aria-pressed:text-ai"
                      data-tip-side="top"
                      aria-pressed={chatOpen}
                      aria-label={chatUnseen ? "AI chat, new reply" : "AI chat"}
                      title={withKeys("AI chat", "Mod+L")}
                      tabIndex={-1}
                      onClick={toggleChat}
                    >
                      <Sparkle className={ICON} />
                      {chatUnseen && (
                        <span
                          className="pointer-events-none absolute top-1 right-1 size-2 rounded-full bg-ai ring-2 ring-popover"
                          aria-hidden
                        />
                      )}
                    </Button>
                  )}
                </Fragment>
              );
            return toolButton(t);
          })}
        </Fragment>
      ))}
    </div>
  );
}

/**
 * Keeps the toolbar centred on the whole window, not on the canvas between the panels (as Figma does), but
 * never past the canvas's edges. Placed again when the canvas or the toolbar changes size.
 */
function centerInWindow(el: HTMLElement) {
  const area = el.parentElement!;
  const place = () => {
    const a = area.getBoundingClientRect();
    const w = el.offsetWidth;
    const centred = document.documentElement.clientWidth / 2 - a.left - w / 2;
    el.style.left = `${Math.round(Math.max(12, Math.min(centred, a.width - w - 12)))}px`;
  };
  place();
  const watch = new ResizeObserver(place);
  watch.observe(area);
  watch.observe(el);
  window.addEventListener("resize", place);
  return () => {
    watch.disconnect();
    window.removeEventListener("resize", place);
  };
}
