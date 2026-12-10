import { useEffect, useRef, useState, type DragEvent, type MouseEvent as ReactMouseEvent, type MutableRefObject } from "react";
import { ChevronDown, ChevronRight, Eye, EyeOff, Frame, Image, Lock, Square, Spline, Type, Unlock } from "lucide-react";
import {
  attrsOf, childrenOf, framesOf, getNode, isFrame, isInside, moveFrame, moveNodes, parentOf, setAttributes, textContent,
} from "@design/core";
import { toggleAttr } from "../commands";
import { doc, LOCAL, undoManager } from "../doc";
import { useEditor } from "../state";
import { elementChildren, hasAttr, isContainer, isTextLayer, tagOf, topLevelOnly } from "../canvas/selection";

const DRAG_TYPE = "application/x-design-layers";
type Zone = "before" | "after" | "inside";
type DropState = { id: string; zone: Zone } | null;

function iconFor(id: string) {
  if (isFrame(getNode(doc, id))) return Frame;
  const tag = tagOf(id);
  if (tag === "img" || tag === "picture" || tag === "video") return Image;
  if (tag === "svg") return Spline;
  if (isTextLayer(id)) return Type;
  return Square;
}

type Ctx = {
  /** Visible rows top to bottom (for Shift-click ranges). */
  visible: () => string[];
  open: (id: string, depth: number) => boolean;
  toggle: (id: string) => void;
  drop: DropState;
  setDrop: (d: DropState) => void;
  dragging: MutableRefObject<string[]>;
  anchor: MutableRefObject<string | null>;
};

function LayerRow({ id, depth, ctx }: { id: string; depth: number; ctx: Ctx }) {
  const selected = useEditor((s) => s.selection.includes(id));
  const hover = useEditor((s) => s.hover === id);
  const [renaming, setRenaming] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const n = getNode(doc, id);

  useEffect(() => {
    if (selected) row.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  if (!n || n.get("type") !== "element") return null;
  const frame = isFrame(n);
  const kids = elementChildren(id);
  const open = kids.length > 0 && ctx.open(id, depth);
  const name = attrsOf(n)?.get("data-name");
  const hidden = hasAttr(id, "hidden");
  const locked = hasAttr(id, "data-locked");
  const label = name ?? (isTextLayer(id) ? textContent(doc, id, 40) || tagOf(id) : tagOf(id));
  const Icon = iconFor(id);
  const dropHere = ctx.drop?.id === id ? ctx.drop.zone : null;

  const onClick = (e: ReactMouseEvent) => {
    const st = useEditor.getState();
    if (e.metaKey || e.ctrlKey) {
      st.select(selected ? st.selection.filter((s) => s !== id) : [...st.selection, id]);
    } else if (e.shiftKey && ctx.anchor.current && ctx.visible().includes(ctx.anchor.current)) {
      const order = ctx.visible();
      const a = order.indexOf(ctx.anchor.current);
      const b = order.indexOf(id);
      st.select(order.slice(Math.min(a, b), Math.max(a, b) + 1));
      return;
    } else st.select(id);
    ctx.anchor.current = id;
  };

  const onDragStart = (e: DragEvent) => {
    const st = useEditor.getState();
    const ids = selected ? topLevelOnly(st.selection) : [id];
    ctx.dragging.current = ids;
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(ids));
    e.dataTransfer.effectAllowed = "move";
  };

  const zoneAt = (e: DragEvent): Zone | null => {
    const dragged = ctx.dragging.current;
    if (!dragged.length || dragged.some((d) => isInside(doc, id, d))) return null;
    const draggingFrames = dragged.every((d) => isFrame(getNode(doc, d)));
    const r = row.current!.getBoundingClientRect();
    const t = (e.clientY - r.top) / r.height;
    if (draggingFrames) return frame ? (t < 0.5 ? "before" : "after") : null;
    if (frame) return "inside";
    if (isContainer(id) && t > 0.3 && t < 0.7) return "inside";
    return t < 0.5 ? "before" : "after";
  };

  const onDragOver = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
    const zone = zoneAt(e);
    if (!zone) return;
    e.preventDefault();
    if (ctx.drop?.id !== id || ctx.drop.zone !== zone) ctx.setDrop({ id, zone });
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    const zone = zoneAt(e);
    const ids = ctx.dragging.current;
    ctx.setDrop(null);
    ctx.dragging.current = [];
    if (!zone || !ids.length) return;
    try {
      if (ids.every((d) => isFrame(getNode(doc, d)))) {
        const frames = framesOf(doc).toArray();
        let index = frames.indexOf(id) + (zone === "after" ? 1 : 0);
        for (const f of ids) {
          if (frames.indexOf(f) < index) index--;
          moveFrame(doc, f, index++, LOCAL);
        }
      } else if (zone === "inside") {
        moveNodes(doc, ids, id, undefined, LOCAL);
      } else {
        const parent = parentOf(n)!;
        const order = childrenOf(getNode(doc, parent)!)!.toArray();
        moveNodes(doc, ids, parent, order.indexOf(id) + (zone === "after" ? 1 : 0), LOCAL, { insertionPoint: true });
      }
      undoManager.stopCapturing();
    } catch (err) {
      useEditor.getState().notify((err as Error).message);
    }
  };

  const commitRename = (value: string) => {
    setRenaming(false);
    const v = value.trim();
    if (v === (name ?? "")) return;
    setAttributes(doc, id, { "data-name": v || null }, LOCAL);
    undoManager.stopCapturing();
  };

  return (
    <>
      <div
        ref={row}
        role="treeitem"
        aria-selected={selected}
        aria-expanded={kids.length ? open : undefined}
        className={
          "layer-row" +
          (frame ? " is-frame" : "") +
          (selected ? " is-selected" : "") +
          (hover ? " is-hover" : "") +
          (hidden ? " is-hidden" : "") +
          (dropHere ? ` drop-${dropHere}` : "")
        }
        style={{ paddingLeft: 6 + depth * 14 }}
        draggable={!renaming}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragLeave={() => ctx.drop?.id === id && ctx.setDrop(null)}
        onDrop={onDrop}
        onDragEnd={() => {
          ctx.setDrop(null);
          ctx.dragging.current = [];
        }}
        onClick={onClick}
        onDoubleClick={(e) => {
          if (!(e.target as HTMLElement).closest("button, input")) setRenaming(true);
        }}
        onMouseEnter={() => useEditor.getState().setHover(id)}
        onMouseLeave={() => useEditor.getState().setHover(null)}
      >
        <button
          className={"layer-twisty" + (kids.length ? "" : " is-empty")}
          aria-label={open ? "Collapse" : "Expand"}
          tabIndex={kids.length ? 0 : -1}
          onClick={(e) => {
            e.stopPropagation();
            ctx.toggle(id);
          }}
        >
          {kids.length ? open ? <ChevronDown size={12} /> : <ChevronRight size={12} /> : null}
        </button>
        <Icon size={12} className="layer-icon" aria-hidden />
        {renaming ? (
          <input
            className="layer-rename"
            autoFocus
            defaultValue={name ?? ""}
            placeholder={tagOf(id)}
            onClick={(e) => e.stopPropagation()}
            onBlur={(e) => commitRename(e.currentTarget.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") commitRename(e.currentTarget.value);
              if (e.key === "Escape") setRenaming(false);
            }}
          />
        ) : (
          <span className="layer-name" title="Double-click to rename">
            {label}
          </span>
        )}
        {name && !frame && !renaming && <span className="layer-tag">{tagOf(id)}</span>}
        <span className={"layer-actions" + (hidden || locked ? " is-sticky" : "")}>
          <button
            className={"layer-action" + (locked ? " is-on" : "")}
            aria-label={locked ? "Unlock" : "Lock"}
            title={locked ? "Unlock (Shift+Cmd+L)" : "Lock (Shift+Cmd+L)"}
            onClick={(e) => {
              e.stopPropagation();
              toggleAttr([id], "data-locked");
            }}
          >
            {locked ? <Lock size={12} /> : <Unlock size={12} />}
          </button>
          <button
            className={"layer-action" + (hidden ? " is-on" : "")}
            aria-label={hidden ? "Show" : "Hide"}
            title={hidden ? "Show (Shift+H)" : "Hide (Shift+H)"}
            onClick={(e) => {
              e.stopPropagation();
              toggleAttr([id], "hidden");
            }}
          >
            {hidden ? <EyeOff size={12} /> : <Eye size={12} />}
          </button>
        </span>
      </div>
      {open && kids.map((c) => <LayerRow key={c} id={c} depth={depth + 1} ctx={ctx} />)}
    </>
  );
}

export function LayersPanel() {
  useEditor((s) => s.version);
  const selection = useEditor((s) => s.selection);
  const [toggled, setToggled] = useState<Set<string>>(() => new Set());
  const [drop, setDrop] = useState<DropState>(null);
  const dragging = useRef<string[]>([]);
  const anchor = useRef<string | null>(null);
  const frames = framesOf(doc).toArray();

  // Frames start open, deeper layers closed; the selection's ancestors are always open.
  const open = (id: string, depth: number) =>
    (depth === 0) !== toggled.has(id) || selection.some((s) => s !== id && isInside(doc, s, id));
  const ctx: Ctx = {
    visible: () => {
      const out: string[] = [];
      const walk = (id: string, depth: number) => {
        out.push(id);
        if (open(id, depth)) elementChildren(id).forEach((c) => walk(c, depth + 1));
      };
      frames.forEach((f) => walk(f, 0));
      return out;
    },
    open,
    toggle: (id) =>
      setToggled((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    drop,
    setDrop,
    dragging,
    anchor,
  };

  return (
    <aside className="panel panel-left" aria-label="Layers">
      <h2 className="panel-title">Layers</h2>
      <div className="layer-list" role="tree" aria-multiselectable>
        {frames.length === 0 && <p className="panel-empty">No frames yet.</p>}
        {frames.map((id) => (
          <LayerRow key={id} id={id} depth={0} ctx={ctx} />
        ))}
      </div>
    </aside>
  );
}
