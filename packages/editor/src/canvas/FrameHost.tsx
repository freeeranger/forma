import { useLayoutEffect, useRef } from "react";
import { frameInfo, getNode } from "@design/core";
import { doc } from "../doc";
import { useEditor } from "../state";
import { attachFrame, detachFrame } from "./renderer";
import { isHidden } from "./selection";

/** One frame on the canvas: a positioned host whose shadow root the renderer fills. */
export function FrameHost({ id }: { id: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEditor((s) => s.version); // position and name come from the doc
  const zoom = useEditor((s) => s.camera.zoom);
  const selected = useEditor((s) => s.selection.includes(id));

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
        style={{ left: info.x, top: info.y, fontSize: 11 / zoom, paddingBottom: 6 / zoom, maxWidth: (info.width ?? 400) }}
      >
        {info.name}
      </div>
      <div ref={ref} className="frame-host absolute shadow-[0_0_0_1px_rgb(0_0_0/0.06),0_2px_12px_rgb(0_0_0/0.06)]" style={{ left: info.x, top: info.y }} />
    </>
  );
}
