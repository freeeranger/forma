/**
 * Form controls and video, inserted from the toolbar's Insert menu. They're the real HTML
 * elements (input, textarea, select, checkbox, radio, range, button, video), styled inline, so
 * they work in preview and come out as working code. They go into the selected container (or
 * the selected layer's parent), else the frame in the middle of the view, else a new frame.
 */
import { createFrame, getNode, parentOf, pasteHTML, setStyles } from "@design/core";
import { doc, LOCAL, undoManager } from "../state/doc";
import { useEditor } from "../state/store";
import { elementChildren, hitAtPoint, isContainer } from "../canvas/selection";
import { frameHosts } from "../canvas/renderer";
import { spotIn } from "../canvas/gestures";
import { toWorld, viewportEl } from "../canvas/geometry";

export type ElementKind = "input" | "textarea" | "select" | "checkbox" | "radio" | "toggle" | "range" | "button" | "video";

const FIELD =
  "height: 40px; padding: 0 12px; border: 1px solid #cbd5e1; border-radius: 8px; background: #ffffff; font-size: 14px; color: #0f172a";
const LABEL = "display: flex; flex-direction: column; gap: 6px; width: 280px; font-size: 13px; font-weight: 500; color: #334155";
const CHEVRON = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%2364748b' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E") right 10px center / 16px no-repeat`;

export const ELEMENTS: { kind: ElementKind; label: string; html: string }[] = [
  {
    kind: "input",
    label: "Text field",
    html: `<label data-name="Text field" style="${LABEL}"><span data-name="Label">Email</span><input data-name="Input" type="email" placeholder="you@example.com" style="${FIELD}"></label>`,
  },
  {
    kind: "textarea",
    label: "Text area",
    html: `<label data-name="Text area" style="${LABEL}"><span data-name="Label">Message</span><textarea data-name="Input" rows="4" placeholder="Write a message…" style="${FIELD}; height: auto; padding: 10px 12px; resize: vertical; font-family: inherit; line-height: 1.5"></textarea></label>`,
  },
  {
    kind: "select",
    label: "Dropdown",
    html: `<label data-name="Dropdown" style="${LABEL}"><span data-name="Label">Country</span><select data-name="Select" style="${FIELD}; appearance: none; padding-right: 36px; background: #ffffff ${CHEVRON}"><option>United States</option><option>Canada</option><option>United Kingdom</option></select></label>`,
  },
  {
    kind: "checkbox",
    label: "Checkbox",
    html: `<label data-name="Checkbox" style="display: flex; align-items: center; gap: 8px; font-size: 14px; color: #0f172a"><input type="checkbox" checked style="width: 16px; height: 16px; margin: 0; accent-color: #2563eb"><span data-name="Label">Remember me</span></label>`,
  },
  {
    kind: "radio",
    label: "Radio buttons",
    html: `<div data-name="Radio group" role="radiogroup" style="display: flex; flex-direction: column; gap: 8px; font-size: 14px; color: #0f172a"><label data-name="Option" style="display: flex; align-items: center; gap: 8px"><input type="radio" name="plan" checked style="width: 16px; height: 16px; margin: 0; accent-color: #2563eb"><span data-name="Label">Monthly</span></label><label data-name="Option" style="display: flex; align-items: center; gap: 8px"><input type="radio" name="plan" style="width: 16px; height: 16px; margin: 0; accent-color: #2563eb"><span data-name="Label">Yearly</span></label></div>`,
  },
  {
    kind: "toggle",
    label: "Toggle",
    html: `<label data-name="Toggle" style="display: flex; align-items: center; gap: 10px; font-size: 14px; color: #0f172a"><span data-name="Switch" role="switch" aria-checked="true" style="display: flex; justify-content: flex-end; width: 40px; height: 24px; padding: 2px; border-radius: 999px; background: #2563eb"><span data-name="Knob" style="width: 20px; height: 20px; border-radius: 50%; background: #ffffff; box-shadow: 0 1px 2px rgba(15, 23, 42, 0.3)"></span></span><span data-name="Label">Notifications</span></label>`,
  },
  {
    kind: "range",
    label: "Slider",
    html: `<input data-name="Slider" type="range" min="0" max="100" value="60" style="width: 240px; accent-color: #2563eb">`,
  },
  {
    kind: "button",
    label: "Button",
    html: `<button data-name="Button" style="padding: 10px 18px; border-radius: 8px; background: #2563eb; color: #ffffff; font-size: 14px; font-weight: 600" data-style-hover="background: #1d4ed8">Continue</button>`,
  },
  {
    kind: "video",
    label: "Video",
    html: `<video data-name="Video" controls muted playsinline preload="metadata" style="width: 480px; height: 270px; border-radius: 12px; background: #0f172a; object-fit: cover"></video>`,
  },
];

/** Where an inserted element goes: a container from the selection, else the frame in the middle of the view. */
function target(): string | null {
  const st = useEditor.getState();
  const sel = st.selection[0];
  if (sel && getNode(doc, sel)) {
    if (isContainer(sel)) return sel;
    const p = parentOf(getNode(doc, sel)!);
    if (p) return p;
  }
  const r = viewportEl().getBoundingClientRect();
  const hit = hitAtPoint(r.left + r.width / 2, r.top + r.height / 2, frameHosts());
  if (!hit) return null;
  let cur: string | null = hit;
  while (cur && !isContainer(cur)) cur = parentOf(getNode(doc, cur)!);
  return cur;
}

export function insertElement(kind: ElementKind, html = ELEMENTS.find((e) => e.kind === kind)!.html): string | null {
  const st = useEditor.getState();
  const container = target();
  let id: string | null = null;
  if (container) {
    const vr = viewportEl().getBoundingClientRect();
    // Otherwise placed in the middle of the view.
    const spot = spotIn(container, { x: vr.width / 2, y: vr.height / 2 });
    // In a layout, new elements go at the end (inserting one after another keeps their order).
    if (spot.index !== undefined) id = pasteHTML(doc, html, { parentId: container }, LOCAL).ids[0] ?? null;
    else {
      const left = Math.max(0, spot.absolute!.left),
        top = Math.max(0, spot.absolute!.top);
      const placed = html.replace(/style="/, `style="position: absolute; left: ${left}px; top: ${top}px; `);
      id = pasteHTML(doc, placed, { parentId: container }, LOCAL).ids[0] ?? null;
    }
  } else {
    const vr = viewportEl().getBoundingClientRect();
    const w = toWorld(vr.width / 2 - 200 * st.camera.zoom, vr.height / 2 - 100 * st.camera.zoom);
    const {
      ids: [frame],
    } = createFrame(
      doc,
      {
        name: ELEMENTS.find((e) => e.kind === kind)!.label,
        html,
        x: Math.round(w.x),
        y: Math.round(w.y),
        width: kind === "video" ? 528 : 400,
        background: "#ffffff",
        page: st.page ?? undefined,
      },
      LOCAL,
    );
    // A new frame gets some room around its element.
    setStyles(doc, [frame], { padding: "24px" }, LOCAL);
    id = elementChildren(frame)[0] ?? frame;
  }
  if (id) st.select(id);
  undoManager.stopCapturing();
  return id;
}
