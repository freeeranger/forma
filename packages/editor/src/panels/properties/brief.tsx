/**
 * The design brief in the Design tab when nothing is selected: the brief is what
 * steers the AI most (agents and the chat read it first), so it stays in sight
 * and one click from editing.
 */
import { briefText } from "@design/core";
import { FileText } from "lucide-react";
import { doc } from "../../state/doc";
import { canEdit, useEditor } from "../../state/store";
import { Button } from "../../ui/button";
import { useChanges } from "../../state/changes";

export function BriefSection() {
  useChanges(["brief"]);
  const text = briefText(doc).trim();
  const open = () => useEditor.getState().set({ dialog: "brief" });
  return (
    // `brief-section`: a test hook.
    <section className="brief-section mx-3 mt-3 flex flex-col gap-1.5 rounded-lg border p-3" aria-labelledby="brief-title">
      <div className="flex items-center gap-1.5">
        <FileText className="size-3.5 text-muted-foreground" aria-hidden />
        <h3 id="brief-title" className="m-0 mr-auto text-xs font-semibold">
          Design brief
        </h3>
        {canEdit() && (
          <Button variant="ghost" size="xs" onClick={open}>
            {text ? "Edit" : "Write"}
          </Button>
        )}
      </div>
      {text ? (
        <p className="m-0 line-clamp-5 text-xs whitespace-pre-line text-muted-foreground">{text.replace(/^#+\s*/gm, "")}</p>
      ) : (
        <p className="m-0 text-xs text-muted-foreground">
          What this design is for, who it's for, the brand and the rules. The AI reads it before it designs.
        </p>
      )}
    </section>
  );
}
