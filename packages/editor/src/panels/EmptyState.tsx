/**
 * The empty canvas: a prompt for the AI chat (type what you want; it goes to the chat, which opens
 * and sends it, and the prompt goes away) and, under it, the design brief the AI reads first. Connecting your own agent is
 * in Settings → Agents.
 */
import { useState, type KeyboardEvent } from "react";
import { ArrowUp, FileText } from "@/ui/icons";
import { briefText } from "@forma/core";
import { doc } from "../state/doc";
import { usePhone } from "../lib/phone";
import { canEdit, useEditor } from "../state/store";
import { useChanges } from "../state/changes";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { askChat } from "./chat/store";

/** Write or edit the design brief. */
function BriefButton() {
  useChanges(["structure"]);
  const has = !!briefText(doc).trim();
  return (
    <Button
      variant="ghost"
      size="sm"
      className="text-muted-foreground"
      title="The AI reads the brief before every change"
      onClick={() => useEditor.getState().set({ dialog: "brief" })}
    >
      <FileText aria-hidden /> {has ? "Edit brief" : "Add a brief"}
    </Button>
  );
}

export function EmptyState() {
  const phone = usePhone();
  const editable = canEdit();
  const chat = useEditor((s) => s.features.chat) && editable;
  const [text, setText] = useState("");
  // Once sent, the prompt lives in the chat (which opens, sets up if needed, then sends): the box goes away.
  const [sent, setSent] = useState(false);
  const startWith = (t: string) => {
    if (!t.trim()) return;
    askChat(t);
    setSent(true);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation();
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      startWith(text);
    }
  };

  if (sent) return null;
  return (
    <div
      className="empty-state absolute top-1/2 left-1/2 flex w-[min(560px,calc(100%-32px))] -translate-1/2 cursor-auto flex-col items-start gap-1.5"
      onPointerDown={(e) => e.stopPropagation()}
    >
      {chat && phone ? (
        // The bottom bar is where you ask.
        <div className="flex w-full flex-col items-center gap-1 text-center">
          <p className="m-0 text-base font-medium">What do you want to design?</p>
          <BriefButton />
        </div>
      ) : chat ? (
        <>
          <div className="relative w-full rounded-xl bg-background shadow-overlay">
            <Textarea
              aria-label="Describe a design"
              className="max-h-48 min-h-24 rounded-xl bg-transparent px-4 py-3.5 pr-14 text-base hover:border-transparent focus-visible:border-ring focus-visible:bg-transparent"
              placeholder="What do you want to design?"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKeyDown}
            />
            <Button
              size="icon"
              className="absolute right-3 bottom-3 rounded-full"
              aria-label="Start designing"
              title="Send to the AI chat (Enter)"
              disabled={!text.trim()}
              onClick={() => startWith(text)}
            >
              <ArrowUp />
            </Button>
          </div>
          <BriefButton />
        </>
      ) : (
        <p className="m-0 w-full rounded-xl bg-background px-4 py-3.5 text-sm text-muted-foreground shadow-overlay">
          {editable ? (
            <>
              Nothing here yet. Connect your agent in{" "}
              <Button
                variant="link"
                className="h-auto p-0 text-sm"
                onClick={() => useEditor.getState().set({ dialog: "settings", settingsSection: "agents" })}
              >
                Settings
              </Button>{" "}
              and ask it to design something.
            </>
          ) : (
            "Nothing on this page yet."
          )}
        </p>
      )}
    </div>
  );
}
