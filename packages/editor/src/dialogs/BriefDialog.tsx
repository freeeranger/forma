/**
 * The design brief (design.md): what the design is for, the brand and the
 * rules to keep. Agents read it before designing, so writing it down here
 * steers every agent that works on the file.
 */
import { useEffect, useState } from "react";
import { briefText, setBrief } from "@design/core";
import { doc, LOCAL } from "../doc";
import { canEdit, useEditor } from "../state";
import { Dialog } from "./Dialog";

const PLACEHOLDER = `What is this design for, and who is it for?

Brand: personality, voice, what to avoid
Type: e.g. Fraunces for headings, Inter for text
Color: primary, accent, surfaces
Rules: e.g. 8px spacing grid, buttons are pills, photos are warm and natural`;

export function BriefDialog() {
  useEditor((s) => s.version);
  const current = briefText(doc);
  const [draft, setDraft] = useState(current);
  const [base, setBase] = useState(current);
  const close = () => useEditor.getState().set({ dialog: null });
  const editable = canEdit();
  // Someone else (an agent, a collaborator) changed it while it's open and we haven't typed: follow along.
  useEffect(() => {
    if (draft === base && current !== base) {
      setDraft(current);
      setBase(current);
    }
  }, [current]);

  return (
    <Dialog title="Design brief" onClose={close} wide>
      <p className="dialog-message">Notes for everyone working on this design. AI agents read it before they design, so they follow your brand and rules. Saved as design.md.</p>
      <textarea
        className="brief-text mono"
        value={draft}
        placeholder={PLACEHOLDER}
        readOnly={!editable}
        aria-label="Design brief"
        data-autofocus
        onChange={(e) => setDraft(e.target.value)}
      />
      {draft !== current && current !== base && <p className="hint small">Someone changed the brief while you were editing; saving replaces their version.</p>}
      <div className="row-end">
        <button className="btn" onClick={close}>{editable && draft !== base ? "Cancel" : "Close"}</button>
        {editable && (
          <button className="btn btn-primary" disabled={draft === current} onClick={() => {
            setBrief(doc, draft, LOCAL);
            useEditor.getState().notify("Brief saved");
            close();
          }}>Save</button>
        )}
      </div>
    </Dialog>
  );
}
