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
        className={"frame-label" + (selected ? " is-selected" : "") + (isHidden(id) ? " is-hidden" : "")}
        data-frame-label={id}
        style={{ left: info.x, top: info.y, fontSize: 11 / zoom, paddingBottom: 6 / zoom, maxWidth: (info.width ?? 400) }}
      >
        {info.name}
      </div>
      <div ref={ref} className="frame-host" style={{ left: info.x, top: info.y }} />
    </>
  );
}
