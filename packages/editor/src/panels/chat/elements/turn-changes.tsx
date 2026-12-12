/**
 * Under a reply that changed the design (a checkpoint, as in AI Elements): how many layers it touched, "Show"
 * (go to them, select and frame them) and, for the latest AI change, "Undo" /
 * "Redo" right there, so reviewing a turn doesn't mean hunting on the canvas
 * or in the top bar.
 */
import { getNode } from "@design/core";
import { Layers, Redo2, Undo2 } from "lucide-react";
import { agentUndo, doc, showLayers } from "../../../doc";
import { useEditor } from "../../../state";
import { Button } from "../../../ui/button";
import { useChat } from "../store";

export function TurnChanges({ id, changed, undone, latest }: { id: string; changed: string[]; undone?: boolean; latest: boolean }) {
  useEditor((s) => s.version);
  const history = useEditor((s) => s.agentHistory);
  const alive = changed.filter((c) => getNode(doc, c));
  const n = undone ? changed.length : alive.length;
  // Undo and redo work on the AI's most recent change only, and only when that's this chat's turn.
  const canUndo = latest && !undone && !!history.undo?.startsWith("Chat:");
  const canRedo = latest && undone && !!history.redo?.startsWith("Chat:");
  return (
    // `chat-changes`: a test hook.
    <div className="chat-changes flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground animate-in fade-in-0 duration-300">
      <Layers className="size-3.5 flex-none" aria-hidden />
      <span className="flex-none">
        {undone
          ? `Undid changes to ${n} layer${n === 1 ? "" : "s"}`
          : n === 0 ? "Its changes were undone or removed" : `Changed ${n} layer${n === 1 ? "" : "s"}`}
      </span>
      <span className="h-px min-w-0 flex-1 bg-border" aria-hidden />
      {!undone && alive.length > 0 && (
        <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" title="Select them and bring them into view" onClick={() => showLayers(alive)}>
          Show
        </Button>
      )}
      {canUndo && (
        <Button variant="ghost" size="sm" className="h-6 px-2 text-xs text-ai hover:bg-ai-soft hover:text-ai" onClick={() => {
          agentUndo();
          useChat.getState().setUndone(id, true);
        }}>
          <Undo2 /> Undo
        </Button>
      )}
      {canRedo && (
        <Button variant="ghost" size="sm" className="h-6 px-2 text-xs text-ai hover:bg-ai-soft hover:text-ai" onClick={() => {
          agentUndo(true);
          useChat.getState().setUndone(id, false);
        }}>
          <Redo2 /> Redo
        </Button>
      )}
    </div>
  );
}
