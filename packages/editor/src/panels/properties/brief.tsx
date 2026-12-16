/**
 * The design brief in the Design tab when nothing is selected: the brief is what
 * steers the AI most (agents and the chat read it first), so it stays in sight
 * and one click from editing.
 */
import { briefText } from "@design/core";
import { Pencil, Plus } from "@/ui/icons";
import { doc } from "../../state/doc";
import { canEdit, useEditor } from "../../state/store";
import { Button } from "../../ui/button";
import { useChanges } from "../../state/changes";

export function BriefSection() {
  useChanges(["brief"]);
  // A first heading that only repeats the title ("# Design brief") isn't shown.
  const text = briefText(doc)
    .trim()
    .replace(/^#\s*(design\s+)?brief\s*\n+/i, "");
  const open = () => useEditor.getState().set({ dialog: "brief" });
  return (
    // `brief-section`: a test hook.
    <section className="brief-section prop-section border-b px-3 pt-1.5 pb-3" aria-labelledby="brief-title">
      <header className="flex h-7 items-center justify-between gap-2">
        <h3 id="brief-title" className="truncate text-2xs font-semibold">
          Design brief
        </h3>
        {canEdit() && (
          <Button variant="ghost" size="xs" className="-mr-1" onClick={open}>
            {text ? <Pencil aria-hidden /> : <Plus aria-hidden />}
            {text ? "Edit" : "Write"}
          </Button>
        )}
      </header>
      {text ? (
        <p className="m-0 mt-1 line-clamp-4 text-xs whitespace-pre-line text-muted-foreground">{text.replace(/^#+\s*/gm, "")}</p>
      ) : (
        <p className="m-0 mt-1 text-xs text-muted-foreground">The AI reads it before every change.</p>
      )}
    </section>
  );
}
