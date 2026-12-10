import { useEffect, useState, type ComponentType } from "react";
import { Frame, Hand, Image, MousePointer2, Square, Type } from "lucide-react";
import { getNode, isFrame, parentOf } from "@design/core";
import { Canvas } from "./canvas/Canvas";
import { isTextEditable } from "./canvas/selection";
import { startTextEdit } from "./canvas/textEdit";
import {
  addAutoLayout, copy, cut, deleteSelection, duplicate, group, nudge, paste, reorderSelection, selectAll,
  selectChildren, toggleAttr, ungroup, zoomBy, zoomToFit, zoomToSelection,
} from "./commands";
import { doc, sendSelection, undoManager } from "./doc";
import { LayersPanel } from "./panels/Layers";
import { PropertiesPanel } from "./panels/properties/PropertiesPanel";
import { isTyping, useEditor, type Tool } from "./state";

const TOOLS: { tool: Tool; label: string; key: string; Icon: ComponentType<{ size?: number }> }[] = [
  { tool: "move", label: "Move", key: "V", Icon: MousePointer2 },
  { tool: "hand", label: "Hand", key: "H", Icon: Hand },
  { tool: "frame", label: "Frame", key: "F", Icon: Frame },
  { tool: "rect", label: "Rectangle", key: "R", Icon: Square },
  { tool: "text", label: "Text", key: "T", Icon: Type },
  { tool: "image", label: "Image", key: "⇧⌘K", Icon: Image },
];

function TopBar() {
  const server = useEditor((s) => s.server);
  const connected = useEditor((s) => s.connected);
  const zoom = useEditor((s) => s.camera.zoom);
  const tool = useEditor((s) => s.tool);
  return (
    <header className="topbar">
      <span className="brand">design</span>
      <div className="toolbar" role="toolbar" aria-label="Tools">
        {TOOLS.map(({ tool: t, label, key, Icon }) => (
          <button
            key={t}
            className={"tool-btn" + (tool === t ? " is-active" : "")}
            aria-pressed={tool === t}
            aria-label={label}
            title={`${label} (${key})`}
            onClick={() => useEditor.getState().setTool(t)}
          >
            <Icon size={16} />
          </button>
        ))}
      </div>
      <span className="file-name">{server?.name ?? "…"}</span>
      <span className={"status" + (connected ? " is-on" : "")}>{connected ? "Live" : "Reconnecting…"}</span>
      <span className="spacer" />
      <button className="btn btn-ghost" onClick={() => zoomToFit()} title="Zoom to fit (Shift+1)">
        Fit
      </button>
      <button
        className="btn btn-ghost zoom-btn"
        title="Zoom to 100% (Shift+0)"
        onClick={() => {
          const { camera, setCamera } = useEditor.getState();
          setCamera({ ...camera, zoom: 1 });
        }}
      >
        {Math.round(zoom * 100)}%
      </button>
    </header>
  );
}


function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e)) return;
      const st = useEditor.getState();
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      const handled = () => e.preventDefault();

      if (mod && key === "z") return handled(), e.shiftKey ? undoManager.redo() : undoManager.undo();
      if (mod && key === "y") return handled(), undoManager.redo();
      if (mod && key === "d") return handled(), duplicate();
      if (mod && key === "g") return handled(), e.shiftKey ? ungroup() : group();
      if (mod && key === "a") return handled(), selectAll();
      if (mod && e.shiftKey && key === "k") return handled(), st.setTool("image");
      if (mod && e.shiftKey && key === "l") return handled(), toggleAttr(st.selection, "data-locked");
      if (mod && (e.key === "]" || e.key === "[")) return handled(), reorderSelection(e.key === "]" ? 1 : -1);
      if (mod && (e.key === "=" || e.key === "+")) return handled(), zoomBy(1.25);
      if (mod && e.key === "-") return handled(), zoomBy(0.8);
      if (mod) return;

      if (e.key === "Delete" || e.key === "Backspace") return handled(), deleteSelection();
      if (e.key === "Escape") {
        if (st.tool !== "move") return st.setTool("move");
        const n = st.selection[0] ? getNode(doc, st.selection[0]) : undefined;
        return st.select(n && !isFrame(n) ? parentOf(n) : null);
      }
      if (e.key === "Enter") {
        handled();
        if (e.shiftKey) {
          const n = st.selection[0] ? getNode(doc, st.selection[0]) : undefined;
          return st.select(n && !isFrame(n) ? parentOf(n) : null);
        }
        if (st.selection.length === 1 && isTextEditable(st.selection[0])) return startTextEdit(st.selection[0]);
        return selectChildren();
      }
      if (e.key.startsWith("Arrow") && st.selection.length) {
        handled();
        const d = e.shiftKey ? 10 : 1;
        return nudge(e.key === "ArrowLeft" ? -d : e.key === "ArrowRight" ? d : 0, e.key === "ArrowUp" ? -d : e.key === "ArrowDown" ? d : 0);
      }
      if (e.shiftKey) {
        if (e.code === "Digit0") return st.setCamera({ ...st.camera, zoom: 1 });
        if (e.code === "Digit1") return zoomToFit();
        if (e.code === "Digit2") return zoomToSelection();
        if (key === "a") return handled(), addAutoLayout();
        if (key === "h") return handled(), toggleAttr(st.selection, "hidden");
        return;
      }
      const tool = { v: "move", h: "hand", f: "frame", a: "frame", r: "rect", t: "text" }[key] as Tool | undefined;
      if (tool) st.setTool(tool);
    };
    const guard = (fn: (e: ClipboardEvent) => void) => (e: ClipboardEvent) => {
      if (!isTyping(e)) fn(e);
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

function Toast() {
  const toast = useEditor((s) => s.toast);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!toast) return;
    setVisible(true);
    const t = setTimeout(() => setVisible(false), 3500);
    return () => clearTimeout(t);
  }, [toast]);
  if (!toast || !visible) return null;
  return (
    <div className="toast" role="status">
      {toast.text}
    </div>
  );
}

export function App() {
  useShortcuts();

  // Tell the server (and so connected AI agents) what's selected.
  useEffect(() => useEditor.subscribe((s, prev) => s.selection !== prev.selection && sendSelection(s.selection)), []);

  // Drop selected layers that disappear (deleted by an agent, undo, file reload).
  const version = useEditor((s) => s.version);
  useEffect(() => {
    const { selection, select, editing, setEditing } = useEditor.getState();
    const alive = selection.filter((id) => getNode(doc, id));
    if (alive.length !== selection.length) select(alive);
    if (editing && !getNode(doc, editing)) setEditing(null);
  }, [version]);

  return (
    <div className="app">
      <TopBar />
      <div className="workspace">
        <LayersPanel />
        <Canvas />
        <PropertiesPanel />
      </div>
      <Toast />
    </div>
  );
}
