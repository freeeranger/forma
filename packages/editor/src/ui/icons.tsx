/**
 * The editor's icons: Hugeicons (free set, stroke rounded) at a 2px stroke, so they hold up beside 12–13px text.
 * Exported under descriptive names (the ones the editor grew up with), so call sites read as what they show.
 */
import { forwardRef } from "react";
import { HugeiconsIcon, type HugeiconsProps, type IconSvgElement } from "@hugeicons/react";
import {
  AiMagicIcon,
  AlertCircleIcon,
  AlignEndHorizontalIcon,
  AlignEndVerticalIcon,
  AlignHorizontalCenterIcon,
  AlignHorizontalSpaceAroundIcon,
  AlignHorizontalSpaceBetweenIcon,
  AlignStartHorizontalIcon,
  AlignStartVerticalIcon,
  AlignVerticalCenterIcon,
  AlignVerticalSpaceAroundIcon,
  ArrowDataTransferHorizontalIcon,
  ArrowDownIcon,
  ArrowDownToLineIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ChevronUpIcon,
  ArrowUp02Icon,
  ArrowUpToLineIcon,
  BlendIcon,
  BookOpen01Icon,
  BotIcon,
  BracesIcon,
  BrainIcon,
  BringToFrontIcon,
  CaseSensitiveIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleDotIcon,
  CircleIcon,
  ClipboardCopyIcon,
  ClipboardPasteIcon,
  CodeIcon,
  CombineIcon,
  ComponentIcon,
  ContrastIcon,
  CopyIcon,
  CopyPlusIcon,
  CornerDownRightIcon,
  CornerUpRightIcon,
  CrosshairIcon,
  Cursor01Icon,
  CursorMagicSelection02Icon,
  DashboardSquare02Icon,
  Delete02Icon,
  DiamondIcon,
  DownloadIcon,
  DragDropVerticalIcon,
  ExternalLinkIcon,
  FigmaIcon,
  Globe02Icon,
  EyeIcon,
  EyeOffIcon,
  FileAddIcon,
  FileCodeIcon,
  FileTextIcon,
  FlipHorizontalIcon,
  FlipVerticalIcon,
  FolderIcon,
  FolderOpenIcon,
  FrameIcon,
  GaugeIcon,
  Grid2x2Icon,
  Grid3x3Icon,
  GridIcon,
  GroupIcon,
  HandIcon,
  HeadingIcon,
  HexagonIcon,
  HistoryIcon,
  Clock01Icon,
  ImageDownIcon,
  ImageIcon,
  ImageOffIcon,
  ImagePlusIcon,
  ImportIcon,
  InputTextIcon,
  ItalicIcon,
  KeyRoundIcon,
  KeyboardIcon,
  Layers02Icon,
  LayersIcon,
  Layout2ColumnIcon,
  Layout3ColumnIcon,
  LayoutDashboardIcon,
  LayoutGridIcon,
  Link02Icon,
  LinkIcon,
  ListIcon,
  ListOrderedIcon,
  LoaderCircleIcon,
  Loading03Icon,
  LocateFixedIcon,
  LocateOffIcon,
  LogOutIcon,
  MapIcon as MapGlyph,
  MaximizeIcon,
  MessageSquareIcon,
  MessageSquarePlusIcon,
  MinusIcon,
  MoreHorizontalIcon,
  MoreVerticalIcon,
  MonitorIcon,
  MoveHorizontalIcon,
  MoveUpRightIcon,
  MoveVerticalIcon,
  PanelLeftIcon,
  PanelRightIcon,
  PenTool03Icon,
  PilcrowIcon,
  PinIcon,
  PinOffIcon,
  PipetteIcon,
  PlayIcon,
  PlusIcon,
  PuzzleIcon,
  RectangleHorizontalIcon,
  Redo02Icon,
  RefreshCwIcon,
  RotateCcwIcon,
  RotateCwIcon,
  Rows2Icon,
  Rows3Icon,
  RulerIcon,
  ScanIcon,
  ScissorsIcon,
  SearchIcon,
  SearchReplaceIcon,
  SecurityIcon,
  SendToBackIcon,
  SettingsIcon,
  ShapesIcon,
  Share01Icon,
  SlidersHorizontalIcon,
  SmartphoneIcon,
  SplineIcon,
  SquareArrowExpand01Icon,
  SquareCheckIcon,
  SquareDashedIcon,
  SquareIcon,
  SquareLock02Icon,
  SquarePenIcon,
  SquarePlusIcon,
  SquareUnlock02Icon,
  SquaresExcludeIcon,
  SquaresIntersectIcon,
  SquaresSubtractIcon,
  SquaresUniteIcon,
  StarIcon,
  StrikethroughIcon,
  SwatchBookIcon,
  TabletIcon,
  TextAlignCenterIcon,
  TextAlignJustifyCenterIcon,
  TextAlignLeftIcon,
  TextAlignRightIcon,
  TextWrapIcon,
  ToggleRightIcon,
  TriangleIcon,
  TypeIcon,
  UnderlineIcon,
  Undo02Icon,
  UnfoldLessIcon,
  UnfoldMoreIcon,
  UngroupIcon,
  Unlink02Icon,
  UnlinkIcon,
  UploadIcon,
  UserCircleIcon,
  VideoIcon,
  WandSparklesIcon,
  WavesIcon,
  XIcon,
  ZoomInIcon,
  ZoomOutIcon,
  PaintBucketIcon,
  BorderFullIcon,
  TextFontIcon,
  ArrowDownRight01Icon,
  ArrowUpLeft01Icon,
  ArrowUpDownIcon,
  ArrowAllDirectionIcon,
  ZoomInAreaIcon,
  PercentSquareIcon,
  MouseScroll01Icon,
  Sun01Icon,
  Moon02Icon,
  InformationCircleIcon,
  PaintBoardIcon,
  Layout01Icon,
  CircleArrowUp01Icon,
  Resize02Icon,
  PencilEdit02Icon,
  Mic01Icon,
  ImageUploadIcon,
} from "@hugeicons/core-free-icons";

export type IconProps = Omit<HugeiconsProps, "icon" | "ref">;
export type IconComponent = ReturnType<typeof make>;

function make(icon: IconSvgElement, name: string) {
  // `icon-<name>` (e.g. icon-circle): a stable hook for tests and styles.
  const hook = `icon-${name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase()}`;
  // biome-ignore lint/correctness/noComponentHookFactories: called once per icon at module load (below), never during render
  const C = forwardRef<SVGSVGElement, IconProps>(({ className, ...props }, ref) => (
    <HugeiconsIcon ref={ref} icon={icon} strokeWidth={2} className={className ? `${hook} ${className}` : hook} {...props} />
  ));
  C.displayName = name;
  return C;
}

export const AlignCenter = make(TextAlignCenterIcon, "AlignCenter");
export const AlignCenterHorizontal = make(AlignHorizontalCenterIcon, "AlignCenterHorizontal");
export const AlignCenterVertical = make(AlignVerticalCenterIcon, "AlignCenterVertical");
export const AlignEndHorizontal = make(AlignEndHorizontalIcon, "AlignEndHorizontal");
export const AlignEndVertical = make(AlignEndVerticalIcon, "AlignEndVertical");
export const AlignHorizontalSpaceAround = make(AlignHorizontalSpaceAroundIcon, "AlignHorizontalSpaceAround");
export const AlignHorizontalSpaceBetween = make(AlignHorizontalSpaceBetweenIcon, "AlignHorizontalSpaceBetween");
export const AlignJustify = make(TextAlignJustifyCenterIcon, "AlignJustify");
export const AlignLeft = make(TextAlignLeftIcon, "AlignLeft");
export const AlignRight = make(TextAlignRightIcon, "AlignRight");
export const AlignStartHorizontal = make(AlignStartHorizontalIcon, "AlignStartHorizontal");
export const AlignStartVertical = make(AlignStartVerticalIcon, "AlignStartVertical");
export const AlignVerticalSpaceAround = make(AlignVerticalSpaceAroundIcon, "AlignVerticalSpaceAround");
export const ArrowDown = make(ArrowDownIcon, "ArrowDown");
export const ArrowDownToLine = make(ArrowDownToLineIcon, "ArrowDownToLine");
export const ArrowLeft = make(ArrowLeftIcon, "ArrowLeft");
export const ArrowRight = make(ArrowRightIcon, "ArrowRight");
export const ArrowRightLeft = make(ArrowDataTransferHorizontalIcon, "ArrowRightLeft");
export const ArrowUp = make(ArrowUp02Icon, "ArrowUp");
export const ArrowUpToLine = make(ArrowUpToLineIcon, "ArrowUpToLine");
export const Blend = make(BlendIcon, "Blend");
export const BookOpen = make(BookOpen01Icon, "BookOpen");
export const Bot = make(BotIcon, "Bot");
export const Braces = make(BracesIcon, "Braces");
export const Brain = make(BrainIcon, "Brain");
export const BringToFront = make(BringToFrontIcon, "BringToFront");
export const CaseSensitive = make(CaseSensitiveIcon, "CaseSensitive");
export const Check = make(CheckIcon, "Check");
export const ChevronDown = make(ChevronDownIcon, "ChevronDown");
export const ChevronRight = make(ChevronRightIcon, "ChevronRight");
export const ChevronsUpDown = make(UnfoldMoreIcon, "ChevronsUpDown");
export const Circle = make(CircleIcon, "Circle");
export const CircleAlert = make(AlertCircleIcon, "CircleAlert");
export const CircleDot = make(CircleDotIcon, "CircleDot");
export const ClipboardCopy = make(ClipboardCopyIcon, "ClipboardCopy");
export const ClipboardPaste = make(ClipboardPasteIcon, "ClipboardPaste");
export const Code = make(CodeIcon, "Code");
export const Columns2 = make(Layout2ColumnIcon, "Columns2");
export const Columns3 = make(Layout3ColumnIcon, "Columns3");
export const Combine = make(CombineIcon, "Combine");
export const Component = make(ComponentIcon, "Component");
export const Contrast = make(ContrastIcon, "Contrast");
export const Copy = make(CopyIcon, "Copy");
export const CopyPlus = make(CopyPlusIcon, "CopyPlus");
export const CornerUpRight = make(CornerUpRightIcon, "CornerUpRight");
export const Crosshair = make(CrosshairIcon, "Crosshair");
export const Diamond = make(DiamondIcon, "Diamond");
export const Download = make(DownloadIcon, "Download");
export const DragHandle = make(DragDropVerticalIcon, "DragHandle");
export const ExternalLink = make(ExternalLinkIcon, "ExternalLink");
export const Eye = make(EyeIcon, "Eye");
export const EyeOff = make(EyeOffIcon, "EyeOff");
export const FilePlus = make(FileAddIcon, "FilePlus");
export const FileText = make(FileTextIcon, "FileText");
export const Folder = make(FolderIcon, "Folder");
export const FolderOpen = make(FolderOpenIcon, "FolderOpen");
export const Frame = make(FrameIcon, "Frame");
export const Gauge = make(GaugeIcon, "Gauge");
export const Grid2x2 = make(Grid2x2Icon, "Grid2x2");
export const Grid3x3 = make(Grid3x3Icon, "Grid3x3");
export const Group = make(GroupIcon, "Group");
export const Hand = make(HandIcon, "Hand");
export const Heading = make(HeadingIcon, "Heading");
export const Hexagon = make(HexagonIcon, "Hexagon");
export const History = make(HistoryIcon, "History");
export const CircleUser = make(UserCircleIcon, "CircleUser");
export const Clock = make(Clock01Icon, "Clock");
export const Image = make(ImageIcon, "Image");
export const ImageDown = make(ImageDownIcon, "ImageDown");
export const ImageOff = make(ImageOffIcon, "ImageOff");
export const ImagePlus = make(ImagePlusIcon, "ImagePlus");
export const Import = make(ImportIcon, "Import");
export const Italic = make(ItalicIcon, "Italic");
export const KeyRound = make(KeyRoundIcon, "KeyRound");
export const Shield = make(SecurityIcon, "Shield");
export const Keyboard = make(KeyboardIcon, "Keyboard");
export const Layers = make(LayersIcon, "Layers");
export const Layers2 = make(Layers02Icon, "Layers2");
export const LayoutDashboard = make(LayoutDashboardIcon, "LayoutDashboard");
export const LayoutGrid = make(LayoutGridIcon, "LayoutGrid");
export const Link = make(LinkIcon, "Link");
export const Globe = make(Globe02Icon, "Globe");
export const Figma = make(FigmaIcon, "Figma");
export const Link2 = make(Link02Icon, "Link2");
export const Link2Off = make(Unlink02Icon, "Link2Off");
export const List = make(ListIcon, "List");
export const ListOrdered = make(ListOrderedIcon, "ListOrdered");
export const Loader2 = make(Loading03Icon, "Loader2");
export const LoaderCircle = make(LoaderCircleIcon, "LoaderCircle");
export const LocateFixed = make(LocateFixedIcon, "LocateFixed");
export const LocateOff = make(LocateOffIcon, "LocateOff");
export const Lock = make(SquareLock02Icon, "Lock");
export const LogOut = make(LogOutIcon, "LogOut");
export const MapIcon = make(MapGlyph, "Map");
export const Maximize = make(MaximizeIcon, "Maximize");
export const MessageSquare = make(MessageSquareIcon, "MessageSquare");
export const MessageSquarePlus = make(MessageSquarePlusIcon, "MessageSquarePlus");
export const Minus = make(MinusIcon, "Minus");
export const Monitor = make(MonitorIcon, "Monitor");
export const MoreHorizontal = make(MoreHorizontalIcon, "MoreHorizontal");
export const MoreVertical = make(MoreVerticalIcon, "MoreVertical");
export const MousePointer2 = make(Cursor01Icon, "MousePointer2");
export const MoveHorizontal = make(MoveHorizontalIcon, "MoveHorizontal");
export const MoveUpRight = make(MoveUpRightIcon, "MoveUpRight");
export const MoveVertical = make(MoveVerticalIcon, "MoveVertical");
export const PanelLeft = make(PanelLeftIcon, "PanelLeft");
export const PanelRight = make(PanelRightIcon, "PanelRight");
export const PenTool = make(PenTool03Icon, "PenTool");
export const Pencil = make(PencilEdit02Icon, "Pencil");
export const Pilcrow = make(PilcrowIcon, "Pilcrow");
export const Pin = make(PinIcon, "Pin");
export const PinOff = make(PinOffIcon, "PinOff");
export const Play = make(PlayIcon, "Play");
export const Plus = make(PlusIcon, "Plus");
export const Puzzle = make(PuzzleIcon, "Puzzle");
export const RectangleHorizontal = make(RectangleHorizontalIcon, "RectangleHorizontal");
export const Redo2 = make(Redo02Icon, "Redo2");
export const RefreshCw = make(RefreshCwIcon, "RefreshCw");
export const CircleArrowUp = make(CircleArrowUp01Icon, "CircleArrowUp");
export const RotateCcw = make(RotateCcwIcon, "RotateCcw");
export const RotateCw = make(RotateCwIcon, "RotateCw");
export const Rows2 = make(Rows2Icon, "Rows2");
export const Rows3 = make(Rows3Icon, "Rows3");
export const Scan = make(ScanIcon, "Scan");
export const Scissors = make(ScissorsIcon, "Scissors");
export const Search = make(SearchIcon, "Search");
export const SendToBack = make(SendToBackIcon, "SendToBack");
export const Settings = make(SettingsIcon, "Settings");
export const Shapes = make(ShapesIcon, "Shapes");
export const Share2 = make(Share01Icon, "Share2");
export const SlidersHorizontal = make(SlidersHorizontalIcon, "SlidersHorizontal");
export const Smartphone = make(SmartphoneIcon, "Smartphone");
/** The AI: a big sparkle and a small one. */
export const Sparkle = make(AiMagicIcon, "Sparkle");
export const Spline = make(SplineIcon, "Spline");
export const Square = make(SquareIcon, "Square");
export const SquareCheck = make(SquareCheckIcon, "SquareCheck");
export const SquareDashed = make(SquareDashedIcon, "SquareDashed");
export const SquarePen = make(SquarePenIcon, "SquarePen");
export const SquarePlus = make(SquarePlusIcon, "SquarePlus");
export const SquaresExclude = make(SquaresExcludeIcon, "SquaresExclude");
export const SquaresIntersect = make(SquaresIntersectIcon, "SquaresIntersect");
export const SquaresSubtract = make(SquaresSubtractIcon, "SquaresSubtract");
export const SquaresUnite = make(SquaresUniteIcon, "SquaresUnite");
export const Star = make(StarIcon, "Star");
export const Strikethrough = make(StrikethroughIcon, "Strikethrough");
export const SwatchBook = make(SwatchBookIcon, "SwatchBook");
export const Tablet = make(TabletIcon, "Tablet");
export const TextCursorInput = make(InputTextIcon, "TextCursorInput");
export const ToggleRight = make(ToggleRightIcon, "ToggleRight");
export const Trash2 = make(Delete02Icon, "Trash2");
export const Triangle = make(TriangleIcon, "Triangle");
export const Type = make(TypeIcon, "Type");
export const Underline = make(UnderlineIcon, "Underline");
export const Undo2 = make(Undo02Icon, "Undo2");
export const CornerDownRight = make(CornerDownRightIcon, "CornerDownRight");
export const Ungroup = make(UngroupIcon, "Ungroup");
export const Unlink = make(UnlinkIcon, "Unlink");
export const Unlock = make(SquareUnlock02Icon, "Unlock");
export const Upload = make(UploadIcon, "Upload");
export const Video = make(VideoIcon, "Video");
export const WandSparkles = make(WandSparklesIcon, "WandSparkles");
export const Waves = make(WavesIcon, "Waves");
export const WrapText = make(TextWrapIcon, "WrapText");
export const X = make(XIcon, "X");
export const ZoomIn = make(ZoomInIcon, "ZoomIn");
export const ZoomOut = make(ZoomOutIcon, "ZoomOut");
export { Check as CheckIcon, ChevronDown as ChevronDownIcon, Minus as MinusIcon };
export const Scale = make(SquareArrowExpand01Icon, "Scale");
export const FlipHorizontal = make(FlipHorizontalIcon, "FlipHorizontal");
export const FlipVertical = make(FlipVerticalIcon, "FlipVertical");
export const Pipette = make(PipetteIcon, "Pipette");
export const Mic = make(Mic01Icon, "Mic");
export const ImageUp = make(ImageUploadIcon, "ImageUp");
export const Ruler = make(RulerIcon, "Ruler");
export const SearchReplace = make(SearchReplaceIcon, "SearchReplace");
export const PixelGrid = make(GridIcon, "PixelGrid");
export const Outline = make(SquareDashedIcon, "Outline");
export const SelectMatching = make(CursorMagicSelection02Icon, "SelectMatching");
export const CollapseAll = make(UnfoldLessIcon, "CollapseAll");
export const FileCode = make(FileCodeIcon, "FileCode");
export const Tidy = make(DashboardSquare02Icon, "Tidy");
export const ChevronUp = make(ChevronUpIcon, "ChevronUp");
export const SelectAll = make(SquareDashedIcon, "SelectAll");
export const PaintBucket = make(PaintBucketIcon, "PaintBucket");
export const StrokeSquare = make(BorderFullIcon, "StrokeSquare");
export const TextFont = make(TextFontIcon, "TextFont");
export const ArrowDownRight = make(ArrowDownRight01Icon, "ArrowDownRight");
export const ArrowUpLeft = make(ArrowUpLeft01Icon, "ArrowUpLeft");
export const ArrowUpDown = make(ArrowUpDownIcon, "ArrowUpDown");
export const Move = make(ArrowAllDirectionIcon, "Move");
export const ZoomToArea = make(ZoomInAreaIcon, "ZoomToArea");
export const ZoomActual = make(PercentSquareIcon, "ZoomActual");
export const MouseScroll = make(MouseScroll01Icon, "MouseScroll");
export const Sun = make(Sun01Icon, "Sun");
export const Moon = make(Moon02Icon, "Moon");
export const Info = make(InformationCircleIcon, "Info");
export const Design = make(PaintBoardIcon, "Design");
export const Panels = make(Layout01Icon, "Panels");
export const InterfaceScale = make(Resize02Icon, "InterfaceScale");
