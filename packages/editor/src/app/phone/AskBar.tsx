/**
 * The phone's bottom bar: the layers, the comments, and the way to ask the AI, which says what it's doing while it
 * works. It makes room for the sheets.
 */
import { Layers, MessageSquare, Mic, Sparkle, Square } from "@/ui/icons";
import { cn } from "@/lib/utils";
import { Button } from "@/ui/button";
import { app } from "../../lib/app";
import { useDraft } from "../../panels/chat/draft";
import { speak } from "../../panels/chat/incoming";
import { useUnreadCount } from "../../panels/comments/unread";
import { useChat } from "../../panels/chat/store";
import { useChanges } from "../../state/changes";
import { currentFrames } from "../../state/page";
import { useEditor } from "../../state/store";

const ICON = "size-10 rounded-xl [&_svg:not([class*='size-'])]:size-5";

/** Open the chat; `typing`: with the keyboard up, to write a message. */
export function openChat(typing: boolean) {
  const { set, chatFocusRequest } = useEditor.getState();
  set({ chatOpen: true, ...(typing ? { chatFocusRequest: chatFocusRequest + 1 } : {}) });
}

function AskField() {
  const busy = useChat((s) => s.busy);
  const unseen = useEditor((s) => s.chatUnseen);
  // What was typed and not sent yet.
  const draft = useDraft((d) => d.text.trim());
  const doing = useEditor((s) => s.agentStatus.find((a) => a.working)?.label || s.agentStatus[0]?.label);
  useChanges(["structure"]);
  const empty = currentFrames().length === 0;
  const news = unseen && "The AI has answered";
  const text = busy ? doing || "Working…" : news || draft || (empty ? "Describe a design" : "Ask for a change");
  const dictate = app && !busy && app.can("dictate");
  return (
    <div className="flex h-10 min-w-0 flex-1 items-center rounded-xl bg-muted">
      <button
        type="button"
        // `ask-field`: a test hook.
        className="ask-field flex h-full min-w-0 flex-1 items-center gap-2 rounded-xl pr-1 pl-3 text-left text-sm outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring active:bg-foreground/5"
        onClick={() => openChat(!busy && !unseen)}
      >
        <Sparkle className={cn("size-4 flex-none text-ai", busy && "pulse animate-pulse motion-reduce:animate-none")} aria-hidden />
        <span className={cn("min-w-0 truncate", (busy || !(unseen || draft)) && "text-muted-foreground", unseen && !busy && "font-medium")}>
          {text}
        </span>
        {unseen && !busy && <span className="size-2 flex-none rounded-full bg-ai" aria-hidden />}
      </button>
      {busy && (
        <Button
          variant="ghost"
          size="icon"
          className="mr-0.5 size-9 rounded-lg"
          aria-label="Stop"
          onClick={() => useChat.getState().stop()}
        >
          <Square className="size-3 fill-current" />
        </Button>
      )}
      {dictate && (
        <Button
          variant="ghost"
          size="icon"
          className="mr-0.5 size-9 rounded-lg text-muted-foreground [&_svg:not([class*='size-'])]:size-4.5"
          aria-label="Speak"
          onClick={() => {
            openChat(false);
            void speak();
          }}
        >
          <Mic />
        </Button>
      )}
    </div>
  );
}

export function AskBar({ shown }: { shown: boolean }) {
  const chat = useEditor((s) => s.features.chat && s.me?.role !== "view");
  const unread = useUnreadCount();
  const { set } = useEditor.getState();
  return (
    <div
      className={cn(
        // `ask-bar`: a test hook.
        "ask-bar absolute inset-x-2.5 bottom-[calc(var(--safe-bottom)+(--spacing(2.5)))] z-30 mx-auto flex max-w-md items-center gap-0.5 rounded-2xl bg-popover p-1.5 text-popover-foreground shadow-overlay",
        "transition-[translate,opacity] duration-200 ease-out motion-reduce:translate-y-0",
        !shown && "pointer-events-none translate-y-4 opacity-0",
        !chat && "w-fit",
      )}
      role="toolbar"
      aria-label="Tools"
      inert={!shown}
    >
      <Button variant="ghost" size="icon" className={ICON} aria-label="Pages and layers" onClick={() => set({ layersOpen: true })}>
        <Layers />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className={cn(ICON, "relative", chat && "mr-1")}
        aria-label={unread ? `Comments, ${unread} unread` : "Comments"}
        onClick={() => set({ commentsOpen: true })}
      >
        <MessageSquare />
        {unread > 0 && <span className="absolute top-2 right-2 size-2 rounded-full bg-destructive ring-2 ring-popover" aria-hidden />}
      </Button>
      {chat && <AskField />}
    </div>
  );
}
