/** Editor commands behind shortcuts, menus and the clipboard. */
import { constraintsOf, measure, placeStyles } from "../canvas/constraints";
import { writeGeometry } from "../state/styleTarget";
import {
  createComponent,
  detachInstance,
  frameOf,
  instanceMain,
  isDirectInstance,
  instanceRootOf,
  pageOf,
  resetInstance,
  addVariant,
  createComponentSet,
  isComponent,
  isComponentSet,
  variantsOf,
  childrenOf,
  deleteNodes,
  frameInfo,
  framesOf,
  getNode,
  groupNodes,
  isFrame,
  moveFrame,
  moveNodes,
  parentOf,
  pasteHTML,
  serializeForClipboard,
  setAttributes,
  setStyles,
  ungroupNode,
  updateFrame,
  exportCode,
  tokensCss,
  moveFramesToPage,
  isBoard,
} from "@forma/core";
import { apiUrl, framesBase } from "../lib/api";
import { doc, LOCAL, undoManager } from "../state/doc";
import { formatKeys } from "./keys";
import { currentFrames, goToPage } from "../state/page";
import { canEdit } from "../state/store";
import { useEditor } from "../state/store";
import { isAbsoluteEl, layerRect, layoutAxis, toScreenRect, unionRect, viewportEl } from "../canvas/geometry";
import { frameBox } from "../canvas/frameGeometry";
import { placeImage } from "../canvas/gestures";
import { elementFor } from "../canvas/renderer";
import { elementChildren, hasAttr, hitAtPoint, isContainer, topLevelOnly } from "../canvas/selection";
import { isShapeGroup, ungroupShapes } from "./shapes";
import { pasteInPlace, rememberCopy } from "./objects";

const state = () => useEditor.getState();
const selected = () => state().selection.filter((id) => getNode(doc, id));
const px = (n: number) => `${Math.round(n)}px`;

function run(fn: () => void) {
  if (!canEdit()) return state().notify("You can only view this file.");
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
  rememberCopy(html, ids);
  e.clipboardData?.setData("text/html", html);
  e.clipboardData?.setData("text/plain", html);
  e.preventDefault();
}

export function cut(e: ClipboardEvent) {
  copy(e);
  deleteSelection();
}

/** Copy from a menu (no clipboard event): the async clipboard API. */
export async function copySelection(andDelete = false) {
  const ids = selectionInOrder();
  if (!ids.length) return;
  const html = serializeForClipboard(doc, ids);
  rememberCopy(html, ids);
  try {
    if (typeof ClipboardItem !== "undefined") {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([html], { type: "text/plain" }),
        }),
      ]);
    } else await navigator.clipboard.writeText(html);
    if (andDelete) deleteSelection();
  } catch {
    state().notify(`Your browser blocked the clipboard. Use ${formatKeys(andDelete ? "Mod+X" : "Mod+C")} instead.`);
  }
}

/** Copy the selection as clean HTML with inline styles, for pasting into code. */
export async function copyAsCode() {
  const id = selectionInOrder()[0];
  if (!id) return;
  const { html, css } = exportCode(doc, id, "inline", tokensCss(doc));
  try {
    await navigator.clipboard.writeText(css ? `<style>\n${css}\n</style>\n${html}` : html);
    state().notify("Copied as HTML");
  } catch {
    state().notify("Your browser blocked the clipboard. The Code tab has the same HTML.");
  }
}

/** Where pasted / duplicated layers go relative to the selection. */
function pasteTarget(): { parentId: string; index?: number } | null {
  const sel = selectionInOrder();
  const last = sel[sel.length - 1];
  if (!last) return null;
  if (isBoard(getNode(doc, last))) return { parentId: last };
  const parent = parentOf(getNode(doc, last)!)!;
  return { parentId: parent, index: childrenOf(getNode(doc, parent)!)!.toArray().indexOf(last) + 1 };
}

const looksLikeHTML = (s: string) => /^\s*</.test(s);
const escapeHTML = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function pasteContent(html: string, file: File | null) {
  if (file) return void insertImageFile(file, null);
  if (!html.trim()) return;
  const content = looksLikeHTML(html) ? html : `<p style="font-size: 16px">${escapeHTML(html)}</p>`;
  run(() => {
    const { ids } = pasteHTML(doc, content, pasteTarget(), LOCAL, { page: state().page ?? undefined });
    if (ids.length) state().select(ids);
  });
}

/** Mod+Shift+V sets this: the paste event it brings pastes in place. */
let inPlace = 0;
export function expectPasteInPlace() {
  const mark = ++inPlace;
  // No paste event (the browser kept the key to itself): read the clipboard instead.
  setTimeout(() => {
    if (inPlace !== mark) return;
    inPlace = 0;
    void pasteInPlace();
  }, 60);
}

export async function paste(e: ClipboardEvent) {
  const data = e.clipboardData;
  if (!data) return;
  e.preventDefault();
  if (inPlace) {
    inPlace = 0;
    const html = data.getData("text/html") || data.getData("text/plain");
    if (looksLikeHTML(html)) return void pasteInPlace(html);
  }
  pasteContent(data.getData("text/html") || data.getData("text/plain"), [...data.files].find((f) => f.type.startsWith("image/")) ?? null);
}

/** Paste from a menu: reads the clipboard (the browser may ask for permission). */
export async function pasteFromClipboard() {
  try {
    if (navigator.clipboard.read) {
      for (const item of await navigator.clipboard.read()) {
        const image = item.types.find((t) => t.startsWith("image/"));
        if (image) return pasteContent("", new File([await item.getType(image)], "Pasted image", { type: image }));
        const type = item.types.includes("text/html") ? "text/html" : item.types.includes("text/plain") ? "text/plain" : null;
        if (type) return pasteContent(await (await item.getType(type)).text(), null);
      }
      return;
    }
    pasteContent(await navigator.clipboard.readText(), null);
  } catch {
    state().notify(`Your browser blocked reading the clipboard. Use ${formatKeys("Mod+V")} instead.`);
  }
}

/** Where a layer is, for repeating a duplicate's step: a frame's x/y, a free layer's left/top (CSS px). */
function placeOf(id: string): { x: number; y: number } | null {
  const n = getNode(doc, id);
  if (!n) return null;
  if (isFrame(n)) {
    const f = frameInfo(doc, id);
    return { x: f.x, y: f.y };
  }
  const el = elementFor(id);
  if (!el || !isAbsoluteEl(el)) return null;
  const m = measure(id);
  return m ? { x: m.box.x, y: m.box.y } : null;
}

/** Move layers by (dx, dy) CSS px in their own terms (frames by x/y, free layers by their constraints). */
function shiftBy(ids: string[], dx: number, dy: number) {
  for (const id of ids) {
    const n = getNode(doc, id);
    if (!n) continue;
    if (isFrame(n)) {
      const f = frameInfo(doc, id);
      updateFrame(doc, id, { x: f.x + dx, y: f.y + dy }, LOCAL);
      continue;
    }
    const m = measure(id);
    const el = elementFor(id);
    if (m && el && isAbsoluteEl(el))
      writeGeometry([id], placeStyles(constraintsOf(id), { ...m.box, x: m.box.x + dx, y: m.box.y + dy }, m.parent, false));
  }
}

/** Copies of layers right after them (frames: on this page), selected; null target = place frames as pasted. */
function pasteCopies(ids: string[]): string[] {
  const html = serializeForClipboard(doc, ids);
  if (ids.every((id) => isFrame(getNode(doc, id)))) return pasteHTML(doc, html, null, LOCAL, { page: state().page ?? undefined }).ids;
  const last = ids[ids.length - 1];
  const parent = parentOf(getNode(doc, last)!)!;
  const index = childrenOf(getNode(doc, parent)!)!.toArray().indexOf(last) + 1;
  return pasteHTML(doc, html, { parentId: parent, index }, LOCAL).ids;
}

/**
 * The last duplicate, for smart duplicate: duplicate, move the copy, duplicate again, and the
 * next copy goes the same step further (a row of evenly spaced copies in a few keystrokes).
 */
let lastDuplicate: { originals: string[]; copies: string[] } | null = null;

export function duplicate() {
  const ids = selectionInOrder();
  if (!ids.length) return;
  run(() => {
    // Duplicating the copies just made: repeat the step between them and their originals.
    const again = lastDuplicate && sameList(ids, lastDuplicate.copies) ? lastDuplicate : null;
    const step = again ? stepBetween(again.originals, again.copies) : null;
    const newIds = pasteCopies(ids);
    if (step && newIds.length === ids.length) {
      // (After the paste's transaction: the copies are drawn now, so they can be measured.)
      doc.transact(() => {
        // Frames land after the page's frames: put them at the copy's place first, then a step on.
        ids.forEach((id, i) => {
          const n = getNode(doc, newIds[i]);
          if (n && isFrame(n)) {
            const f = frameInfo(doc, id);
            updateFrame(doc, newIds[i], { x: f.x, y: f.y }, LOCAL);
          }
        });
        shiftBy(newIds, step.dx, step.dy);
      }, LOCAL);
    }
    lastDuplicate = { originals: ids, copies: newIds };
    state().select(newIds);
  });
}

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** How far the first copy sits from its original (null: not free to move, or not moved). */
function stepBetween(originals: string[], copies: string[]): { dx: number; dy: number } | null {
  const a = originals[0] ? placeOf(originals[0]) : null;
  const b = copies[0] ? placeOf(copies[0]) : null;
  if (!a || !b) return null;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return dx || dy ? { dx, dy } : null;
}

/** Copies of layers exactly where they are (Alt+drag moves these, the originals stay). */
export function duplicateInPlace(ids: string[]): string[] {
  let copies: string[] = [];
  doc.transact(() => {
    copies = pasteCopies(ids);
    ids.forEach((id, i) => {
      const n = getNode(doc, copies[i]);
      if (n && isFrame(n)) {
        const f = frameInfo(doc, id);
        updateFrame(doc, copies[i], { x: f.x, y: f.y }, LOCAL);
      }
    });
  }, LOCAL);
  lastDuplicate = { originals: ids, copies };
  return copies;
}

// ---------- structure ----------

/** Wrap the selection in a container (Cmd+G), an auto layout container (autoLayout) or a frame that clips (Mod+Alt+G). */
export function group(autoLayout = false, asFrame = false) {
  const ids = selectionInOrder().filter((id) => !isFrame(getNode(doc, id)));
  if (!ids.length) {
    if (asFrame && selected().length) state().notify("Frames sit on the canvas: select layers inside a frame to frame them.");
    return;
  }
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
    // A frame clips what's in it, and places free layers inside itself.
    if (asFrame) {
      wrapper.overflow = "hidden";
      if (!wrapper.position) wrapper.position = "relative";
    }
    const {
      ids: [w],
    } = groupNodes(doc, siblings, { name: asFrame ? "Frame" : autoLayout ? "Auto layout" : "Group", style: wrapper }, childStyles, LOCAL);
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
      // Boolean and mask groups: their shapes go back as they are (the result and the clip go).
      if (isShapeGroup(id)) {
        all.push(...ungroupShapes([id]));
        continue;
      }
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
    const direction = guessDirection(
      elementChildren(ids[0])
        .map((c) => elementFor(c))
        .filter((e): e is HTMLElement => !!e),
    );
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
          const m = measure(id);
          if (m) writeGeometry([id], placeStyles(constraintsOf(id), { ...m.box, x: m.box.x + dx, y: m.box.y + dy }, m.parent, false));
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
    // Frames reorder among the frames on this page.
    const frames = currentFrames();
    const j = Math.max(0, Math.min(frames.length - 1, frames.indexOf(id) + step));
    if (frames[j] !== id) moveFrame(doc, id, framesOf(doc).toArray().indexOf(frames[j]), LOCAL);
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
  run(() =>
    (step > 0 ? [...ids].reverse() : ids).forEach((id) => {
      reorderBy(id, step);
    }),
  );
}

/** Bring to front / send to back: as far as the layer can go among its siblings. */
export const reorderToEnd = (front: boolean) => reorderSelection(front ? 1e6 : -1e6);

/** Move the selected frames to another page (and follow them there). */
export function moveSelectionToPage(pageId: string) {
  const frames = topLevelOnly(selected()).filter((id) => isFrame(getNode(doc, id)));
  if (!frames.length) return;
  run(() => moveFramesToPage(doc, frames, pageId, LOCAL));
  goToPage(pageId, { select: frames });
}

/** Rename the selected layer in the Layers panel. */
/** F2: rename the layer in the Layers panel; several layers at once in the batch rename dialog. */
export function renameSelection() {
  const ids = selected();
  if (!ids.length || !canEdit()) return;
  if (ids.length > 1) return state().set({ dialog: "rename" });
  state().set({ leftTab: "layers", renaming: ids[0], panels: { ...state().panels, left: true } });
}

export function toggleAttr(ids: string[], attr: "hidden" | "data-locked") {
  if (!ids.length) return;
  const on = !ids.every((id) => hasAttr(id, attr));
  run(() =>
    doc.transact(
      () =>
        ids.forEach((id) => {
          setAttributes(doc, id, { [attr]: on ? "" : null }, LOCAL);
        }),
      LOCAL,
    ),
  );
}

export function selectAll() {
  const sel = selected();
  if (!sel.length) return state().select(currentFrames());
  const parent = parentOf(getNode(doc, sel[0])!);
  state().select(parent ? elementChildren(parent) : currentFrames());
}

/** Tab / Shift+Tab: select the next or previous layer at the same level (wrapping around). */
export function selectSibling(step: number) {
  const id = selected()[0];
  if (!id) return;
  const n = getNode(doc, id)!;
  const parent = isFrame(n) ? null : parentOf(n);
  const list = parent ? elementChildren(parent) : currentFrames();
  const i = list.indexOf(id);
  if (i < 0 || list.length < 2) return;
  const next = list[(i + step + list.length) % list.length];
  state().select(next);
  requestAnimationFrame(() => revealSelection());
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
  // From the frames' index: frames out of view may not be drawn, and measuring them would draw them.
  const rects = currentFrames()
    .map((id) => frameBox(id))
    .filter((r): r is NonNullable<typeof r> => !!r)
    .map(toScreenRect);
  zoomToRects(rects.map((r) => ({ ...r, y: r.y - 24, h: r.h + 24 })));
}

export function zoomToSelection() {
  const vr = viewportEl().getBoundingClientRect();
  const rects = selected()
    .map((id) => layerRect(id, vr))
    .filter((r): r is NonNullable<typeof r> => !!r);
  if (rects.length) zoomToRects(rects, 4);
}

/** Pan (without zooming) so the selection is in view, if it isn't already. */
export function revealSelection() {
  const vp = viewportEl();
  const vr = vp.getBoundingClientRect();
  const u = unionRect(
    selected()
      .map((id) => layerRect(id, vr))
      .filter((r): r is NonNullable<typeof r> => !!r),
  );
  if (!u) return;
  const pad = 40;
  if (u.x >= pad && u.y >= pad && u.x + u.w <= vr.width - pad && u.y + u.h <= vr.height - pad) return;
  const { camera, setCamera } = state();
  setCamera({ ...camera, x: camera.x + vr.width / 2 - (u.x + u.w / 2), y: camera.y + vr.height / 2 - (u.y + u.h / 2) });
}

export function zoomBy(factor: number) {
  zoomTo(state().camera.zoom * factor);
}

/** Zoom to this level around the middle of the view (the zoom menu's slider, Shift+0). */
export function zoomTo(level: number) {
  const vp = viewportEl();
  const { camera, setCamera } = state();
  const zoom = Math.min(16, Math.max(0.02, level));
  const cx = vp.clientWidth / 2;
  const cy = vp.clientHeight / 2;
  setCamera({ zoom, x: cx - (cx - camera.x) * (zoom / camera.zoom), y: cy - (cy - camera.y) * (zoom / camera.zoom) });
}

// ---------- images ----------

export async function uploadImage(file: File): Promise<{ src: string; w: number; h: number }> {
  const res = await fetch(apiUrl("/assets"), { method: "POST", headers: { "content-type": file.type }, body: file });
  if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? res.statusText);
  const { src } = (await res.json()) as { src: string };
  const url = new URL(src, framesBase()).href;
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
      point =
        r && target && isContainer(target)
          ? { x: vr.left + r.x + 8, y: vr.top + r.y + 8, hit: target }
          : { x: mid.x, y: mid.y, hit: hitAtPoint(mid.x, mid.y) };
    }
    placeImage(src, { w, h }, point, point.hit, file.name.replace(/\.[^.]+$/, "").slice(0, 40) || "Image");
  } catch (e) {
    state().notify(`Couldn't add image: ${(e as Error).message}`);
  }
}

// ---------- components ----------

/** Ctrl+Alt+K: make the selected layer a main component. */
export function createComponentFromSelection() {
  const ids = topLevelOnly(selected());
  if (ids.length !== 1) return state().notify("Select one layer to make a component.");
  run(() => createComponent(doc, ids[0], LOCAL));
}

/** Ctrl+Alt+B: detach the selected instances. */
export function detachSelection() {
  const ids = selected()
    .map((id) => (instanceMain(doc, id) !== undefined ? id : instanceRootOf(doc, id)))
    .filter((id): id is string => !!id);
  if (!ids.length) return state().notify("Select an instance to detach.");
  run(() =>
    doc.transact(
      () =>
        [...new Set(ids)].forEach((id) => {
          detachInstance(doc, id, LOCAL);
        }),
      LOCAL,
    ),
  );
}

export function resetSelection() {
  const ids = selected().filter((id) => instanceMain(doc, id) !== undefined && isDirectInstance(doc, id));
  run(() =>
    doc.transact(
      () =>
        ids.forEach((id) => {
          resetInstance(doc, id, LOCAL);
        }),
      LOCAL,
    ),
  );
}

/** The main "Add variant" copies: the selected main, or a selected set's last variant. */
export function variantSource(): string | undefined {
  const id = selected().length === 1 ? selected()[0] : undefined;
  if (!id) return undefined;
  if (isComponent(doc, id)) return id;
  return isComponentSet(doc, id) ? variantsOf(doc, id).at(-1) : undefined;
}

/** Copy the selected main as a new variant (making a set around it first), select it and go to its value. */
export function addVariantToSelection() {
  const main = variantSource();
  if (!main) return state().notify("Select a main component to add a variant.");
  run(() => {
    const {
      ids: [v],
      warnings,
    } = addVariant(doc, main, LOCAL);
    state().select(v);
    if (warnings[0]) state().notify(warnings[0]);
    // The new variant's first value is a placeholder ("Variant 2"): put the cursor there.
    setTimeout(() => document.querySelector<HTMLInputElement>(".variant-value input:not([aria-hidden])")?.select(), 50);
  });
}

/** Combine the selected layers into one component set (each becomes a variant). */
export function combineAsVariants() {
  const ids = selectionInOrder();
  if (ids.length < 2) return state().notify("Select two or more layers to combine as variants.");
  run(() => {
    const r = createComponentSet(doc, ids, LOCAL);
    state().select(r.set);
    if (r.warnings[0]) state().notify(r.warnings[0]);
  });
}

/** Select a main component, switching pages if needed. */
export function goToMain(mainId: string) {
  const frame = frameOf(doc, mainId);
  const page = frame ? pageOf(doc, frame) : undefined;
  if (page) goToPage(page, { select: [mainId] });
  else state().select(mainId);
  requestAnimationFrame(() => zoomToSelection());
}
