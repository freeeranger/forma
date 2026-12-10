/** Editor commands behind shortcuts, menus and the clipboard. */
import {
  childrenOf, deleteNodes, frameInfo, framesOf, getNode, groupNodes, isFrame, moveFrame, moveNodes, parentOf,
  pasteHTML, serializeForClipboard, setAttributes, setStyles, styleOf, ungroupNode, updateFrame,
} from "@design/core";
import { doc, LOCAL, undoManager } from "./doc";
import { useEditor } from "./state";
import { isAbsoluteEl, layerRect, layoutAxis, unionRect, viewportEl } from "./canvas/geometry";
import { placeImage } from "./canvas/gestures";
import { elementFor, frameHosts } from "./canvas/renderer";
import { elementChildren, hasAttr, hitAtPoint, isContainer, topLevelOnly } from "./canvas/selection";

const state = () => useEditor.getState();
const selected = () => state().selection.filter((id) => getNode(doc, id));
const px = (n: number) => `${Math.round(n)}px`;

function run(fn: () => void) {
  try {
    fn();
    undoManager.stopCapturing();
  } catch (e) {
    state().notify((e as Error).message);
  }
}

/** Selected layers in document order, outermost only. */
function selectionInOrder(): string[] {
  const ids = topLevelOnly(selected());
  const parentOrder = (id: string) => {
    const p = parentOf(getNode(doc, id)!);
    const list = p ? childrenOf(getNode(doc, p)!)!.toArray() : framesOf(doc).toArray();
    return list.indexOf(id);
  };
  return ids.sort((a, b) => parentOrder(a) - parentOrder(b));
}

export function deleteSelection() {
  const ids = topLevelOnly(selected());
  if (!ids.length) return;
  const parent = parentOf(getNode(doc, ids[0])!);
  run(() => deleteNodes(doc, ids, LOCAL));
  state().select(parent && getNode(doc, parent) ? parent : null);
}

// ---------- clipboard ----------

export function copy(e: ClipboardEvent) {
  const ids = selectionInOrder();
  if (!ids.length) return;
  const html = serializeForClipboard(doc, ids);
  e.clipboardData?.setData("text/html", html);
  e.clipboardData?.setData("text/plain", html);
  e.preventDefault();
}

export function cut(e: ClipboardEvent) {
  copy(e);
  deleteSelection();
}

/** Where pasted / duplicated layers go relative to the selection. */
function pasteTarget(): { parentId: string; index?: number } | null {
  const sel = selectionInOrder();
  const last = sel[sel.length - 1];
  if (!last) return null;
  if (isFrame(getNode(doc, last))) return { parentId: last };
  const parent = parentOf(getNode(doc, last)!)!;
  return { parentId: parent, index: childrenOf(getNode(doc, parent)!)!.toArray().indexOf(last) + 1 };
}

const looksLikeHTML = (s: string) => /^\s*</.test(s);
const escapeHTML = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function paste(e: ClipboardEvent) {
  const data = e.clipboardData;
  if (!data) return;
  const file = [...data.files].find((f) => f.type.startsWith("image/"));
  e.preventDefault();
  if (file) return void insertImageFile(file, null);
  const html = data.getData("text/html") || data.getData("text/plain");
  if (!html.trim()) return;
  const content = looksLikeHTML(html) ? html : `<p style="font-size: 16px">${escapeHTML(html)}</p>`;
  run(() => {
    const { ids } = pasteHTML(doc, content, pasteTarget(), LOCAL);
    if (ids.length) state().select(ids);
  });
}

export function duplicate() {
  const ids = selectionInOrder();
  if (!ids.length) return;
  run(() => {
    const html = serializeForClipboard(doc, ids);
    const frames = ids.filter((id) => isFrame(getNode(doc, id)));
    let newIds: string[];
    if (frames.length === ids.length) newIds = pasteHTML(doc, html, null, LOCAL).ids;
    else {
      const last = ids[ids.length - 1];
      const parent = parentOf(getNode(doc, last)!)!;
      const index = childrenOf(getNode(doc, parent)!)!.toArray().indexOf(last) + 1;
      newIds = pasteHTML(doc, html, { parentId: parent, index }, LOCAL).ids;
    }
    state().select(newIds);
  });
}

// ---------- structure ----------

/** Wrap the selection in a container (Cmd+G), or in an auto layout container (autoLayout). */
export function group(autoLayout = false) {
  const ids = selectionInOrder().filter((id) => !isFrame(getNode(doc, id)));
  if (!ids.length) return;
  const parent = parentOf(getNode(doc, ids[0])!)!;
  const siblings = ids.filter((id) => parentOf(getNode(doc, id)!) === parent);
  if (siblings.length !== ids.length) return state().notify("Group layers that are in the same container.");
  const els = siblings.map((id) => elementFor(id)).filter((el): el is HTMLElement => !!el);
  const allAbsolute = els.length === siblings.length && els.every(isAbsoluteEl);

  run(() => {
    let wrapper: Record<string, string>;
    const childStyles: Record<string, Record<string, string | null>> = {};
    if (allAbsolute && !autoLayout) {
      const left = Math.min(...els.map((el) => el.offsetLeft));
      const top = Math.min(...els.map((el) => el.offsetTop));
      const right = Math.max(...els.map((el) => el.offsetLeft + el.offsetWidth));
      const bottom = Math.max(...els.map((el) => el.offsetTop + el.offsetHeight));
      wrapper = { position: "absolute", left: px(left), top: px(top), width: px(right - left), height: px(bottom - top) };
      els.forEach((el, i) => {
        childStyles[siblings[i]] = { left: px(el.offsetLeft - left), top: px(el.offsetTop - top), right: null, bottom: null };
      });
    } else {
      const pEl = elementFor(parent);
      const pcs = pEl ? getComputedStyle(pEl) : null;
      const parentFlex = !!pcs?.display.includes("flex");
      const direction = autoLayout ? guessDirection(els) : parentFlex ? pcs!.flexDirection : "column";
      const gap = parentFlex && pcs!.rowGap !== "normal" ? pcs!.rowGap : autoLayout ? "8px" : "0px";
      wrapper = { display: "flex", "flex-direction": direction, gap };
      if (parentFlex && pcs!.alignItems !== "normal") wrapper["align-items"] = pcs!.alignItems;
      if (allAbsolute) for (const id of siblings) childStyles[id] = { position: null, left: null, top: null, right: null, bottom: null };
    }
    const { ids: [w] } = groupNodes(doc, siblings, { name: autoLayout ? "Auto layout" : "Group", style: wrapper }, childStyles, LOCAL);
    state().select(w);
  });
}

function guessDirection(els: HTMLElement[]): string {
  if (els.length < 2) return "column";
  const rs = els.map((el) => el.getBoundingClientRect());
  const spreadX = Math.max(...rs.map((r) => r.left)) - Math.min(...rs.map((r) => r.left));
  const spreadY = Math.max(...rs.map((r) => r.top)) - Math.min(...rs.map((r) => r.top));
  return spreadX > spreadY ? "row" : "column";
}

export function ungroup() {
  const ids = topLevelOnly(selected()).filter((id) => !isFrame(getNode(doc, id)) && elementChildren(id).length);
  if (!ids.length) return;
  const all: string[] = [];
  run(() => {
    for (const id of ids) {
      const el = elementFor(id);
      const childStyles: Record<string, Record<string, string | null>> = {};
      if (el && isAbsoluteEl(el)) {
        for (const c of elementChildren(id)) {
          const cEl = elementFor(c);
          if (cEl && isAbsoluteEl(cEl)) {
            childStyles[c] = { left: px(el.offsetLeft + cEl.offsetLeft), top: px(el.offsetTop + cEl.offsetTop), right: null, bottom: null };
          }
        }
      }
      all.push(...ungroupNode(doc, id, childStyles, LOCAL).ids);
    }
  });
  state().select(all);
}

/** Shift+A: turn a container into auto layout, or wrap several layers in one. */
export function addAutoLayout() {
  const ids = selectionInOrder();
  if (ids.length === 1 && isContainer(ids[0])) {
    const el = elementFor(ids[0]);
    if (el && getComputedStyle(el).display.includes("flex")) return;
    const direction = guessDirection(elementChildren(ids[0]).map((c) => elementFor(c)).filter((e): e is HTMLElement => !!e));
    run(() => setStyles(doc, ids, { display: "flex", "flex-direction": direction, gap: "8px" }, LOCAL));
    return;
  }
  group(true);
}

/** Arrow keys: nudge free layers; reorder layers in auto layout. */
export function nudge(dx: number, dy: number) {
  const ids = topLevelOnly(selected());
  if (!ids.length) return;
  run(() => {
    doc.transact(() => {
      for (const id of ids) {
        const n = getNode(doc, id)!;
        if (isFrame(n)) {
          const f = frameInfo(doc, id);
          updateFrame(doc, id, { x: f.x + dx, y: f.y + dy }, LOCAL);
          continue;
        }
        const el = elementFor(id);
        if (!el) continue;
        if (isAbsoluteEl(el)) {
          const style = styleOf(n)!;
          const cs = getComputedStyle(el);
          const fromRight = style.has("right") && !style.has("left");
          const fromBottom = style.has("bottom") && !style.has("top");
          const styles: Record<string, string> = {};
          if (dx) styles[fromRight ? "right" : "left"] = px((parseFloat(fromRight ? cs.right : cs.left) || 0) + (fromRight ? -dx : dx));
          if (dy) styles[fromBottom ? "bottom" : "top"] = px((parseFloat(fromBottom ? cs.bottom : cs.top) || 0) + (fromBottom ? -dy : dy));
          setStyles(doc, [id], styles, LOCAL);
        } else {
          const parent = parentOf(n)!;
          const pEl = elementFor(parent);
          const axis = pEl ? layoutAxis(pEl) : "y";
          const step = axis === "x" ? Math.sign(dx) : Math.sign(dy || dx);
          if (step) reorderBy(id, step);
        }
      }
    }, LOCAL);
  });
}

/** Move a layer earlier/later among its siblings (also: bring forward / send backward). */
export function reorderBy(id: string, step: number) {
  const n = getNode(doc, id)!;
  if (isFrame(n)) {
    const frames = framesOf(doc).toArray();
    moveFrame(doc, id, Math.max(0, frames.indexOf(id) + step), LOCAL);
    return;
  }
  const parent = parentOf(n)!;
  const siblings = elementChildren(parent);
  const i = siblings.indexOf(id);
  const j = Math.max(0, Math.min(siblings.length - 1, i + step));
  if (i === j) return;
  const order = childrenOf(getNode(doc, parent)!)!.toArray();
  moveNodes(doc, [id], parent, order.indexOf(siblings[j]), LOCAL);
}

export function reorderSelection(step: number) {
  const ids = selectionInOrder();
  run(() => (step > 0 ? [...ids].reverse() : ids).forEach((id) => reorderBy(id, step)));
}

export function toggleAttr(ids: string[], attr: "hidden" | "data-locked") {
  if (!ids.length) return;
  const on = !ids.every((id) => hasAttr(id, attr));
  run(() => doc.transact(() => ids.forEach((id) => setAttributes(doc, id, { [attr]: on ? "" : null }, LOCAL)), LOCAL));
}

export function selectAll() {
  const sel = selected();
  if (!sel.length) return state().select(framesOf(doc).toArray());
  const parent = parentOf(getNode(doc, sel[0])!);
  state().select(parent ? elementChildren(parent) : framesOf(doc).toArray());
}

/** Enter: edit text, or select the children of a container. */
export function selectChildren() {
  const sel = selected();
  const kids = sel.flatMap((id) => elementChildren(id));
  if (kids.length) state().select(kids);
}

// ---------- camera ----------

export function zoomToRects(rects: { x: number; y: number; w: number; h: number }[], maxZoom = 1) {
  const vp = viewportEl();
  const { camera, setCamera } = state();
  const u = unionRect(rects);
  if (!u) return;
  // Viewport rects → world rect.
  const wx = (u.x - camera.x) / camera.zoom;
  const wy = (u.y - camera.y) / camera.zoom;
  const ww = u.w / camera.zoom;
  const wh = u.h / camera.zoom;
  const pad = 64;
  const zoom = Math.min(maxZoom, (vp.clientWidth - pad * 2) / ww, (vp.clientHeight - pad * 2) / wh);
  setCamera({ zoom, x: vp.clientWidth / 2 - (wx + ww / 2) * zoom, y: vp.clientHeight / 2 - (wy + wh / 2) * zoom });
}

export function zoomToFit() {
  const vr = viewportEl().getBoundingClientRect();
  const rects = framesOf(doc).toArray().map((id) => layerRect(id, vr)).filter((r): r is NonNullable<typeof r> => !!r);
  zoomToRects(rects.map((r) => ({ ...r, y: r.y - 24, h: r.h + 24 })));
}

export function zoomToSelection() {
  const vr = viewportEl().getBoundingClientRect();
  const rects = selected().map((id) => layerRect(id, vr)).filter((r): r is NonNullable<typeof r> => !!r);
  if (rects.length) zoomToRects(rects, 4);
}

export function zoomBy(factor: number) {
  const vp = viewportEl();
  const { camera, setCamera } = state();
  const zoom = Math.min(16, Math.max(0.02, camera.zoom * factor));
  const cx = vp.clientWidth / 2;
  const cy = vp.clientHeight / 2;
  setCamera({ zoom, x: cx - (cx - camera.x) * (zoom / camera.zoom), y: cy - (cy - camera.y) * (zoom / camera.zoom) });
}

// ---------- images ----------

export async function uploadImage(file: File): Promise<{ src: string; w: number; h: number }> {
  const res = await fetch("/assets", { method: "POST", headers: { "content-type": file.type }, body: file });
  if (!res.ok) throw new Error(await res.text());
  const { src } = (await res.json()) as { src: string };
  const url = new URL(src, location.origin + "/frames/").href;
  const size = await new Promise<{ w: number; h: number }>((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth || 400, h: img.naturalHeight || 300 });
    img.onerror = () => resolve({ w: 400, h: 300 });
    img.src = url;
  });
  return { src, ...size };
}

/** Upload an image file and place it at a screen point (or in the middle of the view). */
export async function insertImageFile(file: File, at: { x: number; y: number; hit: string | null } | null) {
  try {
    const { src, w, h } = await uploadImage(file);
    let point = at;
    if (!point) {
      // Into the selected container if there is one, else the middle of the view.
      const target = selected()[0];
      const vr = viewportEl().getBoundingClientRect();
      const r = target ? layerRect(target, vr) : null;
      const mid = { x: vr.left + vr.width / 2, y: vr.top + vr.height / 2 };
      point = r && target && isContainer(target)
        ? { x: vr.left + r.x + 8, y: vr.top + r.y + 8, hit: target }
        : { x: mid.x, y: mid.y, hit: hitAtPoint(mid.x, mid.y, frameHosts()) };
    }
    placeImage(src, { w, h }, point, point.hit, file.name.replace(/\.[^.]+$/, "").slice(0, 40) || "Image");
  } catch (e) {
    state().notify(`Couldn't add image: ${(e as Error).message}`);
  }
}
