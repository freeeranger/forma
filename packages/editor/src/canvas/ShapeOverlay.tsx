/**
 * On-canvas feedback for shape tools: the boolean preview (what Union, Subtract… would make,
 * while you hover its button) and the shape builder's regions (outlined; the one under the
 * pointer filled; the ones a drag crossed filled in the accent, or red with Alt to delete).
 */
import { useEffect, useState } from "react";
import { useEditor } from "../state/store";
import { viewportEl } from "./geometry";
import { booleanPreview, builderFaces, builderHover, onBuilderChange, pathToScreen, spaceOf } from "./shapeBuilder";

export function ShapeOverlay() {
  const tool = useEditor((s) => s.tool);
  useEditor((s) => s.camera);
  useEditor((s) => s.version);
  useEditor((s) => s.selection);
  const [, tick] = useState(0);
  useEffect(() => onBuilderChange(() => tick((n) => n + 1)), []);
  useEffect(() => {
    if (tool !== "shapeBuilder") return;
    const move = (e: PointerEvent) => builderHover(e.clientX, e.clientY, e.altKey);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Alt") {
        const b = builderFaces();
        if (b && !b.picked.length) {
          b.deleting = e.type === "keydown";
          tick((n) => n + 1);
        }
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
    };
  }, [tool]);

  const vp = document.querySelector(".viewport") ? viewportEl().getBoundingClientRect() : null;
  if (!vp) return null;
  const origin = { x: vp.left, y: vp.top };

  const preview = booleanPreview();
  const b = tool === "shapeBuilder" ? builderFaces() : null;
  const space = b ? spaceOf(b.parent) : preview ? spaceOf(preview.parent) : null;
  if (!space || (!preview && !b)) return null;

  return (
    <svg className="shape-overlay pointer-events-none absolute inset-0 size-full overflow-visible" aria-hidden>
      <defs>
        <pattern id="shape-delete" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="6" height="6" className="fill-destructive/15" />
          <line x1="0" y1="0" x2="0" y2="6" className="stroke-destructive stroke-[1.5px]" />
        </pattern>
      </defs>
      {preview?.d && (
        <path
          className="boolean-preview fill-primary/25 stroke-primary stroke-[1.5px]"
          fillRule={preview.rule}
          d={pathToScreen(preview.d, space, origin)}
        />
      )}
      {b?.faces.faces.map((f, i) => {
        const picked = b.picked.includes(i);
        const hover = b.hover === i;
        const deleting = b.deleting;
        return (
          <path
            key={i}
            data-face={i}
            d={pathToScreen(f.d, space, origin)}
            fillRule="nonzero"
            className={
              "shape-face stroke-[1px] " +
              (picked || hover
                ? deleting
                  ? "stroke-destructive [fill:url(#shape-delete)]"
                  : picked
                    ? "fill-primary/40 stroke-primary"
                    : "fill-primary/20 stroke-primary"
                : "fill-transparent stroke-primary/60 [stroke-dasharray:3_3]")
            }
          />
        );
      })}
    </svg>
  );
}
