/** Prototype tab: link layers to frames ("on click, go to…") and play the result. */
import { Play, X } from "lucide-react";
import { attrsOf, frameInfo, frameOf, framesOnPage, getNode, isFrame, layerName, listPages, nodesOf, setAttributes } from "@design/core";
import { doc, LOCAL, undoManager } from "../doc";
import { canEdit, useEditor } from "../state";
import { Row, Section, SelectField } from "./properties/controls";
import { openPreview } from "./preview/PreviewDialog";

const TRANSITIONS = [
  { value: "instant", label: "Instant" },
  { value: "dissolve", label: "Dissolve" },
  { value: "slide-left", label: "Slide left" },
  { value: "slide-right", label: "Slide right" },
  { value: "slide-up", label: "Slide up" },
];

function setLink(id: string, frame: string | null, transition?: string) {
  setAttributes(doc, id, {
    "data-link": frame,
    "data-link-transition": frame && transition && transition !== "instant" ? transition : null,
  }, LOCAL);
  undoManager.stopCapturing();
}

/** Every link in the design that points at `frameId`. */
function incomingLinks(frameId: string): string[] {
  const out: string[] = [];
  for (const [id, n] of nodesOf(doc).entries()) if (n.get("type") === "element" && attrsOf(n)?.get("data-link") === frameId) out.push(id);
  return out;
}

export function PrototypePanel() {
  useEditor((s) => s.version);
  const selection = useEditor((s) => s.selection);
  const page = useEditor((s) => s.page);
  const id = selection.length === 1 ? selection[0] : null;
  const n = id ? getNode(doc, id) : undefined;
  const editable = canEdit();
  const startFrame = (id && frameOf(doc, id)) || (page ? framesOnPage(doc, page)[0] : undefined);

  const frameOptions = [
    { value: "", label: "None" },
    ...listPages(doc).flatMap((p) => framesOnPage(doc, p.id).map((f) => ({ value: f, label: `${p.name} / ${frameInfo(doc, f).name}` }))),
  ];

  return (
    <div className="prototype-panel">
      <Section title="Preview">
        <p className="prop-note">Play frames in a browser frame at real device widths. Linked layers navigate on click.</p>
        <button className="btn btn-block" disabled={!startFrame} onClick={() => startFrame && openPreview(startFrame)}>
          <Play size={14} aria-hidden /> Preview {startFrame ? `“${frameInfo(doc, startFrame).name}”` : ""}
        </button>
      </Section>
      {n && n.get("type") === "element" && !isFrame(n) && (
        <Section title="Interaction">
          <p className="prop-note">On click, navigate to:</p>
          <Row cols={1}>
            <SelectField
              title="Destination frame"
              value={attrsOf(n)?.get("data-link") ?? ""}
              options={frameOptions.filter((o) => o.value !== frameOf(doc, id!))}
              onChange={(v) => editable && setLink(id!, v || null, attrsOf(n)?.get("data-link-transition"))}
            />
          </Row>
          {attrsOf(n)?.get("data-link") && (
            <Row cols={1}>
              <SelectField
                label="Animation"
                value={attrsOf(n)?.get("data-link-transition") ?? "instant"}
                options={TRANSITIONS}
                onChange={(v) => editable && setLink(id!, attrsOf(n)?.get("data-link") ?? null, v)}
              />
            </Row>
          )}
        </Section>
      )}
      {id && isFrame(n) && (
        <Section title="Links to this frame">
          {incomingLinks(id).length === 0 && <p className="prop-note">None yet. Select a layer and choose this frame as its destination.</p>}
          <ul className="link-list">
            {incomingLinks(id).map((l) => (
              <li key={l}>
                <button className="link-btn" onClick={() => useEditor.getState().select(l)}>{layerName(doc, l)}</button>
                {editable && (
                  <button className="icon-btn" aria-label={`Remove link from ${layerName(doc, l)}`} onClick={() => setLink(l, null)}><X size={12} /></button>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {!id && <p className="hint">Select a layer to make it a link. Arrows on the canvas show where links go.</p>}
    </div>
  );
}
