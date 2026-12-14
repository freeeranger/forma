/**
 * Under a reply that changed the design (a checkpoint, as in AI Elements): what
 * the turn did ("Made Landing", "Changed CTA"), "Show" (go to it, select and
 * frame it) and, for the latest AI change, "Undo" / "Redo" right there, so
 * reviewing a turn doesn't mean hunting on the canvas or in the panel header.
 */
import { Layers, Redo2, Undo2 } from "lucide-react";
import { agentUndo, showLayers } from "../../../state/doc";
import { useEditor } from "../../../state/store";
import { Button } from "../../../ui/button";
import { useChat, type Item } from "../store";
import { describeTurn, showTargets } from "../turn";
import { useChanges } from "../../../state/changes";

export function TurnChanges({ item, latest }: { item: Extract<Item, { role: "assistant" }>; latest: boolean }) {
  useChanges(["structure"]);
  const history = useEditor((s) => s.agentHistory);
  const { id, undone } = item;
  const targets = undone ? [] : showTargets(item);
  const said = describeTurn(item);
  // Undo and redo work on the AI's most recent change only, and only when that's this chat's turn.
  const canUndo = latest && !undone && !!history.undo?.startsWith("Chat:");
  const canRedo = latest && undone && !!history.redo?.startsWith("Chat:");
  return (
    // `chat-changes`: a test hook.
    <div className="chat-changes flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground animate-in fade-in-0 duration-300">
      <Layers className="size-3.5 flex-none" aria-hidden />
      <span className="chat-changes-text min-w-0 truncate" title={undone ? undefined : said}>
        {undone ? `${said} · undone` : targets.length === 0 ? "Its changes were undone or removed" : said}
      </span>
      <span className="h-px min-w-2 flex-1 bg-border" aria-hidden />
      {targets.length > 0 && (
        <Button
          variant="ghost"
          size="sm"
          className="h-6 flex-none px-2 text-xs"
          title="Select them and bring them into view"
          onClick={() => showLayers(targets)}
        >
          Show
        </Button>
      )}
      {canUndo && (
        <Button
          variant="ghost"
          size="sm"
          className="h-6 flex-none px-2 text-xs text-ai hover:bg-ai-soft hover:text-ai"
          onClick={() => {
            agentUndo();
            useChat.getState().setUndone(id, true);
          }}
        >
          <Undo2 /> Undo
        </Button>
      )}
      {canRedo && (
        <Button
          variant="ghost"
          size="sm"
          className="h-6 flex-none px-2 text-xs text-ai hover:bg-ai-soft hover:text-ai"
          onClick={() => {
            agentUndo(true);
            useChat.getState().setUndone(id, false);
          }}
        >
          <Redo2 /> Redo
        </Button>
      )}
    </div>
  );
}
