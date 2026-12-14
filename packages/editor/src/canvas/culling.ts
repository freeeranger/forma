/**
 * Culling: frames far out of view aren't drawn. Their host gets data-culled (content-visibility: hidden,
 * styles/index.css), so the browser skips their style, layout and paint, and a big design costs about
 * what's in view. Their DOM stays: patches still apply, and measuring one lays out just that frame.
 *
 * A frame is shown before it comes into view (within SHOW viewport sizes of it), as soon as it's near.
 * It's culled only when it's more than HIDE viewport sizes away and the camera rests: culling repaints
 * too, and nothing should repaint while the camera moves (motion.ts). Where a frame is comes from
 * frameGeometry, ink included: a frame whose layers overflow into view is drawn. Frames not measured
 * yet, and the frame whose text is being edited (it has the focus), are never culled.
 */
import { frameOf } from "@design/core";
import { doc } from "../state/doc";
import { useEditor, type Rect } from "../state/store";
import { framesIn, inkKnown, onFrameGeometry } from "./frameGeometry";
import { drawnCamera, isCameraMoving, onCameraRest } from "./motion";
import { hostOf, onFrameHost } from "./renderer";

const SHOW = 0.5;
const HIDE = 1;

/** Frames drawn now (attached and not culled). */
const shown = new Set<string>();
const culled = new Set<string>();

/** The view in world coordinates, grown by `margin` viewport sizes on each side. */
function view(vp: HTMLElement, margin: number): Rect {
  const { x, y, zoom } = drawnCamera(useEditor.getState().camera);
  const w = vp.clientWidth / zoom;
  const h = vp.clientHeight / zoom;
  return { x: -x / zoom - margin * w, y: -y / zoom - margin * h, w: w * (1 + 2 * margin), h: h * (1 + 2 * margin) };
}

/** Frames that must stay drawn wherever they are. */
function pinned(): Set<string> {
  const { editing, vectorEdit } = useEditor.getState();
  const out = new Set<string>();
  for (const id of [editing, vectorEdit?.id]) {
    const f = id ? frameOf(doc, id) : undefined;
    if (f) out.add(f);
  }
  return out;
}

function setCulled(id: string, cull: boolean) {
  const host = hostOf(id);
  if (!host) return;
  if (cull) {
    host.setAttribute("data-culled", "");
    culled.add(id);
    shown.delete(id);
  } else {
    host.removeAttribute("data-culled");
    culled.delete(id);
    shown.add(id);
  }
}

let frame = 0;
let observed: HTMLElement | null = null;
const resize = typeof ResizeObserver === "function" ? new ResizeObserver(() => schedule()) : null;

function update() {
  frame = 0;
  const vp = document.querySelector<HTMLElement>(".viewport");
  if (!vp?.clientWidth) return;
  if (vp !== observed) {
    if (observed) resize?.unobserve(observed);
    resize?.observe(vp);
    observed = vp;
  }
  for (const id of framesIn(view(vp, SHOW))) if (culled.has(id)) setCulled(id, false);
  const keepAll = pinned();
  for (const id of keepAll) if (culled.has(id)) setCulled(id, false);
  if (isCameraMoving()) return;
  const keep = new Set(framesIn(view(vp, HIDE)));
  for (const id of [...shown]) {
    if (keep.has(id) || keepAll.has(id) || !inkKnown(id)) continue;
    setCulled(id, true);
  }
}

function schedule() {
  if (!frame) frame = requestAnimationFrame(update);
}

onFrameHost((id, host) => {
  culled.delete(id);
  shown.delete(id);
  if (host) {
    host.removeAttribute("data-culled");
    shown.add(id);
  }
  schedule();
});
onFrameGeometry(schedule);
onCameraRest(schedule);
useEditor.subscribe((s, prev) => {
  if (s.camera !== prev.camera || s.editing !== prev.editing || s.vectorEdit !== prev.vectorEdit) schedule();
});

/** Is this frame culled now (not drawn)? */
export const isCulled = (id: string) => culled.has(id);
