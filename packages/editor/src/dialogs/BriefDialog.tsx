/**
 * The design brief (design.md): what the design is for, the brand and the
 * rules to keep. Agents read it before designing, so writing it down here
 * steers every agent that works on the file.
 */
import { useEffect, useState } from "react";
import { briefText, setBrief } from "@forma/core";
import { doc, LOCAL } from "../state/doc";
import { canEdit, useEditor } from "../state/store";
import { Button } from "@/ui/button";
import { Textarea } from "@/ui/textarea";
import { Dialog, DialogActions, Hint } from "./Dialog";
import { useChanges } from "../state/changes";

const PLACEHOLDER = `Who it's for, how it should feel, which colors and fonts to use, and what to avoid.

For example: a booking app for a small barber shop. Calm and a little old-fashioned, dark green on cream, large text, no stock photos.`;

export function BriefDialog() {
  useChanges(["brief"]);
  const current = briefText(doc);
  const [draft, setDraft] = useState(current);
  const [base, setBase] = useState(current);
  const close = () => useEditor.getState().set({ dialog: null });
  const editable = canEdit();
  // Someone else (an agent, a collaborator) changed it while it's open and we haven't typed: follow along.
  // biome-ignore lint/correctness/useExhaustiveDependencies: adopts a change from elsewhere only when it arrives, not on every keystroke
  useEffect(() => {
    if (draft === base && current !== base) {
      setDraft(current);
      setBase(current);
    }
  }, [current]);

  return (
    <Dialog title="Design brief" description="The AI reads this before every change." onClose={close} wide>
      <Textarea
        className="max-h-[55dvh] min-h-60 flex-none px-3 py-2.5 text-sm/relaxed phone:max-h-[45dvh] phone:min-h-44 phone-wide:min-h-30"
        value={draft}
        placeholder={PLACEHOLDER}
        readOnly={!editable}
        aria-label="Design brief"
        data-autofocus
        onChange={(e) => setDraft(e.target.value)}
      />
      {draft !== current && current !== base && <Hint small>Changed elsewhere while you were editing. Saving replaces that version.</Hint>}
      <DialogActions>
        <Button variant="outline" data-cancel onClick={close}>
          {editable ? "Cancel" : "Close"}
        </Button>
        {editable && (
          <Button
            disabled={draft === current}
            onClick={() => {
              setBrief(doc, draft, LOCAL);
              useEditor.getState().notify("Brief saved");
              close();
            }}
          >
            Save
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
