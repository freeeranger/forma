/**
 * The top of the side column: the AI chat and the comments share it, and these switch between them.
 * Each panel puts its own actions after them.
 */
import { MessageSquare, Sparkle } from "@/ui/icons";
import { canEdit, useEditor } from "../state/store";
import { useUnreadCount } from "./comments/unread";

const TAB =
  "flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground outline-none " +
  "hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring aria-selected:bg-muted aria-selected:text-foreground";

export function SideTabs() {
  const comments = useEditor((s) => s.commentsOpen);
  const chat = useEditor((s) => s.features.chat) && canEdit();
  const unread = useUnreadCount();
  const st = useEditor.getState();
  return (
    <div className="side-tabs mr-auto flex min-w-0 items-center gap-0.5" role="tablist" aria-label="Side column">
      {chat && (
        <button type="button" role="tab" aria-selected={!comments} className={TAB} onClick={() => st.set({ chatOpen: true })}>
          <Sparkle className="size-3.5 text-ai" aria-hidden />
          AI
        </button>
      )}
      <button
        type="button"
        role="tab"
        aria-selected={comments}
        className={TAB}
        onClick={() => st.set({ commentsOpen: true, draftComment: null })}
      >
        <MessageSquare className="size-3.5" aria-hidden />
        Comments
        {unread > 0 && (
          <span className="h-3.5 min-w-3.5 rounded-full bg-primary px-1 text-center text-[9px] leading-3.5 font-bold text-primary-foreground">
            {unread > 9 ? "9+" : unread}
            <span className="sr-only"> unread</span>
          </span>
        )}
      </button>
    </div>
  );
}
