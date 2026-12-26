/**
 * Preview: a frame as a real web page in an iframe, at real device widths,
 * so its @media rules apply exactly as in a browser. Layers with prototype
 * links (data-link) navigate between frames on click, with their transition.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ExternalLink, X } from "@/ui/icons";
import { Button } from "@/ui/button";
import { Select } from "@/ui/select";
import { Segmented } from "@/ui/segmented";
import { Dialog } from "../../dialogs/Dialog";
import { exportFramePage, frameInfo, framesOnPage, getNode, listPages, tokensCss, isBoard } from "@forma/core";
import { framesBase } from "../../lib/api";
import { doc } from "../../state/doc";
import { useEditor } from "../../state/store";
import { useChanges } from "../../state/changes";

export function openPreview(frameId: string) {
  useEditor.getState().set({ dialog: "preview", previewFrame: frameId });
}

/** Device sizes: the width lays the page out, the height is the window it's seen through. */
const DEVICES = [
  { label: "Mobile", width: 390, height: 844 },
  { label: "Tablet", width: 768, height: 1024 },
  { label: "Laptop", width: 1280, height: 800 },
  { label: "Desktop", width: 1440, height: 900 },
];

/**
 * Prototype transitions. The keyframes (styles/index.css) move with `translate`, so they
 * combine with the device's `transform: scale()`; with reduced motion the new frame just appears.
 */
const TRANSITIONS: Record<string, string> = {
  dissolve: "motion-safe:animate-[preview-dissolve_0.3s_ease-out]",
  "slide-left": "motion-safe:animate-[preview-slide-left_0.3s_ease-out]",
  "slide-right": "motion-safe:animate-[preview-slide-right_0.3s_ease-out]",
  "slide-up": "motion-safe:animate-[preview-slide-up_0.3s_ease-out]",
};

export function pageHtml(frameId: string) {
  const html = exportFramePage(doc, frameId, { tokens: tokensCss(doc), fluid: true, prototype: true });
  return html.replace("<head>", `<head>\n<base href="${framesBase()}">`).replace("</style>", "[data-link] { cursor: pointer; }\n</style>");
}

/** The frame being shown and those before it, and following the links between them. */
export function usePlayer() {
  const start = useEditor((s) => s.previewFrame);
  useChanges(["any"]); // live: edits show up in the preview
  const [frame, setFrame] = useState(start);
  const [history, setHistory] = useState<string[]>([]);
  const [anim, setAnim] = useState("");
  const iframe = useRef<HTMLIFrameElement>(null);
  useEffect(() => setFrame(start), [start]);

  const valid = frame && isBoard(getNode(doc, frame)) ? frame : null;
  const navigate = (to: string, transition: string) => {
    if (!isBoard(getNode(doc, to)) || !valid) return;
    setHistory((h) => [...h, valid]);
    setAnim(TRANSITIONS[transition] ?? "");
    setFrame(to);
  };

  // Clicks inside the page: follow prototype links (and never leave the preview through real links).
  const onLoad = () => {
    const d = iframe.current?.contentDocument;
    if (!d) return;
    d.addEventListener("click", (e) => {
      const target = e.target as Element | null;
      if (target?.closest("a[href], button, input, label")) e.preventDefault();
      const link = target?.closest("[data-link]");
      if (link) navigate(link.getAttribute("data-link")!, link.getAttribute("data-link-transition") ?? "instant");
    });
    d.addEventListener("submit", (e) => e.preventDefault());
  };
  return {
    /** Null: it no longer exists. */
    frame: valid,
    iframe,
    onLoad,
    /** The transition's class. */
    anim,
    /** Go to a frame picked by hand: the way there is forgotten. */
    pick: (id: string) => {
      setHistory([]);
      setAnim("");
      setFrame(id);
    },
    /** To the frame before (undefined: there's none). */
    back: history.length
      ? () => {
          setHistory(history.slice(0, -1));
          setAnim("");
          setFrame(history[history.length - 1]);
        }
      : undefined,
  };
}

export const closePreview = () => useEditor.getState().set({ dialog: null, previewFrame: null });

export function PreviewDialog() {
  const { frame: valid, iframe, onLoad, anim, pick, back } = usePlayer();
  const [width, setWidth] = useState<number | null>(null);
  const [stage, setStage] = useState({ w: 0, h: 0 });

  useEffect(() => {
    if (valid && width === null) setWidth(frameInfo(doc, valid).width ?? 1440);
  }, [valid, width]);
  // A callback ref: the dialog's portal mounts the stage after this component's first effects.
  const stageRef = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const ro = new ResizeObserver(() => setStage({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const w = width ?? 1440;
  const scale = stage.w ? Math.min(1, (stage.w - 32) / w) : 1;
  // The window's height: the frame's own at its own width (so it looks as on the canvas: a page fills
  // the window, and a taller window would stretch it), a device's at a device width. At most the stage's.
  const info = valid ? frameInfo(doc, valid) : null;
  const view = (info?.width === w ? info.height : DEVICES.find((d) => d.width === w)?.height) ?? info?.height;
  const room = (stage.h - 32) / scale;
  const h = view ? Math.min(view, room) : room;
  const frames = listPages(doc).flatMap((p) =>
    framesOnPage(doc, p.id).map((f) => ({ id: f, label: `${p.name} / ${frameInfo(doc, f).name}` })),
  );

  return (
    <Dialog title="Preview" onClose={closePreview} variant="fullscreen" className="preview">
      <div
        className="preview-bar titlebar-end window-drag flex flex-none flex-wrap items-center gap-2 border-b bg-background py-2 pr-3 pl-3 [html[data-desktop=darwin]:not([data-fullscreen])_&]:pl-[80px]"
        role="group"
        aria-label="Preview controls"
      >
        <Button variant="ghost" size="icon" aria-label="Back" title="Back" disabled={!back} onClick={back}>
          <ArrowLeft className="size-4" />
        </Button>
        <Select
          className="preview-frames w-60"
          value={valid ?? null}
          label="Frame"
          data-autofocus
          options={frames.map((f) => ({ value: f.id, label: f.label }))}
          onChange={pick}
        />
        <Segmented
          label="Device width"
          className="w-80 max-w-full"
          value={String(w)}
          options={DEVICES.map((d) => ({ value: String(d.width), label: d.label }))}
          onChange={(v) => setWidth(Number(v))}
        />
        <label
          className="preview-width flex h-7 w-23 items-center rounded-md border border-transparent bg-muted transition-colors hover:border-border focus-within:border-ring focus-within:bg-background"
          title="Width in CSS pixels"
        >
          <span className="grid h-full w-6 flex-none place-items-center text-2xs text-muted-foreground select-none">W</span>
          <input
            className="h-full min-w-0 flex-1 bg-transparent pr-2 text-xs tabular-nums outline-none"
            type="number"
            min={240}
            max={3840}
            value={w}
            onChange={(e) => setWidth(Math.max(240, Math.min(3840, Number(e.target.value) || 240)))}
          />
        </label>
        <span className="flex-1" />
        {valid && (
          <Button
            variant="ghost"
            onClick={() => {
              const url = URL.createObjectURL(new Blob([pageHtml(valid)], { type: "text/html" }));
              window.open(url, "_blank", "noopener");
              setTimeout(() => URL.revokeObjectURL(url), 60_000);
            }}
          >
            <ExternalLink aria-hidden /> Open in tab
          </Button>
        )}
        <Button variant="ghost" size="icon" aria-label="Close preview" title="Close (Esc)" onClick={closePreview}>
          <X className="size-4" />
        </Button>
      </div>
      <div className="preview-stage flex min-h-0 flex-1 justify-center overflow-hidden p-4" ref={stageRef}>
        {valid ? (
          <div
            className={`preview-device flex-none origin-top bg-white shadow-overlay ${anim}`}
            key={valid}
            style={{ width: w, height: h, transform: `scale(${scale})` }}
          >
            {/* Same origin so the player can follow clicks. The page has no scripts: design HTML is
                sanitized on output, and srcdoc frames inherit the editor's CSP (script-src 'self'). */}
            <iframe ref={iframe} className="block size-full border-0" title="Frame preview" srcDoc={pageHtml(valid)} onLoad={onLoad} />
          </div>
        ) : (
          <p className="m-auto text-muted-foreground">That frame no longer exists.</p>
        )}
      </div>
    </Dialog>
  );
}
