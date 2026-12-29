/**
 * Every editor command with its label and shortcut, in one list. Menus, the
 * right-click menu, quick actions (Mod+K) and the shortcuts sheet all read
 * it, so a command has one name and one shortcut everywhere. Key handling
 * itself is in App.tsx (useShortcuts); entries without `run` only document
 * gestures there (pan, zoom with the wheel).
 */
import type { ComponentType } from "react";
import {
  ArrowDownToLine,
  ArrowUpToLine,
  BringToFront,
  ClipboardCopy,
  ClipboardPaste,
  Code,
  Component,
  Copy,
  Crosshair,
  Eye,
  Frame,
  Group,
  Hand,
  History,
  Image,
  Globe,
  Figma,
  Keyboard,
  LayoutGrid,
  Lock,
  Maximize,
  MessageSquare,
  MousePointer2,
  PanelLeft,
  PanelRight,
  Pencil,
  Play,
  Redo2,
  Scissors,
  SendToBack,
  Settings,
  Sparkle,
  SquarePen,
  Square,
  Trash2,
  Type,
  Undo2,
  Ungroup,
  Unlink,
  RotateCcw,
  ZoomIn,
  ZoomOut,
  Search,
  FileText,
  MapIcon,
  LocateFixed,
  Layers2,
  AlignStartVertical,
  AlignCenterVertical,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignCenterHorizontal,
  AlignEndHorizontal,
  AlignHorizontalSpaceAround,
  AlignVerticalSpaceAround,
  ImageDown,
  Scale,
  FlipHorizontal,
  FlipVertical,
  Pipette,
  Ruler,
  SearchReplace,
  PixelGrid,
  Outline,
  SelectMatching,
  CollapseAll,
  FileCode,
  Tidy,
  ArrowDownRight,
  ArrowUpDown,
  ArrowUpLeft,
  CopyPlus,
  MouseScroll,
  Move,
  PaintBucket,
  RotateCw,
  SelectAll,
  StrokeSquare,
  TextFont,
  ZoomActual,
  ZoomToArea,
  Panels,
} from "@/ui/icons";
import { frameOf, getNode, instanceMain, instanceRootOf, isComponent, isDirectInstance } from "@forma/core";
import {
  addAutoLayout,
  copyAsCode,
  copySelection,
  createComponentFromSelection,
  deleteSelection,
  detachSelection,
  duplicate,
  frameInView,
  goToMain,
  group,
  pasteFromClipboard,
  renameSelection,
  reorderSelection,
  reorderToEnd,
  resetSelection,
  selectAll,
  toggleAttr,
  ungroup,
  zoomBy,
  zoomTo,
  zoomToFit,
  zoomToSelection,
} from "./editing";
import { addVariantToSelection, combineAsVariants, variantSource } from "./editing";
import {
  copyAsPNG,
  copyAsSVG,
  copyProperties,
  flip,
  hasCopiedProperties,
  pasteInPlace,
  pasteProperties,
  pasteToReplace,
  selectMatching,
  tidyUp,
} from "./objects";
import { eyedropper } from "./eyedropper";
import { collapseAllLayers, focusLayerSearch } from "../panels/Layers";
import {
  AlignLeft,
  ChevronsUpDown,
  Circle,
  CircleDot,
  Combine,
  Minus,
  MoveUpRight,
  PenTool,
  RectangleHorizontal,
  SlidersHorizontal,
  SquareCheck,
  Star,
  TextCursorInput,
  ToggleRight,
  Triangle,
  Video,
} from "@/ui/icons";
import { insertElement, type ElementKind } from "./insert";
import {
  SquaresExclude,
  SquaresIntersect,
  SquaresSubtract,
  SquaresUnite,
  Spline,
  Scan,
  Blend,
  CaseSensitive,
  SquareDashed,
  Grid2x2,
  WandSparkles,
} from "@/ui/icons";
import {
  booleanSelection,
  canBoolean,
  canDivide,
  canFlatten,
  canMask,
  canOutlineStroke,
  canOutlineText,
  canReleaseMask,
  divideSelection,
  flattenSelection,
  maskSelection,
  outlineStrokeSelection,
  outlineTextSelection,
  releaseMaskSelection,
} from "./shapes";
import { canBuildShapes } from "../canvas/shapeBuilder";
import { toggleGuides } from "../canvas/guides";
import { align, distribute, planAlign, planDistribute } from "../canvas/align";
import { doc, undoManager } from "../state/doc";
import { canTryVariations, tryVariations } from "../canvas/Variations";
import { useChat } from "../panels/chat/store";
import { revealExport } from "../panels/properties/export";
import { currentFrames } from "../state/page";
import { openPreview } from "../panels/preview/PreviewDialog";
import { canEdit, rightShown, setFollowAI, setPanels, useEditor, type Tool } from "../state/store";
import type { MenuItem } from "../ui/Menu";
import { isPhone } from "../lib/phone";

export type ActionGroup = "Tools" | "Insert" | "Edit" | "Arrange" | "Shape" | "Components" | "View" | "File";
export type Action = {
  id: string;
  label: string;
  group: ActionGroup;
  keys?: string;
  icon?: ComponentType<{ size?: number; className?: string }>;
  run?: () => void;
  /** Can it run right now? (Menus disable it, quick actions hide it.) */
  when?: () => boolean;
  /** Needs edit rights. */
  edit?: boolean;
  /** Extra words quick actions should match. */
  aliases?: string;
};

const st = () => useEditor.getState();
const sel = () => st().selection.filter((id) => getNode(doc, id));
const hasSel = () => sel().length > 0;
const tool = (t: Tool) => () => st().set({ tool: t });
const instanceOf = (id: string) => (instanceMain(doc, id) !== undefined ? id : instanceRootOf(doc, id));
const selectionFrame = () => {
  const s = sel()[0];
  return s ? frameOf(doc, s) : currentFrames()[0];
};

export function preview() {
  const frame = isPhone() ? frameInView() : selectionFrame();
  if (frame) openPreview(frame);
  else st().notify("Add a frame to preview.");
}

/** Mod+F: the find bar, its search field focused (again, when it's open). */
function openFind() {
  st().set({ findOpen: true });
  requestAnimationFrame(() => {
    const input = document.querySelector<HTMLInputElement>(".find-input");
    input?.focus();
    input?.select();
  });
}

export const ACTIONS: Action[] = [
  // Tools
  { id: "tool.move", label: "Move", group: "Tools", keys: "V", icon: MousePointer2, run: tool("move"), aliases: "select pointer" },
  {
    id: "tool.scale",
    label: "Scale",
    group: "Tools",
    keys: "K",
    icon: Scale,
    run: tool("scale"),
    edit: true,
    aliases: "resize proportionally contents",
  },
  { id: "tool.hand", label: "Hand", group: "Tools", keys: "H", icon: Hand, run: tool("hand"), aliases: "pan" },
  { id: "tool.frame", label: "Frame", group: "Tools", keys: "F", icon: Frame, run: tool("frame"), edit: true, aliases: "artboard" },
  { id: "tool.rect", label: "Rectangle", group: "Tools", keys: "R", icon: Square, run: tool("rect"), edit: true, aliases: "box shape" },
  {
    id: "tool.ellipse",
    label: "Ellipse",
    group: "Tools",
    keys: "O",
    icon: Circle,
    run: tool("ellipse"),
    edit: true,
    aliases: "circle oval shape",
  },
  { id: "tool.line", label: "Line", group: "Tools", keys: "L", icon: Minus, run: tool("line"), edit: true, aliases: "divider rule shape" },
  {
    id: "tool.polygon",
    label: "Polygon",
    group: "Tools",
    icon: Triangle,
    run: tool("polygon"),
    edit: true,
    aliases: "triangle hexagon shape",
  },
  { id: "tool.star", label: "Star", group: "Tools", icon: Star, run: tool("star"), edit: true, aliases: "shape" },
  {
    id: "tool.pen",
    label: "Pen",
    group: "Tools",
    keys: "P",
    icon: PenTool,
    run: tool("pen"),
    edit: true,
    aliases: "vector path bezier draw",
  },
  {
    id: "tool.arrow",
    label: "Arrow",
    group: "Tools",
    keys: "Shift+L",
    icon: MoveUpRight,
    run: tool("arrow"),
    edit: true,
    aliases: "connector pointer shape",
  },
  { id: "tool.text", label: "Text", group: "Tools", keys: "T", icon: Type, run: tool("text"), edit: true },
  {
    id: "tool.image",
    label: "Image",
    group: "Tools",
    keys: "Mod+Shift+K",
    icon: Image,
    run: tool("image"),
    edit: true,
    aliases: "picture photo upload",
  },
  { id: "tool.comment", label: "Comment", group: "Tools", keys: "C", icon: MessageSquare, run: () => toggleComments(), edit: true },

  // Insert: form controls and video
  ...(
    [
      ["input", "Text field", TextCursorInput, "input form email"],
      ["textarea", "Text area", AlignLeft, "form multiline"],
      ["select", "Dropdown", ChevronsUpDown, "select form"],
      ["checkbox", "Checkbox", SquareCheck, "form"],
      ["radio", "Radio buttons", CircleDot, "form option"],
      ["toggle", "Toggle", ToggleRight, "switch form"],
      ["range", "Slider", SlidersHorizontal, "range form"],
      ["button", "Button", RectangleHorizontal, "cta"],
      ["video", "Video", Video, "media movie"],
    ] as const
  ).map(
    ([kind, label, icon, aliases]): Action => ({
      id: `insert.${kind}`,
      label,
      group: "Insert",
      icon,
      edit: true,
      aliases,
      run: () => void insertElement(kind as ElementKind),
    }),
  ),

  // Edit
  {
    id: "edit.undo",
    label: "Undo",
    group: "Edit",
    keys: "Mod+Z",
    icon: Undo2,
    run: () => undoManager.undo(),
    edit: true,
    when: () => undoManager.canUndo(),
  },
  {
    id: "edit.redo",
    label: "Redo",
    group: "Edit",
    keys: "Mod+Shift+Z",
    icon: Redo2,
    run: () => undoManager.redo(),
    edit: true,
    when: () => undoManager.canRedo(),
  },
  {
    id: "edit.cut",
    label: "Cut",
    group: "Edit",
    keys: "Mod+X",
    icon: Scissors,
    run: () => void copySelection(true),
    edit: true,
    when: hasSel,
  },
  { id: "edit.copy", label: "Copy", group: "Edit", keys: "Mod+C", icon: Copy, run: () => void copySelection(), when: hasSel },
  {
    id: "edit.paste",
    label: "Paste",
    group: "Edit",
    keys: "Mod+V",
    icon: ClipboardPaste,
    run: () => void pasteFromClipboard(),
    edit: true,
  },
  {
    id: "edit.copyCode",
    label: "Copy as HTML",
    group: "Edit",
    icon: Code,
    run: () => void copyAsCode(),
    when: hasSel,
    aliases: "export code",
  },
  {
    id: "edit.copyPNG",
    label: "Copy as PNG",
    group: "Edit",
    keys: "Mod+Shift+C",
    icon: Image,
    run: () => void copyAsPNG(),
    when: hasSel,
    aliases: "image clipboard",
  },
  {
    id: "edit.copySVG",
    label: "Copy as SVG",
    group: "Edit",
    icon: FileCode,
    run: () => void copyAsSVG(),
    when: hasSel,
    aliases: "vector clipboard",
  },
  {
    id: "edit.pasteInPlace",
    label: "Paste in place",
    group: "Edit",
    keys: "Mod+Shift+V",
    icon: ClipboardPaste,
    run: () => void pasteInPlace(),
    edit: true,
    aliases: "same position",
  },
  {
    id: "edit.pasteReplace",
    label: "Paste to replace",
    group: "Edit",
    keys: "Mod+Shift+R",
    icon: ClipboardPaste,
    run: () => void pasteToReplace(),
    edit: true,
    when: hasSel,
    aliases: "swap",
  },
  {
    id: "edit.copyProperties",
    label: "Copy properties",
    group: "Edit",
    keys: "Mod+Alt+C",
    icon: Copy,
    run: copyProperties,
    when: () => sel().length === 1,
    aliases: "style",
  },
  {
    id: "edit.pasteProperties",
    label: "Paste properties",
    group: "Edit",
    keys: "Mod+Alt+V",
    icon: ClipboardPaste,
    run: pasteProperties,
    edit: true,
    when: () => hasSel() && hasCopiedProperties(),
    aliases: "style apply",
  },
  { id: "edit.duplicate", label: "Duplicate", group: "Edit", keys: "Mod+D", icon: ClipboardCopy, run: duplicate, edit: true, when: hasSel },
  {
    id: "edit.delete",
    label: "Delete",
    group: "Edit",
    keys: "Delete / Backspace",
    icon: Trash2,
    run: deleteSelection,
    edit: true,
    when: hasSel,
    aliases: "remove",
  },
  {
    id: "edit.rename",
    label: "Rename",
    group: "Edit",
    keys: "F2",
    icon: Pencil,
    run: renameSelection,
    edit: true,
    when: hasSel,
    aliases: "batch rename number",
  },
  { id: "edit.selectAll", label: "Select all", icon: SelectAll, group: "Edit", keys: "Mod+A", run: selectAll },
  {
    id: "edit.selectMatching",
    label: "Select matching layers",
    group: "Edit",
    keys: "Mod+Alt+A",
    icon: SelectMatching,
    run: () => selectMatching("layers"),
    when: hasSel,
    aliases: "same similar",
  },
  {
    id: "edit.selectSameFill",
    label: "Select same fill",
    icon: PaintBucket,
    group: "Edit",
    run: () => selectMatching("fill"),
    when: hasSel,
    aliases: "color",
  },
  {
    id: "edit.selectSameStroke",
    label: "Select same stroke",
    icon: StrokeSquare,
    group: "Edit",
    run: () => selectMatching("stroke"),
    when: hasSel,
    aliases: "border",
  },
  {
    id: "edit.selectSameFont",
    label: "Select same font",
    icon: TextFont,
    group: "Edit",
    run: () => selectMatching("font"),
    when: hasSel,
    aliases: "text type",
  },
  {
    id: "edit.selectSameInstance",
    label: "Select same component",
    icon: Component,
    group: "Edit",
    run: () => selectMatching("instance"),
    when: () => sel().some((id) => instanceMain(doc, id) !== undefined),
    aliases: "instances",
  },
  { id: "edit.find", label: "Find and replace", group: "Edit", keys: "Mod+F", icon: SearchReplace, run: openFind, aliases: "search text" },
  { id: "edit.searchLayers", label: "Search layers", group: "Edit", icon: Search, run: focusLayerSearch, aliases: "filter find layer" },
  {
    id: "edit.eyedropper",
    label: "Pick color",
    group: "Edit",
    keys: "I",
    icon: Pipette,
    run: () => void eyedropper(),
    edit: true,
    aliases: "eyedropper sample",
  },
  { id: "edit.selectChildren", label: "Select children / edit text", icon: ArrowDownRight, group: "Edit", keys: "Enter" },
  { id: "edit.selectParent", label: "Select parent", icon: ArrowUpLeft, group: "Edit", keys: "Shift+Enter / Escape" },
  { id: "edit.nextLayer", label: "Select next / previous layer", icon: ArrowUpDown, group: "Edit", keys: "Tab / Shift+Tab" },
  { id: "edit.nudge", label: "Nudge (10px with Shift)", icon: Move, group: "Edit", keys: "Arrow keys" },
  { id: "edit.altDrag", label: "Duplicate by dragging", icon: CopyPlus, group: "Edit", keys: "Alt+drag" },
  { id: "edit.rotate", label: "Rotate (15° steps with Shift)", icon: RotateCw, group: "Edit", keys: "Drag outside a corner" },

  // Arrange
  { id: "arrange.group", label: "Group", group: "Arrange", keys: "Mod+G", icon: Group, run: () => group(), edit: true, when: hasSel },
  {
    id: "arrange.frame",
    label: "Frame selection",
    group: "Arrange",
    keys: "Mod+Alt+G",
    icon: Frame,
    run: () => group(false, true),
    edit: true,
    when: hasSel,
    aliases: "wrap clip",
  },
  { id: "arrange.ungroup", label: "Ungroup", group: "Arrange", keys: "Mod+Shift+G", icon: Ungroup, run: ungroup, edit: true, when: hasSel },
  {
    id: "arrange.autoLayout",
    label: "Add auto layout",
    group: "Arrange",
    keys: "Shift+A",
    icon: LayoutGrid,
    run: addAutoLayout,
    edit: true,
    when: hasSel,
    aliases: "flex stack",
  },
  {
    id: "arrange.forward",
    label: "Bring forward",
    group: "Arrange",
    keys: "Mod+]",
    icon: ArrowUpToLine,
    run: () => reorderSelection(1),
    edit: true,
    when: hasSel,
  },
  {
    id: "arrange.backward",
    label: "Send backward",
    group: "Arrange",
    keys: "Mod+[",
    icon: ArrowDownToLine,
    run: () => reorderSelection(-1),
    edit: true,
    when: hasSel,
  },
  {
    id: "arrange.front",
    label: "Bring to front",
    group: "Arrange",
    keys: "Mod+Alt+]",
    icon: BringToFront,
    run: () => reorderToEnd(true),
    edit: true,
    when: hasSel,
  },
  {
    id: "arrange.back",
    label: "Send to back",
    group: "Arrange",
    keys: "Mod+Alt+[",
    icon: SendToBack,
    run: () => reorderToEnd(false),
    edit: true,
    when: hasSel,
  },
  {
    id: "arrange.hide",
    label: "Hide / show",
    group: "Arrange",
    keys: "Mod+Shift+H",
    icon: Eye,
    run: () => toggleAttr(sel(), "hidden"),
    edit: true,
    when: hasSel,
    aliases: "visibility",
  },
  {
    id: "arrange.flipH",
    label: "Flip horizontal",
    group: "Arrange",
    keys: "Shift+H",
    icon: FlipHorizontal,
    run: () => flip("x"),
    edit: true,
    when: hasSel,
    aliases: "mirror",
  },
  {
    id: "arrange.flipV",
    label: "Flip vertical",
    group: "Arrange",
    keys: "Shift+V",
    icon: FlipVertical,
    run: () => flip("y"),
    edit: true,
    when: hasSel,
    aliases: "mirror",
  },
  {
    id: "arrange.tidy",
    label: "Tidy up",
    group: "Arrange",
    keys: "Mod+Alt+T",
    icon: Tidy,
    run: tidyUp,
    edit: true,
    when: () => sel().length > 1,
    aliases: "grid arrange spacing even",
  },
  {
    id: "arrange.lock",
    label: "Lock / unlock",
    group: "Arrange",
    keys: "Mod+Shift+L",
    icon: Lock,
    run: () => toggleAttr(sel(), "data-locked"),
    edit: true,
    when: hasSel,
  },
  // Align and distribute (canvas/align.ts): `when` is false (with the reason in the Design tab) when the layers can't move.
  {
    id: "align.left",
    label: "Align left",
    group: "Arrange",
    keys: "Alt+A",
    icon: AlignStartVertical,
    run: () => align("left"),
    edit: true,
    when: () => !planAlign("left").reason,
  },
  {
    id: "align.hcenter",
    label: "Align horizontal centers",
    group: "Arrange",
    keys: "Alt+H",
    icon: AlignCenterVertical,
    run: () => align("hcenter"),
    edit: true,
    when: () => !planAlign("hcenter").reason,
    aliases: "center middle",
  },
  {
    id: "align.right",
    label: "Align right",
    group: "Arrange",
    keys: "Alt+D",
    icon: AlignEndVertical,
    run: () => align("right"),
    edit: true,
    when: () => !planAlign("right").reason,
  },
  {
    id: "align.top",
    label: "Align top",
    group: "Arrange",
    keys: "Alt+W",
    icon: AlignStartHorizontal,
    run: () => align("top"),
    edit: true,
    when: () => !planAlign("top").reason,
  },
  {
    id: "align.vcenter",
    label: "Align vertical centers",
    group: "Arrange",
    keys: "Alt+V",
    icon: AlignCenterHorizontal,
    run: () => align("vcenter"),
    edit: true,
    when: () => !planAlign("vcenter").reason,
    aliases: "center middle",
  },
  {
    id: "align.bottom",
    label: "Align bottom",
    group: "Arrange",
    keys: "Alt+S",
    icon: AlignEndHorizontal,
    run: () => align("bottom"),
    edit: true,
    when: () => !planAlign("bottom").reason,
  },
  {
    id: "align.distributeX",
    label: "Distribute horizontal spacing",
    group: "Arrange",
    keys: "Alt+Shift+H",
    icon: AlignHorizontalSpaceAround,
    run: () => distribute("x"),
    edit: true,
    when: () => !planDistribute("x").reason,
    aliases: "space evenly gap",
  },
  {
    id: "align.distributeY",
    label: "Distribute vertical spacing",
    group: "Arrange",
    keys: "Alt+Shift+V",
    icon: AlignVerticalSpaceAround,
    run: () => distribute("y"),
    edit: true,
    when: () => !planDistribute("y").reason,
    aliases: "space evenly gap",
  },

  // Shape: boolean groups, flatten, outlines, masks (commands/shapes.ts)
  {
    id: "shape.union",
    label: "Union",
    group: "Shape",
    keys: "Alt+Shift+U",
    icon: SquaresUnite,
    run: () => void booleanSelection("union"),
    edit: true,
    when: canBoolean,
    aliases: "boolean combine merge add shapes",
  },
  {
    id: "shape.subtract",
    label: "Subtract",
    group: "Shape",
    keys: "Alt+Shift+S",
    icon: SquaresSubtract,
    run: () => void booleanSelection("subtract"),
    edit: true,
    when: canBoolean,
    aliases: "boolean cut minus difference punch hole",
  },
  {
    id: "shape.intersect",
    label: "Intersect",
    group: "Shape",
    keys: "Alt+Shift+I",
    icon: SquaresIntersect,
    run: () => void booleanSelection("intersect"),
    edit: true,
    when: canBoolean,
    aliases: "boolean overlap common",
  },
  {
    id: "shape.exclude",
    label: "Exclude",
    group: "Shape",
    keys: "Alt+Shift+E",
    icon: SquaresExclude,
    run: () => void booleanSelection("exclude"),
    edit: true,
    when: canBoolean,
    aliases: "boolean xor difference",
  },
  {
    id: "shape.flatten",
    label: "Flatten",
    group: "Shape",
    keys: "Mod+E",
    icon: Spline,
    run: () => void flattenSelection(),
    edit: true,
    when: canFlatten,
    aliases: "vector merge bake convert path",
  },
  {
    id: "shape.outlineStroke",
    label: "Outline stroke",
    group: "Shape",
    keys: "Mod+Alt+O",
    icon: Scan,
    run: () => void outlineStrokeSelection(),
    edit: true,
    when: canOutlineStroke,
    aliases: "expand stroke border to shape fill",
  },
  {
    id: "shape.outlineText",
    label: "Outline text",
    group: "Shape",
    icon: CaseSensitive,
    run: () => void outlineTextSelection(),
    edit: true,
    when: canOutlineText,
    aliases: "convert text to vector glyphs shapes paths",
  },
  {
    id: "shape.divide",
    label: "Divide",
    group: "Shape",
    icon: Grid2x2,
    run: () => void divideSelection(),
    edit: true,
    when: canDivide,
    aliases: "split pieces fracture cut apart",
  },
  {
    id: "tool.shapeBuilder",
    label: "Shape builder",
    group: "Shape",
    keys: "Shift+M",
    icon: WandSparkles,
    run: tool("shapeBuilder"),
    edit: true,
    when: canBuildShapes,
    aliases: "merge regions combine pieces boolean draw",
  },
  {
    id: "shape.mask",
    label: "Use as mask",
    group: "Shape",
    keys: "Mod+Alt+M",
    icon: Blend,
    run: () => void maskSelection(),
    edit: true,
    when: canMask,
    aliases: "clip clipping mask crop",
  },
  {
    id: "shape.releaseMask",
    label: "Release mask",
    group: "Shape",
    icon: SquareDashed,
    run: () => void releaseMaskSelection(),
    edit: true,
    when: canReleaseMask,
    aliases: "unmask remove clip",
  },
  // Components
  {
    id: "component.create",
    label: "Create component",
    group: "Components",
    keys: "Mod+Alt+K",
    icon: Component,
    run: createComponentFromSelection,
    edit: true,
    when: () => sel().length === 1 && !isComponent(doc, sel()[0]) && !instanceOf(sel()[0]),
  },
  {
    id: "component.main",
    label: "Go to main component",
    group: "Components",
    icon: Crosshair,
    run: () => {
      const inst = sel().map(instanceOf).find(Boolean);
      const main = inst ? instanceMain(doc, inst) : undefined;
      if (main) goToMain(main);
    },
    when: () => sel().some((id) => !!instanceOf(id)),
  },
  {
    id: "component.detach",
    label: "Detach instance",
    group: "Components",
    keys: "Mod+Alt+B",
    icon: Unlink,
    run: detachSelection,
    edit: true,
    when: () => sel().some((id) => !!instanceOf(id)),
  },
  {
    id: "component.reset",
    label: "Reset instance",
    group: "Components",
    icon: RotateCcw,
    run: resetSelection,
    edit: true,
    when: () => sel().some((id) => instanceMain(doc, id) !== undefined && isDirectInstance(doc, id)),
  },
  {
    id: "component.addVariant",
    label: "Add variant",
    group: "Components",
    icon: CopyPlus,
    run: addVariantToSelection,
    edit: true,
    when: () => !!variantSource(),
    aliases: "variants component set state size",
  },
  {
    id: "component.combine",
    label: "Combine as variants",
    group: "Components",
    icon: Combine,
    run: combineAsVariants,
    edit: true,
    when: () => sel().length > 1 && sel().every((id) => !instanceOf(id)),
    aliases: "variants component set",
  },

  // View
  { id: "view.zoomIn", label: "Zoom in", group: "View", keys: "Mod+=", icon: ZoomIn, run: () => zoomBy(1.25) },
  { id: "view.zoomOut", label: "Zoom out", group: "View", keys: "Mod+-", icon: ZoomOut, run: () => zoomBy(0.8) },
  {
    id: "view.zoom100",
    label: "Zoom to 100%",
    icon: ZoomActual,
    group: "View",
    keys: "Shift+0",
    run: () => zoomTo(1),
    aliases: "actual size",
  },
  { id: "view.fit", label: "Zoom to fit", group: "View", keys: "Shift+1", icon: Maximize, run: () => zoomToFit(isPhone()) },
  {
    id: "view.guides",
    label: "Layout guides",
    group: "View",
    keys: "Shift+G",
    icon: LayoutGrid,
    run: () => toggleGuides(),
    aliases: "columns grid rows show hide",
  },
  {
    id: "view.rulers",
    label: "Rulers",
    group: "View",
    keys: "Shift+R",
    icon: Ruler,
    run: () => st().set({ rulers: !st().rulers }),
    aliases: "guides measure",
  },
  {
    id: "view.pixelGrid",
    label: "Pixel grid",
    group: "View",
    keys: "Shift+'",
    icon: PixelGrid,
    run: () => st().set({ pixelGrid: !st().pixelGrid }),
    aliases: "pixels zoom",
  },
  {
    id: "view.outlines",
    label: "Outlines",
    group: "View",
    keys: "Mod+Y",
    icon: Outline,
    run: () => st().set({ outlines: !st().outlines }),
    aliases: "wireframe",
  },
  {
    id: "view.collapseLayers",
    label: "Collapse layers",
    group: "View",
    keys: "Alt+L",
    icon: CollapseAll,
    run: collapseAllLayers,
    aliases: "fold tree",
  },
  {
    id: "view.selection",
    label: "Zoom to selection",
    icon: ZoomToArea,
    group: "View",
    keys: "Shift+2",
    run: zoomToSelection,
    when: hasSel,
  },
  { id: "view.pan", label: "Pan", icon: Hand, group: "View", keys: "Space+drag / scroll" },
  { id: "view.wheelZoom", label: "Zoom around the pointer", icon: MouseScroll, group: "View", keys: "Mod+scroll / pinch" },
  {
    id: "view.panels",
    label: "Show / hide panels",
    icon: Panels,
    group: "View",
    keys: "Mod+\\",
    run: () => togglePanels(),
    aliases: "ui sidebar focus",
  },
  {
    id: "view.left",
    label: "Left panel",
    group: "View",
    icon: PanelLeft,
    run: () => setPanels({ left: !st().panels.left }),
    aliases: "layers sidebar",
  },
  {
    id: "view.right",
    label: "Right panel",
    group: "View",
    icon: PanelRight,
    run: () => showRightPanel(!rightShown(st())),
    aliases: "properties sidebar",
  },
  {
    id: "view.minimap",
    label: "Minimap",
    group: "View",
    icon: MapIcon,
    run: () => setPanels({ minimap: !st().panels.minimap }),
    aliases: "overview navigate map",
  },
  {
    id: "view.followAI",
    label: "Follow AI",
    group: "View",
    icon: LocateFixed,
    run: () => setFollowAI(!st().followAI),
    aliases: "follow agent camera watch track",
  },
  {
    id: "view.preview",
    label: "Preview",
    group: "View",
    keys: "Mod+Alt+Enter",
    icon: Play,
    run: preview,
    aliases: "play prototype present",
  },
  {
    id: "view.comments",
    label: "Comments",
    group: "View",
    icon: MessageSquare,
    run: () => toggleComments(),
  },
  {
    id: "view.leftRail",
    label: "Collapse left panel",
    group: "View",
    icon: PanelLeft,
    run: () => toggleLeftRail(),
    when: () => st().panels.left,
    aliases: "rail compact sidebar layers",
  },
  // Opens the chat (if needed) and goes to its message box; the AI chat button and the View menu's check item toggle it.
  {
    id: "view.chat",
    label: "AI chat",
    group: "View",
    keys: "Mod+L",
    icon: Sparkle,
    run: () => focusChat(),
    edit: true,
    when: () => st().features.chat,
    aliases: "assistant claude ask",
  },
  {
    id: "ai.newChat",
    label: "New chat",
    group: "View",
    icon: SquarePen,
    run: () => {
      useChat.getState().reset();
      focusChat();
    },
    edit: true,
    when: () => st().features.chat && useChat.getState().items.length > 0,
    aliases: "ai clear conversation start over fresh reset",
  },
  {
    id: "ai.variations",
    label: "Try 3 variations",
    group: "View",
    icon: Layers2,
    run: () => tryVariations(),
    edit: true,
    when: canTryVariations,
    aliases: "options alternatives versions ai explore compare",
  },

  // File and help
  {
    id: "file.palette",
    label: "Quick actions",
    group: "File",
    keys: "Mod+K",
    icon: Search,
    run: () => st().set({ dialog: "palette" }),
    aliases: "command",
  },
  {
    id: "file.shortcuts",
    label: "Keyboard shortcuts",
    group: "File",
    keys: "?",
    icon: Keyboard,
    run: () => st().set({ dialog: "shortcuts" }),
    aliases: "help keys",
  },
  {
    id: "file.brief",
    label: "Design brief…",
    group: "File",
    icon: FileText,
    run: () => st().set({ dialog: "brief" }),
    aliases: "notes brand rules design.md ai",
  },
  {
    id: "file.export",
    label: "Export…",
    group: "File",
    keys: "Mod+Shift+E",
    icon: ImageDown,
    run: revealExport,
    when: hasSel,
    aliases: "png jpg jpeg pdf image download save",
  },
  {
    id: "file.import",
    label: "Import web page…",
    group: "File",
    icon: Globe,
    run: () => st().set({ dialog: "import", importFrom: "url", importUrl: "" }),
    edit: true,
    aliases: "capture url website",
  },
  {
    id: "file.importFigma",
    label: "Import Figma file…",
    group: "File",
    icon: Figma,
    run: () => st().set({ dialog: "import", importFrom: "figma" }),
    edit: true,
    aliases: "figma",
  },
  {
    id: "file.versions",
    label: "Version history…",
    group: "File",
    icon: History,
    run: () => st().set({ dialog: "versions" }),
    aliases: "restore save",
  },
  {
    id: "file.settings",
    label: "Settings…",
    group: "File",
    keys: "Mod+,",
    icon: Settings,
    run: () => st().set({ dialog: "settings", settingsSection: null }),
    aliases: "api key model name agent mcp connect claude code figma token",
    when: () => !(st().hosted && !st().hosted!.user),
  },
];

const byId = new Map(ACTIONS.map((a) => [a.id, a]));

/** Is the action usable by this person right now? */
export const available = (a: Action) => !!a.run && (!a.edit || canEdit()) && (a.when?.() ?? true);

/**
 * A menu item for an action, or null when this person can't edit. When it
 * can't run right now it's disabled, or left out with `onlyIfAvailable`
 * (right-click menus show only what applies to what was clicked).
 */
export function item(id: string, over: Partial<MenuItem> = {}, onlyIfAvailable = false): MenuItem | null {
  const a = byId.get(id);
  if (!a?.run || (a.edit && !canEdit())) return null;
  const ok = a.when?.() ?? true;
  if (!ok && onlyIfAvailable) return null;
  return { label: a.label, icon: a.icon, keys: a.keys?.split(" / ")[0], run: a.run, disabled: !ok, ...over };
}

/** The boolean operations, for menus. */
export const BOOL_ACTIONS = ["shape.union", "shape.subtract", "shape.intersect", "shape.exclude"];

/** The align and distribute actions, for menus. */
export const ALIGN_ACTIONS = [
  "align.left",
  "align.hcenter",
  "align.right",
  "align.top",
  "align.vcenter",
  "align.bottom",
  "align.distributeX",
  "align.distributeY",
];

export function runAction(id: string) {
  const a = byId.get(id);
  if (a && available(a)) a.run!();
}

/** Mod+\: hide both side panels for a bigger canvas, or bring them back. */
export function togglePanels() {
  const { left } = st().panels;
  const show = !left && !rightShown(st());
  setPanels({ left: show });
  showRightPanel(show);
}

/** Show or hide the right panel. In comment mode it holds the comments, so hiding it ends comment mode. */
export function showRightPanel(on: boolean) {
  setPanels({ right: on });
  if (!on && st().commentsOpen) st().set({ commentsOpen: false });
}

/** The left panel as a narrow icon rail, or back to full width. The person's choice: auto-collapse leaves it alone from now on. */
export function toggleLeftRail() {
  setPanels({ left: true, leftRail: !st().panels.leftRail, leftRailAuto: false });
}

/** Open the AI chat if needed and put the cursor in its message box (the chat panel watches `chatFocusRequest`). */
export function focusChat() {
  st().set({ chatOpen: true, chatFocusRequest: st().chatFocusRequest + 1 });
}

/** Comment mode (state/store.ts): the comment tool, with the comments in the right panel. On or off. */
export function toggleComments() {
  st().set(st().commentsOpen ? { commentsOpen: false } : { commentsOpen: true });
}

export function toggleChat() {
  st().set({ chatOpen: !st().chatOpen });
}
