/**
 * Preview: a frame as a real web page in an iframe, at real device widths,
 * so its @media rules apply exactly as in a browser. Layers with prototype
 * links (data-link) navigate between frames on click, with their transition.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { trapTab } from "../../dialogs/Dialog";
import { ArrowLeft, ExternalLink, X } from "lucide-react";
import { exportFramePage, frameInfo, framesOnPage, getNode, isFrame, listPages, tokensCss } from "@design/core";
import { framesBase } from "../../api";
import { doc } from "../../doc";
import { useEditor } from "../../state";

export function openPreview(frameId: string) {
  useEditor.getState().set({ dialog: "preview", previewFrame: frameId });
}

const DEVICES = [
  { label: "Mobile", width: 390 },
  { label: "Tablet", width: 768 },
  { label: "Laptop", width: 1280 },
  { label: "Desktop", width: 1440 },
];

function pageHtml(frameId: string) {
  const html = exportFramePage(doc, frameId, { tokens: tokensCss(doc), fluid: true, prototype: true });
  return html.replace("<head>", `<head>\n<base href="${framesBase()}">`).replace(
    "</style>",
    "[data-link] { cursor: pointer; }\n</style>",
  );
}

export function PreviewDialog() {
  const start = useEditor((s) => s.previewFrame);
  useEditor((s) => s.version); // live: edits show up in the preview
  const [frame, setFrame] = useState(start);
  const [history, setHistory] = useState<string[]>([]);
  const [width, setWidth] = useState<number | null>(null);
  const [anim, setAnim] = useState("");
  const [stage, setStage] = useState({ w: 0, h: 0 });
  const iframe = useRef<HTMLIFrameElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const close = () => useEditor.getState().set({ dialog: null, previewFrame: null });

  useEffect(() => setFrame(start), [start]);
  useEffect(() => {
    if (frame && width === null) setWidth(frameInfo(doc, frame).width ?? 1440);
  }, [frame, width]);
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setStage({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    rootRef.current?.querySelector<HTMLElement>(".preview-frames select")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previous?.focus?.();
    };
  }, []);

  const valid = frame && isFrame(getNode(doc, frame)) ? frame : null;
  const navigate = (to: string, transition: string) => {
    if (!isFrame(getNode(doc, to)) || !valid) return;
    setHistory((h) => [...h, valid]);
    setAnim(transition === "instant" ? "" : `is-${transition}`);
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

  const w = width ?? 1440;
  const scale = stage.w ? Math.min(1, (stage.w - 32) / w) : 1;
  const frames = listPages(doc).flatMap((p) => framesOnPage(doc, p.id).map((f) => ({ id: f, label: `${p.name} / ${frameInfo(doc, f).name}` })));

  return (
    <div ref={rootRef} className="dialog-backdrop preview" role="dialog" aria-modal="true" aria-label="Preview" onKeyDown={(e) => trapTab(e, rootRef.current)}>
      <div className="preview-bar" role="group" aria-label="Preview controls">
        <button className="icon-btn" aria-label="Back" title="Back" disabled={!history.length} onClick={() => {
          const prev = history[history.length - 1];
          setHistory((h) => h.slice(0, -1));
          setAnim("");
          setFrame(prev);
        }}>
          <ArrowLeft size={16} />
        </button>
        <label className="field is-select preview-frames">
          <select value={valid ?? ""} aria-label="Frame" onChange={(e) => {
            setHistory([]);
            setAnim("");
            setFrame(e.target.value);
          }}>
            {frames.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
        </label>
        <div className="segmented" role="radiogroup" aria-label="Device width">
          {DEVICES.map((d) => (
            <button key={d.width} role="radio" aria-checked={w === d.width} className={w === d.width ? "is-active" : ""} onClick={() => setWidth(d.width)}>
              {d.label}
            </button>
          ))}
        </div>
        <label className="field preview-width" title="Width in CSS pixels">
          <span className="field-label">W</span>
          <input
            type="number"
            min={240}
            max={3840}
            value={w}
            onChange={(e) => setWidth(Math.max(240, Math.min(3840, Number(e.target.value) || 240)))}
            onKeyDown={(e) => e.stopPropagation()}
          />
        </label>
        <span className="spacer" />
        {valid && (
          <button className="btn btn-ghost" onClick={() => {
            const url = URL.createObjectURL(new Blob([pageHtml(valid)], { type: "text/html" }));
            window.open(url, "_blank", "noopener");
            setTimeout(() => URL.revokeObjectURL(url), 60_000);
          }}>
            <ExternalLink size={14} aria-hidden /> Open in tab
          </button>
        )}
        <button className="icon-btn" aria-label="Close preview" title="Close (Esc)" onClick={close}><X size={16} /></button>
      </div>
      <div className="preview-stage" ref={stageRef}>
        {valid ? (
          <div className={`preview-device ${anim}`} key={valid} style={{ width: w, height: (stage.h - 32) / scale, transform: `scale(${scale})` }}>
            {/* Same origin so the player can follow clicks. The page has no scripts: design HTML is
                sanitized on output, and srcdoc frames inherit the editor's CSP (script-src 'self'). */}
            <iframe ref={iframe} title="Frame preview" srcDoc={pageHtml(valid)} onLoad={onLoad} />
          </div>
        ) : <p className="hint">That frame no longer exists.</p>}
      </div>
    </div>
  );
}
