import { memo, useLayoutEffect, useRef, type CSSProperties } from "react";
import { frameInfo, getNode } from "@design/core";
import { doc } from "../doc";
import { useEditor } from "../state";
import { attachFrame, detachFrame } from "./renderer";
import { isHidden } from "./selection";
import { breakpointOf } from "@design/core";
import { previewWidth } from "../styleTarget";

/** What the host shows of its frame (place, size, name, hidden), as one comparable string. */
function frameKey(id: string): string {
  if (!getNode(doc, id)) return "";
  const f = frameInfo(doc, id);
  return `${f.x}\n${f.y}\n${f.width}\n${isHidden(id)}\n${f.name}`;
}

/**
 * One frame on the canvas: a positioned host whose shadow root the renderer fills.
 * It re-renders only when its own place, name or selection changes (not on every doc
 * change or camera move: a design can have hundreds of frames).
 */
export const FrameHost = memo(function FrameHost({ id }: { id: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const seen = useRef({ version: -1, key: "" });
  // Position and name come from the doc; re-read them once per doc change.
  useEditor((s) => {
    if (seen.current.version !== s.version) seen.current = { version: s.version, key: frameKey(id) };
    return seen.current.key;
  });
  const selected = useEditor((s) => s.selection.includes(id));
  // Drawn at a breakpoint's width while that breakpoint is being edited.
  const breakpoint = useEditor((s) => (s.breakpointFrame === id && previewWidth(id) !== undefined ? breakpointOf(s.styleTarget) : undefined));

  useLayoutEffect(() => {
    const el = ref.current!;
    attachFrame(id, el);
    return () => detachFrame(id, el);
  }, [id]);

  if (!getNode(doc, id)) return null;
  const info = frameInfo(doc, id);
  return (
    <>
      <div
        className={
          "frame-label absolute -translate-y-full cursor-default truncate leading-[1.2] select-none" +
          (selected ? " is-selected text-primary-text" : " text-muted-foreground") +
          (isHidden(id) ? " is-hidden opacity-45" : "")
        }
        data-frame-label={id}
        // Screen-size text. The canvas updates --zoom as the camera zooms, without re-rendering every frame's label.
        style={{
          left: info.x, top: info.y, fontSize: "calc(11px / var(--zoom))", paddingBottom: "calc(6px / var(--zoom))", maxWidth: breakpoint ? undefined : (info.width ?? 400),
          "--zoom": useEditor.getState().camera.zoom,
        } as CSSProperties}
      >
        {info.name}
        {breakpoint && (
          <span className="frame-breakpoint ml-[0.6em] rounded-[0.3em] bg-primary px-[0.45em] py-[0.1em] text-primary-foreground">
            {breakpoint.label} · {breakpoint.preview}
          </span>
        )}
      </div>
      <div ref={ref} className="frame-host absolute shadow-[0_0_0_1px_rgb(0_0_0/0.06),0_2px_12px_rgb(0_0_0/0.06)]" style={{ left: info.x, top: info.y }} />
    </>
  );
});
