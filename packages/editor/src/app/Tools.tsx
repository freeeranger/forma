/** The toolbar: tools, the shape tools button and menu, and the Insert menu. */
import { Fragment, useEffect, useState } from "react";
import { SquarePlus, ChevronDown } from "lucide-react";
import { attrsOf, getNode, type BoolOp } from "@design/core";
import { canBoolean, booleanSelection } from "../commands/shapes";
import { setBooleanPreview } from "../canvas/shapeBuilder";
import { isBoolean } from "../canvas/selection";
import { doc } from "../state/doc";
import { ACTIONS, item } from "../commands/actions";
import { withKeys } from "../commands/keys";
import { useEditor, type Tool } from "../state/store";
import { Button } from "../ui/button";
import { cn } from "../lib/utils";
import { MenuButton, tidy } from "../ui/Menu";

/** Tools in the top bar, in groups (separators between them). */
const TOOL_GROUPS: Tool[][] = [["move", "hand"], ["frame", "rect", "pen", "text", "image"], ["comment"]];
/** The shape tools share one toolbar button (the last one used) with a menu of all of them. */
const SHAPES: Tool[] = ["rect", "line", "arrow", "ellipse", "polygon", "star"];
const toolAction = (t: Tool) => ACTIONS.find((a) => a.id === `tool.${t}`)!;
/** Top bar icon buttons: 28px, 16px icons. */
const ICON = "size-4";

/** Rectangle, line, arrow and ellipse: one button for the last shape used, and a menu for the others. */
function ShapeTools() {
  const tool = useEditor((s) => s.tool);
  const [last, setLast] = useState<Tool>("rect");
  useEffect(() => {
    if (SHAPES.includes(tool)) setLast(tool);
  }, [tool]);
  const a = toolAction(last);
  const Icon = a.icon!;
  const active = SHAPES.includes(tool);
  return (
    <div className="flex items-center">
      <Button
        variant="ghost"
        size="icon"
        className="rounded-r-none max-[640px]:w-6.5 aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:hover:bg-primary-hover"
        aria-pressed={active}
        aria-label={a.label}
        title={withKeys(a.label, a.keys)}
        tabIndex={active ? 0 : -1}
        onClick={a.run}
      >
        <Icon className={ICON} />
      </Button>
      <MenuButton
        label="Shape tools"
        className={cn(
          "grid h-7 w-3.5 place-items-center rounded-r-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
          active && "bg-primary text-primary-foreground hover:bg-primary-hover hover:text-primary-foreground",
        )}
        items={() =>
          SHAPES.map((t) => {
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
    <div className="boolean-tools flex items-center" role="group" aria-label="Boolean operations">
      <Button
        variant="ghost"
        size="icon"
        className="rounded-r-none max-[640px]:w-6.5"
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
        className="grid h-7 w-3.5 place-items-center rounded-r-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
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
      label="Insert form control or video"
      title="Insert: text field, dropdown, checkbox, toggle, slider, button, video…"
      className="grid size-7 place-items-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring max-[640px]:w-6.5"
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
  const toolButton = (t: Tool) => {
    const a = toolAction(t);
    const Icon = a.icon!;
    return (
      <Button
        key={t}
        variant="ghost"
        size="icon"
        // The active tool is solid, like a pressed key; toggles elsewhere use the soft look.
        className="max-[640px]:w-6.5 aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:hover:bg-primary-hover"
        aria-pressed={tool === t}
        aria-label={a.label}
        title={withKeys(a.label, a.keys)}
        tabIndex={tool === t ? 0 : -1}
        onClick={a.run}
      >
        <Icon className={ICON} />
      </Button>
    );
  };
  const editable = useEditor((s) => s.me?.role !== "view");
  const groups = TOOL_GROUPS.map((g) => g.filter((t) => editable || !toolAction(t).edit)).filter((g) => g.length);
  return (
    <div
      className="flex items-center gap-0.5"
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
          {gi > 0 && <span className="mx-1 h-5 w-px bg-border max-[640px]:mx-0.5" aria-hidden />}
          {g.map((t) => {
            if (t === "rect") return <ShapeTools key="shapes" />;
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
            return toolButton(t);
          })}
        </Fragment>
      ))}
    </div>
  );
}
