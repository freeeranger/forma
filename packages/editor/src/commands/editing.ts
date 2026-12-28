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
  layerName,
} from "@forma/core";
import { promptDialog } from "../dialogs/ask";
import { apiUrl, framesBase } from "../lib/api";
import { doc, LOCAL, undoManager } from "../state/doc";
import { formatKeys } from "./keys";
import { currentFrames, goToPage } from "../state/page";
import { type Camera, type Rect, canEdit } from "../state/store";
import { useEditor } from "../state/store";
import {
  intersects,
  isAbsoluteEl,
  layerRect,
  layoutAxis,
  overlap,
  toScreenRect,
  toWorldRect,
  unionRect,
  viewportEl,
} from "../canvas/geometry";
import { frameBox } from "../canvas/frameGeometry";
import { animateCamera, cameraGoal } from "../canvas/camera";
import { visibleArea } from "../canvas/insets";
import { MIN_ZOOM } from "../canvas/wheel";
import { isPhone } from "../lib/phone";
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
    state().notify(
      isPhone() ? "Couldn't copy it." : `Your browser blocked the clipboard. Use ${formatKeys(andDelete ? "Mod+X" : "Mod+C")} instead.`,
    );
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
  // A free layer has no parent: next to it is the canvas.
  const parent = parentOf(getNode(doc, last)!);
  if (!parent) return null;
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
    state().notify(
      isPhone()
        ? "Forma can't read the clipboard here."
        : `Your browser blocked reading the clipboard. Use ${formatKeys("Mod+V")} instead.`,
    );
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
  if (isPhone()) return void renameOnPhone(ids[0]);
  state().set({ leftTab: "layers", renaming: ids[0], panels: { ...state().panels, left: true } });
}

/** There's no row to type in beside the canvas: it asks. */
async function renameOnPhone(id: string) {
  const was = layerName(doc, id);
  const name = await promptDialog({ title: "Rename layer", label: "Name", value: was, confirm: "Rename" });
  if (name === null || name === was || !getNode(doc, id)) return;
  run(() => {
    if (isBoard(getNode(doc, id))) updateFrame(doc, id, { name: name || "Frame" }, LOCAL);
    else setAttributes(doc, id, { "data-name": name || null }, LOCAL);
  });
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

export function zoomToRects(rects: { x: number; y: number; w: number; h: number }[], maxZoom = 1, glide = false) {
  const { camera, setCamera } = state();
  const u = unionRect(rects);
  if (!u) return;
  // Viewport rects → world rect.
  const wx = (u.x - camera.x) / camera.zoom;
  const wy = (u.y - camera.y) / camera.zoom;
  const ww = u.w / camera.zoom;
  const wh = u.h / camera.zoom;
  // Around the middle of what isn't covered, closer to the edges on a phone's small screen.
  const area = visibleArea();
  const pad = isPhone() ? 20 : 64;
  const zoom = Math.max(MIN_ZOOM, Math.min(maxZoom, (area.w - pad * 2) / ww, (area.h - pad * 2) / wh));
  const to = { zoom, x: area.x + area.w / 2 - (wx + ww / 2) * zoom, y: area.y + area.h / 2 - (wy + wh / 2) * zoom };
  if (glide) animateCamera(to);
  else setCamera(to);
}

/** A frame with its name above it, filling the view: how a phone shows a design, one frame at a time. */
export function zoomToFrame(id: string, glide = false) {
  const box = frameBox(id);
  if (!box) return;
  const r = toScreenRect(box);
  zoomToRects([{ ...r, y: r.y - 24, h: r.h + 24 }], 2, glide);
}

/** The frame the view is on: the selection's, or the one in (or nearest to) the middle. */
export function frameInView(): string | undefined {
  const s = selected()[0];
  const own = s && frameOf(doc, s);
  if (own) return own;
  const a = visibleArea();
  const [cx, cy] = [a.x + a.w / 2, a.y + a.h / 2];
  let best: { id: string; far: number } | undefined;
  for (const id of currentFrames()) {
    const box = frameBox(id);
    if (!box) continue;
    const r = toScreenRect(box);
    const far = Math.hypot(Math.max(r.x - cx, 0, cx - r.x - r.w), Math.max(r.y - cy, 0, cy - r.y - r.h));
    if (!best || far < best.far) best = { id, far };
  }
  return best?.id;
}

/** Bring a layer into view at a size where it can be seen and worked on; a frame, all of it. */
export function showLayer(id: string) {
  if (isBoard(getNode(doc, id))) return zoomToFrame(id, true);
  const r = layerRect(id, viewportEl().getBoundingClientRect());
  if (!r) return;
  const { zoom } = state().camera;
  zoomToRects([r], Math.max(1, Math.min(zoom, 2)), true);
}

/** On a phone: the text being edited in the middle of what the keyboard leaves, large enough to read. */
export function showEditing(id: string) {
  const el = elementFor(id);
  const r = layerRect(id, viewportEl().getBoundingClientRect());
  if (!el || !r) return;
  const { camera } = state();
  const a = visibleArea();
  const pad = 20;
  const size = Number.parseFloat(getComputedStyle(el).fontSize) || 16;
  const [x, y, w, h] = [(r.x - camera.x) / camera.zoom, (r.y - camera.y) / camera.zoom, r.w / camera.zoom, r.h / camera.zoom];
  const zoom = Math.max(camera.zoom, 11 / size, Math.min(16 / size, (a.w - pad * 2) / w));
  // Longer than the screen: from where it starts.
  const cx = w * zoom <= a.w - pad * 2 ? a.x + a.w / 2 - (x + w / 2) * zoom : a.x + pad - x * zoom;
  const cy = h * zoom <= a.h - pad * 2 ? a.y + a.h / 2 - (y + h / 2) * zoom : a.y + pad - y * zoom;
  animateCamera({ zoom, x: cx, y: cy });
}

/**
 * A page's first view. On a phone frames side by side would be too small to tell apart, so it shows the one
 * that suits the screen best: the first narrow one, or the first.
 */
export function showPage() {
  const frames = currentFrames();
  if (!isPhone() || frames.length < 2) return zoomToFit();
  const width = (id: string) => frameBox(id)?.w ?? Number.POSITIVE_INFINITY;
  zoomToFrame(frames.find((id) => width(id) <= 500) ?? frames[0]);
}

export function zoomToFit(glide = false) {
  // From the frames' index: frames out of view may not be drawn, and measuring them would draw them.
  const rects = currentFrames()
    .map((id) => frameBox(id))
    .filter((r): r is NonNullable<typeof r> => !!r)
    .map(toScreenRect);
  zoomToRects(
    rects.map((r) => ({ ...r, y: r.y - 24, h: r.h + 24 })),
    1,
    glide,
  );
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
  const vr = viewportEl().getBoundingClientRect();
  const u = unionRect(
    selected()
      .map((id) => layerRect(id, vr))
      .filter((r): r is NonNullable<typeof r> => !!r),
  );
  if (!u) return;
  const pad = isPhone() ? 12 : 40;
  const a = visibleArea();
  const right = a.x + a.w;
  const bottom = a.y + a.h;
  if (u.x >= a.x + pad && u.y >= a.y + pad && u.x + u.w <= right - pad && u.y + u.h <= bottom - pad) return;
  const { camera, setCamera } = state();
  const to = { ...camera, x: camera.x + a.x + a.w / 2 - (u.x + u.w / 2), y: camera.y + a.y + a.h / 2 - (u.y + u.h / 2) };
  if (!isPhone()) return setCamera(to);
  // A finger has just picked it there: move the view only as far as it takes to see the layer (its top, if it's tall).
  const shift = (from: number, size: number, start: number, end: number) => {
    if (from >= start + pad && from + size <= end - pad) return 0;
    if (size > end - start - pad * 2) return from > end - 80 || from + size < start + 80 ? start + pad - from : 0;
    return from < start + pad ? start + pad - from : end - pad - (from + size);
  };
  const dx = shift(u.x, u.w, a.x, right);
  const dy = shift(u.y, u.h, a.y, bottom);
  if (dx || dy) animateCamera({ ...camera, x: camera.x + dx, y: camera.y + dy }, 300);
}

/** What was in view when a sheet opened over the canvas, and where the view went to keep it there. */
export type Room = { frame: string; seen: Rect; from: Camera; to: Camera };

/**
 * On a phone: a sheet has opened over the canvas. The frame you were looking at moves out from under it, as far as
 * there's room for it. `small`: the keyboard is up too, so what you were looking at (or picked) also gets smaller, to
 * half at most. Again when the sheet's height changes, with the `room` made before: it starts from the view there
 * was at first, unless that has been moved since.
 */
export function makeRoom(room: Room | null, small: boolean): Room | null {
  const now = cameraGoal();
  const before = room && now === room.to ? room : null;
  const from = before?.from ?? now;
  const frame = before?.frame ?? frameInView();
  const box = frame && frameBox(frame);
  if (!frame || !box) return before;
  const vp = viewportEl();
  const world = (r: Rect, c: Camera): Rect => ({ x: (r.x - c.x) / c.zoom, y: (r.y - c.y) / c.zoom, w: r.w / c.zoom, h: r.h / c.zoom });
  const seen = before?.seen ?? overlap(box, world({ x: 0, y: 0, w: vp.clientWidth, h: vp.clientHeight }, from)) ?? box;

  const a = visibleArea();
  const pad = 12;
  let label = 24;
  let what = small ? seen : box;
  if (small) {
    const vr = vp.getBoundingClientRect();
    const picked = unionRect(selected().flatMap((id) => layerRect(id, vr) ?? []));
    const layer = picked && overlap(toWorldRect(picked), seen);
    if (layer && selected()[0] !== frame) {
      what = layer;
      label = 0;
    }
  }
  const fit = Math.min((a.w - pad * 2) / (what.w * from.zoom), (a.h - pad * 2 - label) / (what.h * from.zoom), 1);
  const zoom = small ? from.zoom * Math.max(0.5, fit) : from.zoom;
  // Along each way as far as it takes, from where it would be if the middle stayed. What's too long shows its start
  // when it had to get smaller, and else stays where it is.
  const place = (at: number, size: number, offset: number, start: number, end: number) => {
    const p = zoom === from.zoom ? at * zoom + offset : (start + end - size * zoom) / 2;
    const long = size * zoom > end - start;
    const put = long ? (zoom === from.zoom ? p : start) : Math.min(Math.max(p, start), end - size * zoom);
    return put - at * zoom;
  };
  const to = {
    zoom,
    x: place(what.x, what.w, from.x, a.x + pad, a.x + a.w - pad),
    y: place(what.y, what.h, from.y, a.y + pad + label, a.y + a.h - pad),
  };
  const same = (b: Camera) => Math.abs(to.x - b.x) < 0.5 && Math.abs(to.y - b.y) < 0.5 && to.zoom === b.zoom;
  if (same(now)) return { frame, seen, from, to: now };
  const goal = same(from) ? from : to;
  animateCamera(goal, 300);
  return { frame, seen, from, to: goal };
}

/** The sheet is gone: the view goes back, unless it has been moved since. */
export function leaveRoom({ from, to }: Room) {
  if (from !== to && cameraGoal() === to) animateCamera(from, 300);
}

/** The phone was turned: what could be seen of the frames in `before`, the area there was, is in the middle again. */
export function recenter(before: Rect) {
  const seen = currentFrames()
    .map((id) => frameBox(id))
    .filter((r): r is NonNullable<typeof r> => !!r)
    .map(toScreenRect)
    .filter((r) => intersects(r, before))
    .map((r) => {
      const x = Math.max(r.x, before.x);
      const y = Math.max(r.y, before.y);
      return { x, y, w: Math.min(r.x + r.w, before.x + before.w) - x, h: Math.min(r.y + r.h, before.y + before.h) - y };
    });
  const from = unionRect(seen) ?? before;
  const a = visibleArea();
  const { camera, setCamera } = state();
  setCamera({ ...camera, x: camera.x + a.x + a.w / 2 - (from.x + from.w / 2), y: camera.y + a.y + a.h / 2 - (from.y + from.h / 2) });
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
