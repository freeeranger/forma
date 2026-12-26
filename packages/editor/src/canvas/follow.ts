/**
 * Follow AI: while it's on, the view follows the layers an agent (the built-in
 * chat or any MCP client) is changing: it switches to their page and glides them
 * into view. It never changes the selection, and it leaves the view alone when
 * the changes are already in sight. Moving the view yourself pauses following
 * for a few seconds, so it never fights you.
 */
import { frameOf, getNode, pageOf } from "@forma/core";
import { doc } from "../state/doc";
import { goToPage } from "../state/page";
import { useEditor, type Rect } from "../state/store";
import { animateCamera, isOwnCamera } from "./camera";
import { layerRect, unionRect, viewportEl } from "./geometry";
import { visibleArea } from "./insets";
import { isPhone } from "../lib/phone";

/** How long following stays paused after the person moves the view. */
const PAUSE = 4000;
/** Margin kept around followed layers, in screen pixels. */
const PAD = 56;
/** Changes arriving within this window are followed together, as one move. */
const BATCH = 150;

let pending: string[] = [];
let timer: number | undefined;
let resume: number | undefined;
let switching = false;

const busy = () => document.body.matches(".is-panning, .is-dragging, .is-scrubbing, .is-resizing");

function pause() {
  const st = useEditor.getState();
  if (!st.followAI) return;
  if (!st.followPaused) st.set({ followPaused: true });
  window.clearTimeout(resume);
  resume = window.setTimeout(() => useEditor.getState().set({ followPaused: false }), PAUSE);
}

/** Bring `ids` into view: centered, at the current zoom unless they don't fit (then zoomed out to fit). */
function bringIntoView(ids: string[]) {
  const vr = viewportEl().getBoundingClientRect();
  const u = unionRect(
    ids
      .slice(0, 50)
      .map((id) => layerRect(id, vr))
      .filter((r): r is Rect => !!r),
  );
  if (!u) return;
  // What isn't covered (on a phone the chat is a sheet over the canvas).
  const { x, y, w, h } = visibleArea();
  const pad = isPhone() ? 16 : PAD;
  const inView = u.x >= x + pad / 2 && u.y >= y + pad / 2 && u.x + u.w <= x + w - pad / 2 && u.y + u.h <= y + h - pad / 2;
  if (inView) return;
  const { camera } = useEditor.getState();
  const fit = Math.min((w - pad * 2) / (u.w / camera.zoom), (h - pad * 2) / (u.h / camera.zoom));
  const zoom = Math.max(0.05, Math.min(camera.zoom, fit));
  // The world point at the union's center, then the camera that puts it at the view's center.
  const cx = (u.x + u.w / 2 - camera.x) / camera.zoom;
  const cy = (u.y + u.h / 2 - camera.y) / camera.zoom;
  animateCamera({ zoom, x: x + w / 2 - cx * zoom, y: y + h / 2 - cy * zoom });
}

function follow() {
  timer = undefined;
  const ids = [...new Set(pending)].filter((id) => getNode(doc, id));
  pending = [];
  const st = useEditor.getState();
  if (!ids.length || !st.followAI || st.followPaused || busy() || st.dialog) return;
  const frame = frameOf(doc, ids[0]);
  const page = frame ? pageOf(doc, frame) : undefined;
  if (page && page !== st.page) {
    // Switching pages may restore that page's camera: not the person's doing.
    switching = true;
    goToPage(page);
    switching = false;
  }
  // Let new or moved layers render before measuring them.
  requestAnimationFrame(() => requestAnimationFrame(() => bringIntoView(ids)));
}

/** Start following agent activity (for the editor's lifetime); returns a cleanup. */
export function installFollowAI() {
  return useEditor.subscribe((s, prev) => {
    if (s.camera !== prev.camera && !isOwnCamera(s.camera) && !switching) pause();
    if (s.followAI !== prev.followAI) {
      window.clearTimeout(resume);
      if (s.followPaused) useEditor.getState().set({ followPaused: false });
    }
    if (s.agentActivity === prev.agentActivity || !s.followAI) return;
    const fresh = s.agentActivity.filter((a) => !prev.agentActivity.includes(a));
    if (!fresh.length) return;
    pending.push(...fresh.flatMap((a) => a.ids));
    if (timer === undefined) timer = window.setTimeout(follow, BATCH);
  });
}
