/** What the right-click menu offers: for the selection (canvas or Layers panel), for empty canvas, and for pages. */
import { PenTool } from "@/ui/icons";
import { canEditPoints, startVectorEdit } from "../canvas/vector";
import { isVector } from "../canvas/selection";
import { AlignStartVertical, ArrowRightLeft, FileText, Layers, MessageSquarePlus, Pencil, Play, Trash2 } from "@/ui/icons";
import { frameInfo, frameOf, getNode, isBoard, isFrame, layerName, listPages } from "@forma/core";
import { ClipboardPaste, Copy, ImageUp, SelectMatching, SquaresUnite } from "@/ui/icons";
import type { BoolOp } from "@forma/core";
import { setBooleanPreview } from "../canvas/shapeBuilder";
import { ALIGN_ACTIONS, BOOL_ACTIONS, item as anyItem, preview, togglePanels } from "./actions";
import { moveSelectionToPage, zoomToFit } from "./editing";
import { doc } from "../state/doc";
import { chainOf, hasAttr } from "../canvas/selection";
import { canEdit, rightShown, useEditor } from "../state/store";
import { tidy, type MenuEntry, type MenuItem } from "../ui/Menu";
import { clientToViewport, toWorld } from "../canvas/geometry";
import { isPhone } from "../lib/phone";
import { shareImage } from "./shareImage";

const st = () => useEditor.getState();
/** Right-click menus list only what applies. */
const item = (id: string, over: Parameters<typeof anyItem>[1] = {}) => anyItem(id, over, true);

/** Start a comment pinned at a screen point (on the frame under it, if any). */
function commentAt(client: { x: number; y: number }, hit: string | null) {
  const p = clientToViewport(client.x, client.y);
  const w = toWorld(p.x, p.y);
  const frame = hit ? (frameOf(doc, hit) ?? null) : null;
  const spot = frame
    ? { frame, target: hit !== frame ? hit : null, x: w.x - frameInfo(doc, frame).x, y: w.y - frameInfo(doc, frame).y }
    : { frame: null, target: null, x: w.x, y: w.y };
  st().set({ draftComment: spot, activeComment: null });
}

/**
 * Align and distribute as a submenu, each disabled when it can't apply. The right-click
 * menu leaves it out when none can (`always` keeps it, for the main menu).
 */
/** Copy as: HTML, PNG, SVG, and the layer's properties. */
export function copySubmenu(): MenuItem {
  return {
    label: "Copy as",
    icon: Copy,
    submenu: tidy([item("edit.copyCode"), item("edit.copyPNG"), item("edit.copySVG"), "separator", item("edit.copyProperties")]),
  };
}

/** Paste in place, over the selection, or properties only. */
export function pasteSubmenu(): MenuItem {
  return {
    label: "Paste as",
    icon: ClipboardPaste,
    submenu: tidy([item("edit.pasteInPlace"), item("edit.pasteReplace"), item("edit.pasteProperties")]),
  };
}

/** Select layers like the selection: all alike, or by fill, stroke, font or component. */
export function selectMatchingSubmenu(): MenuItem {
  return {
    label: "Select matching",
    icon: SelectMatching,
    submenu: tidy([
      item("edit.selectMatching", { label: "Matching layers" }),
      "separator",
      item("edit.selectSameFill", { label: "Same fill" }),
      item("edit.selectSameStroke", { label: "Same stroke" }),
      item("edit.selectSameFont", { label: "Same font" }),
      item("edit.selectSameInstance", { label: "Same component" }),
    ]),
  };
}

export function alignSubmenu(always = false): MenuItem | null {
  const entries = ALIGN_ACTIONS.map((id) => anyItem(id));
  if (!canEdit() || (!always && !entries.some((e) => e && !e.disabled))) return null;
  return {
    label: "Align",
    icon: AlignStartVertical,
    submenu: tidy([...entries.slice(0, 3), "separator", ...entries.slice(3, 6), "separator", ...entries.slice(6)]),
  };
}

/**
 * Boolean operations as a submenu (Figma's "Boolean groups"). The right-click menu leaves it
 * out when none can apply.
 */
export function booleanSubmenu(always = false): MenuItem | null {
  const entries = BOOL_ACTIONS.map((id) => anyItem(id, { onHighlight: (on) => setBooleanPreview(on ? (id.slice(6) as BoolOp) : null) }));
  if (!canEdit() || (!always && !entries.some((e) => e && !e.disabled))) return null;
  return { label: "Boolean", icon: SquaresUnite, submenu: tidy(entries) };
}

/** Shape operations on the selection, in both menus. */
export const shapeItems = (pick: (id: string) => MenuEntry | null | false) => [
  pick("shape.flatten"),
  pick("shape.outlineStroke"),
  pick("shape.outlineText"),
  pick("shape.divide"),
  pick("tool.shapeBuilder"),
  pick("shape.mask"),
  pick("shape.releaseMask"),
];

/** The selection's menu on a phone (a long press, or ⋯ in its sheet): what small edits need, one level deep. */
function phoneSelectionMenu(opts: { at?: { x: number; y: number }; hit?: string | null }): MenuEntry[] {
  const ids = st().selection.filter((id) => getNode(doc, id));
  const all = (attr: string) => ids.length > 0 && ids.every((id) => hasAttr(id, attr));
  const frame = ids.length === 1 && isBoard(getNode(doc, ids[0]));
  return tidy([
    opts.at && st().features.chat && item("view.chat", { label: "Ask AI about this…" }),
    item("ai.variations"),
    opts.at && canEdit() && { label: "Comment here", icon: MessageSquarePlus, run: () => commentAt(opts.at!, opts.hit ?? null) },
    "separator",
    item("edit.copy"),
    item("edit.paste"),
    item("edit.duplicate"),
    item("edit.rename"),
    "separator",
    !frame && item("arrange.front"),
    !frame && item("arrange.back"),
    item("arrange.hide", { label: all("hidden") ? "Show" : "Hide" }),
    item("arrange.lock", { label: all("data-locked") ? "Unlock" : "Lock" }),
    item("component.main"),
    "separator",
    frame && { label: "Preview", icon: Play, run: preview },
    { label: "Share as image…", icon: ImageUp, run: () => void shareImage(ids) },
    "separator",
    item("edit.delete", { danger: true }),
  ]);
}

/** What the selection's menu is about, on a phone. */
export function selectionName(): string {
  const ids = st().selection.filter((id) => getNode(doc, id));
  return ids.length === 1 ? layerName(doc, ids[0]) : `${ids.length} layers`;
}

/** The menu for the current selection. `at` and `hit` are given for the canvas (layer under the pointer). */
export function selectionMenu(opts: { at?: { x: number; y: number }; hit?: string | null } = {}): MenuEntry[] {
  if (isPhone()) return phoneSelectionMenu(opts);
  const ids = st().selection.filter((id) => getNode(doc, id));
  const all = (attr: string) => ids.length > 0 && ids.every((id) => hasAttr(id, attr));
  const frames = ids.filter((id) => isFrame(getNode(doc, id)));
  const onlyFrames = frames.length > 0 && frames.length === ids.length;
  const pages = listPages(doc).filter((p) => p.id !== st().page);
  // "Select layer": everything under the pointer, from the frame down.
  const stack = opts.hit ? chainOf(opts.hit) : [];

  return tidy([
    // The AI first: with layers selected, the chat's message box is already about them.
    st().features.chat && item("view.chat", { label: ids.length > 1 ? `Ask AI about these ${ids.length} layers…` : "Ask AI about this…" }),
    item("ai.variations"),
    "separator",
    item("edit.copy"),
    item("edit.cut"),
    item("edit.paste", { label: "Paste here" }),
    copySubmenu(),
    pasteSubmenu(),
    item("edit.duplicate"),
    item("edit.delete", { danger: true }),
    "separator",
    stack.length > 1 && {
      label: "Select layer",
      icon: Layers,
      submenu: [...stack].reverse().map((id) => ({
        label: layerName(doc, id),
        checked: ids.length === 1 && ids[0] === id,
        run: () => st().select(id),
      })),
    },
    ids.length === 1 &&
      canEditPoints(ids[0]) &&
      canEdit() && {
        label: "Edit points",
        icon: PenTool,
        keys: isVector(ids[0]) ? "Enter" : undefined,
        run: () => void startVectorEdit(ids[0]),
      },
    selectMatchingSubmenu(),
    item("edit.rename"),
    item("view.selection"),
    "separator",
    item("arrange.group"),
    item("arrange.frame"),
    item("arrange.ungroup"),
    item("arrange.autoLayout"),
    item("arrange.tidy"),
    item("arrange.flipH"),
    item("arrange.flipV"),
    alignSubmenu(),
    "separator",
    booleanSubmenu(),
    ...shapeItems((id) => item(id)),
    "separator",
    item("arrange.front"),
    item("arrange.forward"),
    item("arrange.backward"),
    item("arrange.back"),
    "separator",
    item("arrange.hide", { label: all("hidden") ? "Show" : "Hide" }),
    item("arrange.lock", { label: all("data-locked") ? "Unlock" : "Lock" }),
    "separator",
    item("component.create"),
    item("component.addVariant"),
    item("component.combine"),
    item("component.main"),
    item("component.reset"),
    item("component.detach"),
    "separator",
    item("file.export"),
    onlyFrames && frames.length === 1 && { label: "Preview", icon: Play, keys: "Mod+Alt+Enter", run: preview },
    onlyFrames &&
      canEdit() &&
      pages.length > 0 && {
        label: "Move to page",
        icon: ArrowRightLeft,
        submenu: pages.map((p) => ({ label: p.name, icon: FileText, run: () => moveSelectionToPage(p.id) })),
      },
    opts.at &&
      canEdit() && { label: "Add comment here", icon: MessageSquarePlus, keys: "C", run: () => commentAt(opts.at!, opts.hit ?? null) },
  ]);
}

/** Right-click on empty canvas. */
export function canvasMenu(at: { x: number; y: number }): MenuEntry[] {
  const left = st().panels.left;
  const right = rightShown(st());
  if (isPhone())
    return tidy([
      canEdit() && { label: "Comment here", icon: MessageSquarePlus, run: () => commentAt(at, null) },
      item("edit.paste"),
      "separator",
      item("view.fit"),
      item("view.zoom100"),
    ]);
  return tidy([
    st().features.chat && item("view.chat", { label: "Ask AI…" }),
    "separator",
    item("edit.paste", { label: "Paste here" }),
    item("edit.selectAll"),
    "separator",
    item("view.fit", { run: () => zoomToFit() }),
    item("view.zoom100"),
    { label: left || right ? "Hide panels" : "Show panels", keys: "Mod+\\", run: togglePanels },
    "separator",
    canEdit() && { label: "Add comment here", icon: MessageSquarePlus, keys: "C", run: () => commentAt(at, null) },
  ]);
}

/** Right-click on a page in the Pages list. */
export function pageMenu(opts: { rename: () => void; remove: () => void; go: () => void; canDelete: boolean }): MenuEntry[] {
  const editable = canEdit();
  return tidy([
    !isPhone() && { label: "Go to page", icon: FileText, run: opts.go },
    editable && { label: "Rename", icon: Pencil, keys: "F2", run: opts.rename },
    editable && opts.canDelete && "separator",
    editable && opts.canDelete && { label: "Delete page…", icon: Trash2, danger: true, run: opts.remove },
  ]);
}
