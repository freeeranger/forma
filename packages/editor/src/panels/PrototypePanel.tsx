/** Prototype tab: link layers to frames ("on click, go to…") and play the result. */
import { Link2, Play, X } from "lucide-react";
import { Button } from "@/ui/button";
import { attrsOf, frameInfo, frameOf, framesOnPage, getNode, isFrame, layerName, listPages, nodesOf, setAttributes } from "@design/core";
import { doc, LOCAL, undoManager } from "../state/doc";
import { canEdit, useEditor } from "../state/store";
import { IconButton, Note, Row, Section, SelectField } from "./properties/controls";
import { openPreview } from "./preview/PreviewDialog";
import { useChanges } from "../state/changes";

const TRANSITIONS = [
  { value: "instant", label: "Instant" },
  { value: "dissolve", label: "Dissolve" },
  { value: "slide-left", label: "Slide left" },
  { value: "slide-right", label: "Slide right" },
  { value: "slide-up", label: "Slide up" },
];

function setLink(id: string, frame: string | null, transition?: string) {
  setAttributes(
    doc,
    id,
    {
      "data-link": frame,
      "data-link-transition": frame && transition && transition !== "instant" ? transition : null,
    },
    LOCAL,
  );
  undoManager.stopCapturing();
}

/** Every link in the design that points at `frameId`. */
function incomingLinks(frameId: string): string[] {
  const out: string[] = [];
  for (const [id, n] of nodesOf(doc).entries()) if (n.get("type") === "element" && attrsOf(n)?.get("data-link") === frameId) out.push(id);
  return out;
}

export function PrototypePanel() {
  useChanges(["structure"]);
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
    <div className="flex flex-col">
      <Section title="Preview">
        <Note>Play frames in a browser frame at real device widths. Linked layers navigate on click.</Note>
        <Button variant="outline" className="w-full min-w-0" disabled={!startFrame} onClick={() => startFrame && openPreview(startFrame)}>
          <Play aria-hidden />
          <span className="truncate">Preview {startFrame ? `“${frameInfo(doc, startFrame).name}”` : ""}</span>
        </Button>
      </Section>
      {n && n.get("type") === "element" && !isFrame(n) && (
        <Section title="Interaction">
          <Note>On click, navigate to:</Note>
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
          {incomingLinks(id).length === 0 && <Note>None yet. Select a layer and choose this frame as its destination.</Note>}
          <ul className="-mx-1 flex flex-col">
            {incomingLinks(id).map((l) => (
              <li key={l} className="flex items-center gap-0.5">
                <Button variant="ghost" className="min-w-0 flex-1 justify-start font-normal" onClick={() => useEditor.getState().select(l)}>
                  <Link2 className="text-muted-foreground" aria-hidden />
                  <span className="truncate">{layerName(doc, l)}</span>
                </Button>
                {editable && (
                  <IconButton label={`Remove link from ${layerName(doc, l)}`} onClick={() => setLink(l, null)}>
                    <X className="size-3" />
                  </IconButton>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {!id && (
        <p className="px-3 pt-3 text-xs text-muted-foreground">
          Select a layer to make it a link. Arrows on the canvas show where links go.
        </p>
      )}
    </div>
  );
}
