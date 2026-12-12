import { useEffect, useState, type RefObject } from "react";
import { useEditor, useOverlay, type Guide, type Rect } from "../state";
import { rectOf, unionRect } from "./geometry";
import { elementFor, frameHosts } from "./renderer";
import { HANDLES, type Handle } from "./gestures";
import { Sparkles } from "lucide-react";
import { withKeys } from "../keys";

// Static class strings (the overlay re-renders often, so nothing is computed per box).
// Class names before the utilities are hooks for tests and code.
const LINE = { h: "h-0 border-t border-guide", v: "w-0 border-l border-guide" };
const HANDLE_AT: Record<Handle, string> = {
  nw: "left-0 top-0 cursor-nwse-resize",
  n: "left-1/2 top-0 cursor-ns-resize",
  ne: "left-full top-0 cursor-nesw-resize",
  e: "left-full top-1/2 cursor-ew-resize",
  se: "left-full top-full cursor-nwse-resize",
  s: "left-1/2 top-full cursor-ns-resize",
  sw: "left-0 top-full cursor-nesw-resize",
  w: "left-0 top-1/2 cursor-ew-resize",
};
const HANDLE = "pointer-events-auto absolute -mt-1 -ml-1 size-2 rounded-xs border-[1.5px] border-primary bg-white";
// Name tags on people's and the agent's boxes, sitting on the box's top edge.
const TAG = "absolute -top-4.5 rounded-t-sm px-1 text-3xs leading-4 whitespace-nowrap text-white";

type Labeled = Rect & { label: string; color?: string; fade?: number };
type Arrow = { x1: number; y1: number; x2: number; y2: number };
type Measured = {
  agent: Labeled[];
  peers: Labeled[];
  arrows: Arrow[];
  boxes: Rect[];
  single: (Rect & { dw: number; dh: number }) | null;
  union: Rect | null;
  hover: Rect | null;
  drop: Rect | null;
  measure: Guide[];
};
const EMPTY: Measured = { agent: [], peers: [], arrows: [], boxes: [], single: null, union: null, hover: null, drop: null, measure: [] };

/** Arrows from linked layers to their target frames (both on this page). */
function linkArrows(vr: DOMRect): Arrow[] {
  const out: Arrow[] = [];
  for (const host of frameHosts()) {
    for (const el of host.shadowRoot?.querySelectorAll("[data-link]") ?? []) {
      const target = elementFor(el.getAttribute("data-link")!);
      if (!target?.isConnected) continue;
      const a = el.getBoundingClientRect();
      const b = target.getBoundingClientRect();
      const toLeft = b.left > a.right || b.right > a.right;
      out.push({
        x1: (toLeft ? a.right : a.left) - vr.left, y1: a.top + a.height / 2 - vr.top,
        x2: (toLeft ? b.left : b.right) - vr.left, y2: b.top + Math.min(40, b.height / 2) - vr.top,
      });
      if (out.length > 200) return out;
    }
  }
  return out;
}

/** Distances between two rects (Alt + hover), Figma-style. */
function measureLines(a: Rect, b: Rect, scale: number): Guide[] {
  const out: Guide[] = [];
  const label = (d: number) => String(Math.round(d / scale));
  const inside = b.x <= a.x && b.y <= a.y && b.x + b.w >= a.x + a.w && b.y + b.h >= a.y + a.h;
  const cx = a.x + a.w / 2;
  const cy = a.y + a.h / 2;
  if (inside) {
    if (a.y > b.y) out.push({ x1: cx, y1: b.y, x2: cx, y2: a.y, label: label(a.y - b.y) });
    if (b.y + b.h > a.y + a.h) out.push({ x1: cx, y1: a.y + a.h, x2: cx, y2: b.y + b.h, label: label(b.y + b.h - a.y - a.h) });
    if (a.x > b.x) out.push({ x1: b.x, y1: cy, x2: a.x, y2: cy, label: label(a.x - b.x) });
    if (b.x + b.w > a.x + a.w) out.push({ x1: a.x + a.w, y1: cy, x2: b.x + b.w, y2: cy, label: label(b.x + b.w - a.x - a.w) });
    return out;
  }
  const midY = Math.max(a.y, b.y) < Math.min(a.y + a.h, b.y + b.h) ? (Math.max(a.y, b.y) + Math.min(a.y + a.h, b.y + b.h)) / 2 : cy;
  const midX = Math.max(a.x, b.x) < Math.min(a.x + a.w, b.x + b.w) ? (Math.max(a.x, b.x) + Math.min(a.x + a.w, b.x + b.w)) / 2 : cx;
  if (a.x + a.w <= b.x) out.push({ x1: a.x + a.w, y1: midY, x2: b.x, y2: midY, label: label(b.x - a.x - a.w) });
  if (b.x + b.w <= a.x) out.push({ x1: b.x + b.w, y1: midY, x2: a.x, y2: midY, label: label(a.x - b.x - b.w) });
  if (a.y + a.h <= b.y) out.push({ x1: midX, y1: a.y + a.h, x2: midX, y2: b.y, label: label(b.y - a.y - a.h) });
  if (b.y + b.h <= a.y) out.push({ x1: midX, y1: b.y + b.h, x2: midX, y2: a.y, label: label(a.y - b.y - b.h) });
  return out;
}

function Line({ g, className }: { g: Guide; className: string }) {
  const horizontal = g.y1 === g.y2;
  const style = horizontal
    ? { left: Math.min(g.x1, g.x2), top: g.y1, width: Math.abs(g.x2 - g.x1) }
    : { left: g.x1, top: Math.min(g.y1, g.y2), height: Math.abs(g.y2 - g.y1) };
  return (
    <div className={`${className} absolute ${horizontal ? LINE.h : LINE.v}`} style={style}>
      {g.label && (
        <span className="guide-label absolute top-1/2 left-1/2 -translate-1/2 rounded-sm bg-guide px-1 text-3xs leading-4 whitespace-nowrap text-white tabular-nums">
          {g.label}
        </span>
      )}
    </div>
  );
}

/**
 * Everything drawn above the canvas in screen space: selection, hover,
 * resize handles, snapping guides, drop indicator, marquee, Alt-measurement.
 * Rects are read from the live DOM every frame, so they follow any change.
 */
export function Overlay({ viewport }: { viewport: RefObject<HTMLDivElement | null> }) {
  const [m, setM] = useState<Measured>(EMPTY);
  const [alt, setAlt] = useState(false);
  const { guides, insertion, marquee, draft } = useOverlay();
  const editing = useEditor((s) => s.editing);
  const editable = useEditor((s) => s.me?.role !== "view");
  const chat = useEditor((s) => s.features.chat);

  useEffect(() => {
    const down = (e: KeyboardEvent) => e.key === "Alt" && setAlt(true);
    const up = (e: KeyboardEvent) => e.key === "Alt" && setAlt(false);
    const blur = () => setAlt(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  useEffect(() => {
    let raf = 0;
    let last = "";
    // Elements found on earlier frames, while they're still in place (a big selection is hundreds of lookups a frame).
    let found = new Map<string, Element>();
    const tick = () => {
      const vp = viewport.current;
      if (vp) {
        const vr = vp.getBoundingClientRect();
        const { selection, hover, camera, agentActivity, peers, page, rightTab } = useEditor.getState();
        const { dropTarget } = useOverlay.getState();
        const seen = new Map<string, Element>();
        const rect = (id: string | null) => {
          if (!id) return null;
          let el: Element | null | undefined = found.get(id);
          if (!el?.isConnected) el = elementFor(id);
          if (!el?.isConnected) return null;
          seen.set(id, el);
          return rectOf(el, vr);
        };
        const boxes = selection.map(rect).filter((r): r is Rect => !!r);
        const el = selection.length === 1 ? elementFor(selection[0]) : null;
        const single = el && boxes[0] ? { ...boxes[0], dw: el.offsetWidth, dh: el.offsetHeight } : null;
        const union = selection.length > 1 ? unionRect(boxes) : null;
        const hoverRect = hover && !selection.includes(hover) ? rect(hover) : null;
        const measure = alt && single && hoverRect ? measureLines(single, hoverRect, camera.zoom) : [];
        // Layers an agent just changed (fading out), others' selections, prototype links.
        const now = Date.now();
        const agent: Labeled[] = [];
        for (const a of agentActivity) {
          const age = now - a.at;
          if (age > 2500) continue;
          for (const id of a.ids.slice(0, 50)) {
            const r = rect(id);
            if (r) agent.push({ ...r, label: a.agent, fade: Math.round((1 - age / 2500) * 100) / 100 });
          }
        }
        const me = useEditor.getState().me?.user.id;
        const peerBoxes: Labeled[] = peers
          .filter((p) => p.page === page && p.id !== me)
          .flatMap((p) => p.selection.slice(0, 20).map((id) => ({ r: rect(id), p })))
          .filter((x) => x.r)
          .map(({ r, p }) => ({ ...r!, label: p.name, color: p.color }));
        const arrows: Arrow[] = rightTab === "prototype" ? linkArrows(vr) : [];
        const next: Measured = { agent, peers: peerBoxes, arrows, boxes, single, union, hover: hoverRect, drop: rect(dropTarget), measure };
        found = seen;
        const key = JSON.stringify(next);
        if (key !== last) {
          last = key;
          setM(next);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [viewport, alt]);

  const box = (r: Rect) => ({ left: r.x, top: r.y, width: r.w, height: r.h });
  const sizeOf = m.single ?? (m.union ? { ...m.union, dw: m.union.w / useEditor.getState().camera.zoom, dh: m.union.h / useEditor.getState().camera.zoom } : null);

  return (
    <div className="overlay pointer-events-none absolute inset-0">
      {m.peers.map((r, i) => (
        <div key={`p${i}`} className="peer-box absolute outline-[1.5px] outline-(--peer)" style={{ ...box(r), ["--peer" as string]: r.color }}>
          <span className={`peer-tag ${TAG} left-[-1.5px] bg-(--peer)`}>{r.label}</span>
        </div>
      ))}
      {m.agent.map((r, i) => (
        <div key={`a${i}`} className="agent-box absolute rounded-xs bg-ai/8 outline-2 outline-ai transition-opacity duration-200" style={{ ...box(r), opacity: r.fade }}>
          {/* Top right: the top left is where frame names and people's tags go. A fixed deep violet: --of-ai is too light for white text in dark mode. */}
          {i === 0 && <span className={`agent-tag ${TAG} -right-0.5 bg-violet-700 px-1.5`}>{r.label}</span>}
        </div>
      ))}
      {m.arrows.length > 0 && (
        <svg className="link-arrows absolute inset-0 size-full overflow-visible" aria-hidden>
          <defs>
            <marker id="link-head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0 0 L10 5 L0 10 z" className="fill-primary" />
            </marker>
          </defs>
          {m.arrows.map((a, i) => {
            const dx = Math.max(40, Math.abs(a.x2 - a.x1) / 2);
            return <path key={i} className="fill-none stroke-primary stroke-[1.5px]" d={`M${a.x1} ${a.y1} C${a.x1 + dx} ${a.y1}, ${a.x2 - dx} ${a.y2}, ${a.x2} ${a.y2}`} markerEnd="url(#link-head)" />;
          })}
        </svg>
      )}
      {m.hover && <div className="hover-box absolute inset-ring-[1.5px] inset-ring-primary" style={box(m.hover)} />}
      {m.drop && <div className="drop-box absolute bg-primary/6 inset-ring-2 inset-ring-primary" style={box(m.drop)} />}
      {m.boxes.map((r, i) => (
        <div key={i} className={m.union ? "selection-box is-member absolute outline-1 outline-primary outline-dashed" : "selection-box absolute outline-[1.5px] outline-primary"} style={box(r)} />
      ))}
      {m.union && <div className="selection-box absolute outline-[1.5px] outline-primary" style={box(m.union)} />}
      {m.single && !editing && editable && (
        <div className="handles absolute" style={box(m.single)}>
          {HANDLES.map((h) => (
            <div key={h} className={`handle handle-${h} ${HANDLE} ${HANDLE_AT[h]}`} data-handle={h} />
          ))}
        </div>
      )}
      {sizeOf && !editing && (
        <div
          className="size-label absolute -translate-x-1/2 translate-y-2 rounded-sm bg-primary px-1.5 text-2xs leading-4.5 whitespace-nowrap text-primary-foreground tabular-nums"
          style={{ left: sizeOf.x + sizeOf.w / 2, top: sizeOf.y + sizeOf.h }}
        >
          {Math.round(sizeOf.dw)} × {Math.round(sizeOf.dh)}
        </div>
      )}
      {chat && editable && !editing && (m.single ?? m.union) && guides.length === 0 && !insertion && !marquee && !draft && <AskAI r={(m.single ?? m.union)!} />}
      {guides.map((g, i) => <Line key={i} g={g} className="guide" />)}
      {m.measure.map((g, i) => <Line key={`m${i}`} g={g} className="measure" />)}
      {insertion && <div className="insertion absolute min-h-0.5 min-w-0.5 rounded-full bg-primary" style={box(insertion)} />}
      {marquee && <div className="marquee absolute border border-primary bg-primary/8" style={box(marquee)} />}
      {draft && <div className="draft absolute bg-primary/4 outline-[1.5px] outline-primary" style={box(draft)} />}
    </div>
  );
}

/**
 * "Ask AI" below the selection's bottom right, on the size label's line: the shortest
 * way from "this part" to the chat, whose message box is then about it. Below, not
 * above, because frame names (which you click) sit above frames.
 */
function AskAI({ r }: { r: Rect }) {
  // Clear of the centered size label on narrow selections.
  const right = Math.max(r.x + r.w, r.x + r.w / 2 + 112);
  return (
    <button
      // `ask-ai`: a test hook.
      className="ask-ai pointer-events-auto absolute flex h-5 -translate-x-full translate-y-2 items-center gap-1 rounded-full bg-ai px-2 text-2xs font-medium whitespace-nowrap text-white shadow-overlay hover:brightness-110 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring dark:bg-violet-700"
      style={{ left: right, top: r.y + r.h }}
      title={withKeys("Ask AI about the selection", "Mod+L")}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => {
        const st = useEditor.getState();
        st.set({ chatOpen: true, chatFocusRequest: st.chatFocusRequest + 1 });
      }}
    >
      <Sparkles className="size-3" aria-hidden />
      Ask AI
    </button>
  );
}
