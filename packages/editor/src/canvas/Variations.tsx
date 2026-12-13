/**
 * Compare and pick: a bar above each set of AI (or hand-made) options on the
 * page, "3 options · Keep A · Keep B · Keep C · Discard". Pointing at a Keep
 * button (or at an option on the canvas) shows what stays: that option ringed,
 * what would go dimmed. Keeping is one undo step; the model is in core's
 * variations.ts (options are frames with data-variation-of).
 */
import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { Check, Layers2, X } from "lucide-react";
import { frameInfo, frameOf, getNode, keepVariation, discardVariations, layerName, variationSets, type VariationSet } from "@design/core";
import { cn } from "@/lib/utils";
import { doc, LOCAL, undoManager } from "../state/doc";
import { askChat } from "../panels/chat/store";
import { canEdit, useEditor } from "../state/store";
import { Button } from "../ui/button";
import { elementFor } from "./renderer";
import { layerRect, toWorld, viewportEl } from "./geometry";
import { useChanges } from "../state/changes";

type Box = { x: number; y: number; w: number; h: number };
/** What the pointer (or keyboard focus) is on: an option to keep, or discarding the set. */
type Aim = { set: string; keep: string | null } | null;

/** A frame's box on the canvas, in world units (its rendered size: frames may hug their content). */
function frameBox(id: string): Box | null {
  if (!getNode(doc, id)) return null;
  const f = frameInfo(doc, id);
  const el = elementFor(id);
  return { x: f.x, y: f.y, w: el?.offsetWidth ?? f.width ?? 0, h: el?.offsetHeight ?? f.height ?? 0 };
}

/** A layer's box in world units. */
function layerBox(id: string): Box | null {
  const vr = viewportEl()?.getBoundingClientRect();
  const r = vr && layerRect(id, vr);
  if (!r) return null;
  const a = toWorld(r.x, r.y);
  const zoom = useEditor.getState().camera.zoom;
  return { x: a.x, y: a.y, w: r.w / zoom, h: r.h / zoom };
}

function keep(option: string, letter: string) {
  const st = useEditor.getState();
  undoManager.stopCapturing(); // its own undo step, even right after another edit
  const {
    ids: [kept],
  } = keepVariation(doc, option, LOCAL);
  undoManager.stopCapturing();
  st.select(kept);
  st.notify(`Kept option ${letter}`, { label: "Undo", run: () => undoManager.undo() });
}

function discard(set: VariationSet) {
  const st = useEditor.getState();
  undoManager.stopCapturing();
  discardVariations(doc, set.original, LOCAL);
  undoManager.stopCapturing();
  if (getNode(doc, set.original)) st.select(set.original);
  st.notify(`Removed ${set.options.length} option${set.options.length === 1 ? "" : "s"}`, { label: "Undo", run: () => undoManager.undo() });
}

const SHADE = "pointer-events-none absolute bg-canvas/60";
const RING = "pointer-events-none absolute rounded-xs outline-solid";

function SetBar({ set, aim, setAim, zoom }: { set: VariationSet; aim: Aim; setAim: (a: Aim) => void; zoom: number }) {
  const hover = useEditor((s) => s.hover);
  const panX = useEditor((s) => s.camera.x);
  const barRef = useRef<HTMLDivElement>(null);
  const editable = canEdit();
  const options = set.options.map((o) => ({ ...o, box: frameBox(o.id) })).filter((o) => o.box);
  const originalBox = set.layer ? layerBox(set.original) : frameBox(set.original);
  const frameBoxOfOriginal = set.originalFrame ? frameBox(set.originalFrame) : null;
  const all = [frameBoxOfOriginal, ...options.map((o) => o.box)].filter((b): b is Box => !!b);
  if (!all.length) return null;
  const setLeft = Math.min(...all.map((b) => b.x));
  const setRight = Math.max(...all.map((b) => b.x + b.w));
  // Slide along the top of the set to stay on screen when its left part is scrolled away.
  const barW = (barRef.current?.offsetWidth ?? 0) / zoom;
  const left = Math.max(setLeft, Math.min((8 - panX) / zoom, setRight - barW));
  const top = Math.min(...all.map((b) => b.y));
  const name = getNode(doc, set.original) ? layerName(doc, set.original) : layerName(doc, set.options[0].id).replace(/ — Option \w+$/, "");

  // Pointing at an option on the canvas lights up its Keep button too.
  const hoveredOption = hover && getNode(doc, hover) ? set.options.find((o) => o.id === frameOf(doc, hover))?.id : undefined;
  const mine = aim?.set === set.original ? aim : null;
  const keeping = mine ? mine.keep : null;
  const discarding = !!mine && mine.keep === null;
  const scale = { transform: `scale(${1 / zoom})` };
  const stop = (e: SyntheticEvent) => e.stopPropagation();
  const aimAt = (keepId: string | null) => ({
    onPointerEnter: () => setAim({ set: set.original, keep: keepId }),
    onPointerLeave: () => setAim(null),
    onFocus: () => setAim({ set: set.original, keep: keepId }),
    onBlur: () => setAim(null),
  });
  const line = 2 / zoom;

  return (
    <>
      {/* What stays and what goes, while aiming at Keep or Discard. */}
      {keeping &&
        options
          .filter((o) => o.id !== keeping)
          .map((o) => (
            <div key={o.id} className={SHADE} style={{ left: o.box!.x, top: o.box!.y, width: o.box!.w, height: o.box!.h }} aria-hidden />
          ))}
      {keeping && !set.layer && originalBox && (
        <div
          className={SHADE}
          style={{ left: originalBox.x, top: originalBox.y, width: originalBox.w, height: originalBox.h }}
          aria-hidden
        />
      )}
      {keeping && set.layer && originalBox && (
        <div
          className={cn(RING, "outline-dashed outline-primary")}
          style={{ left: originalBox.x, top: originalBox.y, width: originalBox.w, height: originalBox.h, outlineWidth: line }}
          aria-hidden
        />
      )}
      {options
        .filter((o) => o.id === keeping || (!mine && o.id === hoveredOption))
        .map((o) => (
          <div
            key={o.id}
            className={cn(RING, "variation-ring outline-primary")}
            style={{ left: o.box!.x, top: o.box!.y, width: o.box!.w, height: o.box!.h, outlineWidth: line * 1.5, outlineOffset: line * 2 }}
            aria-hidden
          />
        ))}
      {discarding &&
        options.map((o) => (
          <div
            key={o.id}
            className={cn(SHADE, "bg-destructive/15")}
            style={{ left: o.box!.x, top: o.box!.y, width: o.box!.w, height: o.box!.h }}
            aria-hidden
          />
        ))}

      {/* The bar: above the set, clear of the frame names. Constant size on screen, like comment pins. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: keeps canvas gestures from starting under the compare bar */}
      <div className="absolute z-6 origin-top-left" style={{ left, top, ...scale }} onPointerDown={stop} onDoubleClick={stop}>
        <div
          ref={barRef}
          className="variations-bar absolute bottom-7 left-0 flex items-center gap-0.5 rounded-lg border border-border bg-popover p-0.5 text-xs whitespace-nowrap text-popover-foreground shadow-overlay"
          role="toolbar"
          aria-label={`Options of ${name}`}
          data-variations={set.original}
        >
          <span className="flex items-center gap-1 pr-1.5 pl-1.5 text-muted-foreground">
            <Layers2 className="size-3.5" aria-hidden />
            <span>
              {set.options.length} option{set.options.length === 1 ? "" : "s"}
              <span className="sr-only"> of {name}</span>
            </span>
          </span>
          {editable &&
            options.map((o) => (
              <Button
                key={o.id}
                variant="ghost"
                size="sm"
                className="variation-keep"
                data-option={o.id}
                data-active={o.id === keeping || (!mine && o.id === hoveredOption) ? "" : undefined}
                title={`Keep option ${o.letter}: it replaces ${name}${set.layer ? " in its frame" : ""}, the other options go`}
                aria-label={`Keep option ${o.letter}`}
                onClick={() => {
                  setAim(null);
                  keep(o.id, o.letter);
                }}
                {...aimAt(o.id)}
              >
                <Check aria-hidden />
                Keep {o.letter}
              </Button>
            ))}
          {editable && (
            <>
              <span className="mx-0.5 h-4 w-px bg-border" aria-hidden />
              <Button
                variant="ghost"
                size="sm"
                className="variation-discard text-muted-foreground hover:text-foreground"
                title={`Discard the options and keep ${name} as it was`}
                onClick={() => {
                  setAim(null);
                  discard(set);
                }}
                {...aimAt(null)}
              >
                <X aria-hidden />
                Discard
              </Button>
            </>
          )}
        </div>
      </div>
    </>
  );
}

/** Every variation set on the current page, each with its compare bar. Rendered inside the canvas world. */
export function Variations() {
  const page = useEditor((s) => s.page);
  // Sets and their frames' places (frame contents don't move the bars).
  const version = useChanges(["structure", "frames"]);
  const zoom = useEditor((s) => s.camera.zoom);
  const [aim, setAim] = useState<Aim>(null);
  // Frames render after the doc changes; measure them once they have.
  const [, setTick] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measures after the doc or page changes (they are the trigger)
  useEffect(() => {
    const r = requestAnimationFrame(() => setTick((t) => t + 1));
    return () => cancelAnimationFrame(r);
  }, [version, page]);
  if (!page) return null;
  const sets = variationSets(doc, page);
  if (!sets.length) return null;
  return (
    <>
      {sets.map((s) => (
        <SetBar key={s.original} set={s} aim={aim} setAim={setAim} zoom={zoom} />
      ))}
    </>
  );
}

/** "Try 3 variations" (right-click menu, quick actions): one layer or frame selected and the AI chat available. */
export const canTryVariations = () => {
  const st = useEditor.getState();
  return st.features.chat && st.selection.filter((id) => getNode(doc, id)).length === 1;
};

/** Ask the chat for options of the selection (the chat sends the selection along as context). */
export function tryVariations(count = 3) {
  const id = useEditor.getState().selection.find((s) => getNode(doc, s));
  if (!id) return;
  askChat(`Make ${count} distinct variations of "${layerName(doc, id)}" side by side so I can pick one.`);
}
