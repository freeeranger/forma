/**
 * Keyboard shortcuts: one table of bindings ("Mod+Shift+Z" → what it does). Mod is Cmd on a
 * Mac and Ctrl elsewhere. Letters match the key typed; `Key…` / `Digit…` / `Bracket…` match the
 * key's position (so they still work where Alt or the layout changes the letter). Punctuation
 * ignores Shift (it's how you type "?" or "+"). Shortcuts wait while you type in a field,
 * unless marked `anywhere`.
 */
import { useEffect } from "react";
import { getNode, isFrame, parentOf } from "@forma/core";
import { ACTIONS, available, preview, runAction, toggleChat, toggleComments, togglePanels } from "../commands/actions";
import { align, distribute } from "../canvas/align";
import { isTextEditable } from "../canvas/selection";
import { startTextEdit } from "../canvas/textEdit";
import {
  addAutoLayout,
  copy,
  createComponentFromSelection,
  cut,
  deleteSelection,
  detachSelection,
  duplicate,
  expectPasteInPlace,
  group,
  nudge,
  paste,
  renameSelection,
  reorderSelection,
  reorderToEnd,
  selectAll,
  selectChildren,
  selectSibling,
  toggleAttr,
  ungroup,
  zoomBy,
  zoomToFit,
  zoomToSelection,
} from "../commands/editing";
import { modalOpen } from "../dialogs/Dialog";
import { doc, undoManager } from "../state/doc";
import { canEdit, isTyping, useEditor, type Tool } from "../state/store";
import { startVectorEdit } from "../canvas/vector";
import { toggleGuides } from "../canvas/guides";
import { isVector } from "../canvas/selection";

type Binding = {
  combo: string | string[];
  /** What it does (it gets no arguments: handlers with optional parameters stay on their defaults). */
  run: () => unknown;
  /** Only when this holds (otherwise the key does what it would anyway). */
  when?: (e: KeyboardEvent) => boolean;
  /** Also while typing in a field. */
  anywhere?: boolean;
  /** Leave the browser's default alone. */
  keep?: boolean;
};

const st = () => useEditor.getState();
const hasSelection = () => st().selection.length > 0;
const chatAction = ACTIONS.find((a) => a.id === "view.chat")!;
const settingsAction = ACTIONS.find((a) => a.id === "file.settings")!;

/** The selected layer's parent (Esc, Shift+Enter), or nothing from a frame. */
function selectParent() {
  const n = st().selection[0] ? getNode(doc, st().selection[0]) : undefined;
  st().select(n && !isFrame(n) ? parentOf(n) : null);
}

function onEscape() {
  const s = st();
  if (s.draftComment || s.activeComment) return s.set({ draftComment: null, activeComment: null });
  if (s.tool !== "move") return s.setTool("move");
  selectParent();
}

/** Enter: edit a vector's points or a text layer, else select children (in the shape builder: done). */
function enter() {
  if (st().tool === "shapeBuilder") return st().setTool("move");
  const [id] = st().selection;
  if (st().selection.length === 1 && isVector(id) && canEdit()) return startVectorEdit(id);
  if (st().selection.length === 1 && isTextEditable(id) && canEdit()) return startTextEdit(id);
  selectChildren();
}

const tool = (t: Tool, editOnly = true): Binding => ({
  combo:
    t === "move"
      ? "V"
      : t === "hand"
        ? "H"
        : t === "frame"
          ? ["F", "A"]
          : { rect: "R", ellipse: "O", line: "L", pen: "P", text: "T", scale: "K" }[t as string]!,
  run: () => st().setTool(t),
  when: () => !editOnly || canEdit(),
  keep: true,
});

const nudgeBy = (dx: number, dy: number): Binding[] => [
  { combo: arrowOf(dx, dy), when: hasSelection, run: () => nudge(dx, dy) },
  { combo: `Shift+${arrowOf(dx, dy)}`, when: hasSelection, run: () => nudge(dx * 10, dy * 10) },
];
function arrowOf(dx: number, dy: number) {
  return dx < 0 ? "ArrowLeft" : dx > 0 ? "ArrowRight" : dy < 0 ? "ArrowUp" : "ArrowDown";
}

export const BINDINGS: Binding[] = [
  // The chat works from anywhere, a text field included (that's where you'd be when you want to ask).
  // Opens the chat at its message box, or closes it (like the AI chat button).
  { combo: "Mod+L", anywhere: true, when: () => available(chatAction), run: () => (st().chatOpen ? toggleChat() : runAction("view.chat")) },
  // Quick ask: a one-line AI prompt under the selection (canvas/QuickAsk.tsx).
  { combo: "Mod+Enter", when: () => hasSelection() && available(chatAction), run: () => st().set({ quickAsk: true }) },
  { combo: ["Mod+K", "Mod+/"], run: () => st().set({ dialog: "palette" }) },
  { combo: "?", run: () => st().set({ dialog: "shortcuts" }) },
  { combo: "Mod+,", anywhere: true, when: () => available(settingsAction), run: () => runAction("file.settings") },
  { combo: "Mod+\\", run: () => togglePanels() },
  { combo: "Mod+Alt+Enter", run: () => preview() },
  { combo: "Mod+Alt+KeyK", run: () => createComponentFromSelection() },
  { combo: "Mod+Alt+KeyB", run: () => detachSelection() },
  { combo: "Mod+Alt+BracketRight", run: () => reorderToEnd(true) },
  { combo: "Mod+Alt+BracketLeft", run: () => reorderToEnd(false) },
  { combo: "Mod+Z", run: () => canEdit() && undoManager.undo() },
  { combo: "Mod+Shift+Z", run: () => canEdit() && undoManager.redo() },
  { combo: "Mod+Y", run: () => runAction("view.outlines") },
  { combo: "Mod+D", run: () => duplicate() },
  { combo: "Mod+G", run: () => group() },
  { combo: "Mod+Alt+KeyG", run: () => group(false, true) },
  { combo: "Mod+Alt+KeyC", when: hasSelection, run: () => runAction("edit.copyProperties") },
  { combo: "Mod+Alt+KeyV", when: hasSelection, run: () => runAction("edit.pasteProperties") },
  { combo: "Mod+Alt+KeyA", when: hasSelection, run: () => runAction("edit.selectMatching") },
  { combo: "Mod+Alt+KeyT", when: hasSelection, run: () => runAction("arrange.tidy") },
  // Paste in place: the paste event the key brings (or, without one, the clipboard read) pastes in place.
  { combo: "Mod+Shift+V", when: canEdit, run: () => expectPasteInPlace(), keep: true },
  { combo: "Mod+Shift+R", when: hasSelection, run: () => runAction("edit.pasteReplace") },
  { combo: "Mod+Shift+C", when: hasSelection, run: () => runAction("edit.copyPNG") },
  { combo: "Mod+F", run: () => runAction("edit.find") },
  { combo: "Mod+Shift+G", run: () => ungroup() },
  { combo: "Mod+A", run: () => selectAll() },
  { combo: "Mod+Shift+K", when: canEdit, run: () => st().setTool("image") },
  { combo: "Mod+Shift+L", run: () => toggleAttr(st().selection, "data-locked") },
  { combo: "Mod+]", run: () => reorderSelection(1) },
  { combo: "Mod+[", run: () => reorderSelection(-1) },
  { combo: ["Mod+=", "Mod++"], run: () => zoomBy(1.25) },
  { combo: "Mod+-", run: () => zoomBy(0.8) },
  { combo: "Mod+Shift+KeyE", run: () => runAction("file.export") },

  { combo: "F2", run: () => renameSelection() },
  { combo: ["Delete", "Backspace"], run: () => deleteSelection() },
  { combo: "Escape", run: () => onEscape(), keep: true },
  // Tab walks through layers while the canvas has focus (Escape up to nothing, then Tab leaves the canvas).
  { combo: "Tab", when: (e) => hasSelection() && !!(e.target as Element).closest?.(".viewport"), run: () => selectSibling(1) },
  { combo: "Shift+Tab", when: (e) => hasSelection() && !!(e.target as Element).closest?.(".viewport"), run: () => selectSibling(-1) },
  { combo: "Enter", run: () => enter() },
  { combo: "Shift+Enter", run: () => selectParent() },
  ...nudgeBy(-1, 0),
  ...nudgeBy(1, 0),
  ...nudgeBy(0, -1),
  ...nudgeBy(0, 1),

  // Align (Alt+A/H/D/W/V/S) and distribute (Alt+Shift+H/V).
  { combo: "Alt+KeyA", when: hasSelection, run: () => align("left") },
  { combo: "Alt+KeyH", when: hasSelection, run: () => align("hcenter") },
  { combo: "Alt+KeyD", when: hasSelection, run: () => align("right") },
  { combo: "Alt+KeyW", when: hasSelection, run: () => align("top") },
  { combo: "Alt+KeyV", when: hasSelection, run: () => align("vcenter") },
  { combo: "Alt+KeyS", when: hasSelection, run: () => align("bottom") },
  { combo: "Alt+Shift+KeyH", when: hasSelection, run: () => distribute("x") },
  { combo: "Alt+Shift+KeyV", when: hasSelection, run: () => distribute("y") },

  { combo: "Shift+Digit0", run: () => runAction("view.zoom100"), keep: true },
  { combo: "Shift+Digit1", run: () => zoomToFit(), keep: true },
  { combo: "Shift+Digit2", run: () => zoomToSelection(), keep: true },
  { combo: "Shift+A", run: () => addAutoLayout() },
  // Shapes: booleans (Alt+Shift+U/S/I/E), flatten, outline stroke, mask, shape builder.
  { combo: "Alt+Shift+KeyU", when: hasSelection, run: () => runAction("shape.union") },
  { combo: "Alt+Shift+KeyS", when: hasSelection, run: () => runAction("shape.subtract") },
  { combo: "Alt+Shift+KeyI", when: hasSelection, run: () => runAction("shape.intersect") },
  { combo: "Alt+Shift+KeyE", when: hasSelection, run: () => runAction("shape.exclude") },
  { combo: "Mod+KeyE", when: hasSelection, run: () => runAction("shape.flatten") },
  { combo: "Mod+Alt+KeyO", when: hasSelection, run: () => runAction("shape.outlineStroke") },
  { combo: "Mod+Alt+KeyM", when: hasSelection, run: () => runAction("shape.mask") },
  { combo: "Shift+M", when: canEdit, run: () => (st().tool === "shapeBuilder" ? st().setTool("move") : runAction("tool.shapeBuilder")) },
  { combo: "Mod+Shift+H", run: () => toggleAttr(st().selection, "hidden") },
  { combo: "Shift+H", when: hasSelection, run: () => runAction("arrange.flipH") },
  { combo: "Shift+V", when: hasSelection, run: () => runAction("arrange.flipV") },
  { combo: "Shift+R", run: () => runAction("view.rulers") },
  { combo: "Shift+Quote", run: () => runAction("view.pixelGrid") },
  { combo: "Alt+KeyL", run: () => runAction("view.collapseLayers") },
  { combo: "I", when: canEdit, run: () => runAction("edit.eyedropper") },
  { combo: "Shift+L", when: canEdit, run: () => st().setTool("arrow") },
  { combo: "Shift+G", run: () => toggleGuides() },

  { combo: "C", when: canEdit, run: () => toggleComments(), keep: true },
  tool("move", false),
  tool("scale"),
  tool("hand", false),
  tool("frame"),
  tool("rect"),
  tool("ellipse"),
  tool("line"),
  tool("pen"),
  tool("text"),
];

/** Key presses a shortcut ran for (the desktop app's menus check, so a command doesn't run twice). */
const handled = new WeakSet<Event>();
export const ranShortcut = (e: Event) => handled.has(e);

/** Does a key event match a combo like "Mod+Shift+Z", "Alt+KeyH" or "?"? */
export function matches(combo: string, e: KeyboardEvent): boolean {
  const plus = combo.endsWith("++");
  const parts = (plus ? combo.slice(0, -2) : combo).split("+").filter(Boolean);
  const key = plus ? "+" : parts.pop()!;
  if (e.metaKey || e.ctrlKey ? !parts.includes("Mod") : parts.includes("Mod")) return false;
  if (e.altKey !== parts.includes("Alt")) return false;
  const byPosition = /^(Key[A-Z]|Digit\d|Bracket(Left|Right)|Quote)$/.test(key);
  const punctuation = !byPosition && key.length === 1 && !/[a-z0-9]/i.test(key);
  if (!punctuation && e.shiftKey !== parts.includes("Shift")) return false;
  if (byPosition) {
    // Where Alt changes the letter (a Mac), the key's position decides; otherwise the letter typed.
    const letter = /^[a-z]$/i.test(e.key) ? `Key${e.key.toUpperCase()}` : e.code;
    return e.code === key || letter === key;
  }
  return e.key.toLowerCase() === key.toLowerCase();
}

export function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (st().dialog || modalOpen()) return;
      const typing = isTyping(e);
      for (const b of BINDINGS) {
        if (typing && !b.anywhere) continue;
        const combos = Array.isArray(b.combo) ? b.combo : [b.combo];
        if (!combos.some((c) => matches(c, e)) || (b.when && !b.when(e))) continue;
        if (!b.keep) e.preventDefault();
        handled.add(e);
        b.run();
        return;
      }
    };
    const guard = (fn: (e: ClipboardEvent) => void) => (e: ClipboardEvent) => {
      if (!isTyping(e) && !st().dialog && !modalOpen()) fn(e);
    };
    const onCopy = guard(copy);
    const onCut = guard(cut);
    const onPaste = guard((e) => void paste(e));
    window.addEventListener("keydown", onKey);
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCut);
    document.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCut);
      document.removeEventListener("paste", onPaste);
    };
  }, []);
}
