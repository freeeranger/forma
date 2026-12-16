import { memo, useLayoutEffect, useRef, type CSSProperties } from "react";
import { frameInfo, getNode, isFree } from "@design/core";
import { doc } from "../state/doc";
import { useEditor } from "../state/store";
import { attachFrame, detachFrame } from "./renderer";
import { isHidden } from "./selection";
import { breakpointOf } from "@design/core";
import { breakpointPart, previewWidth } from "../state/styleTarget";
import { useChanges } from "../state/changes";
import { drawnZoomNow } from "./motion";
import { LABEL_PX, trackLabel } from "./labels";

/**
 * One frame on the canvas: a positioned host whose shadow root the renderer fills. A free layer (a text or
 * shape on the canvas itself) has the same host, without the frame's name label and shadow.
 * It re-renders only when its own place, name or selection changes (not on every doc
 * change or camera move: a design can have hundreds of frames).
 */
export const FrameHost = memo(function FrameHost({ id }: { id: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLDivElement>(null);
  // Position, size, name and visibility are the frame's own fields: re-render when they change.
  useChanges([`layer:${id}`]);
  const selected = useEditor((s) => s.selection.includes(id));
  // Drawn at a breakpoint's width while that breakpoint is being edited.
  const breakpoint = useEditor((s) =>
    s.breakpointFrame === id && previewWidth(id) !== undefined ? breakpointOf(breakpointPart(s.styleTarget) ?? "") : undefined,
  );

  useLayoutEffect(() => {
    const el = ref.current!;
    attachFrame(id, el);
    return () => detachFrame(id, el);
  }, [id]);

  const info = getNode(doc, id) ? frameInfo(doc, id) : undefined;
  const free = isFree(getNode(doc, id));
  const name = free ? undefined : info?.name;
  const max = breakpoint ? undefined : (info?.width ?? 400);
  useLayoutEffect(() => {
    if (name !== undefined && label.current) return trackLabel(label.current, name, max);
  }, [name, max]);

  if (!info) return null;
  return (
    <>
      {!free && (
        <div
          ref={label}
          className={
            "frame-label absolute cursor-default leading-[1.2] whitespace-nowrap select-none" +
            (selected ? " is-selected text-primary-text" : " text-muted-foreground") +
            (isHidden(id) ? " is-hidden opacity-45" : "")
          }
          data-frame-label={id}
          // Screen-size text for the drawn zoom (motion.ts). labels.ts updates --zoom and shortens long names, without re-rendering every frame's label.
          style={
            {
              // Above the frame: its bottom at the frame's top (the world has no height). Not with a transform
              // (translate -100%): 200 frames' worth of transforms are updated whenever the canvas moves.
              left: info.x,
              bottom: -info.y,
              fontSize: `calc(${LABEL_PX}px / var(--zoom))`,
              paddingBottom: "calc(6px / var(--zoom))",
              maxWidth: max,
              "--zoom": drawnZoomNow(),
            } as CSSProperties
          }
        >
          {/* Not clipped: a long name is shortened by labels.ts, see there. */}
          <span className="frame-name">
            {info.name}
            {breakpoint && (
              <span className="frame-breakpoint ml-[0.6em] rounded-[0.3em] bg-primary px-[0.45em] py-[0.1em] text-primary-foreground">
                {breakpoint.label} · {breakpoint.preview}
              </span>
            )}
          </span>
        </div>
      )}
      <div
        ref={ref}
        className={
          free ? "frame-host is-free absolute" : "frame-host absolute shadow-[0_0_0_1px_rgb(0_0_0/0.06),0_2px_12px_rgb(0_0_0/0.06)]"
        }
        style={{ left: info.x, top: info.y }}
      />
    </>
  );
});
