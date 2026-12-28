/** Comment mode's list, in the right panel: all comments on the current page (or the whole design), open or resolved. */
import { ZoomMenu } from "../../app/PanelActions";
import { useState } from "react";
import { X } from "@/ui/icons";
import { listComments, listPages, needsAI } from "@forma/core";
import { cn } from "@/lib/utils";
import { Button } from "@/ui/button";
import { Checkbox } from "@/ui/checkbox";
import { Segmented } from "@/ui/segmented";
import { doc } from "../../state/doc";
import { shownName } from "../../state/me";
import { useEditor } from "../../state/store";
import { CommentThread, Mention } from "./Thread";
import { isUnread, markAllRead, markRead, openThread, useUnreadCount } from "./unread";
import { useChanges } from "../../state/changes";

type Filter = "open" | "ai" | "resolved";

/** "Unread" has one color everywhere (pins too), distinct from the blue and purple pins. */
const UnreadDot = () => <span className="inline-block size-2 flex-none rounded-full bg-destructive" aria-hidden />;

export function CommentsPanel() {
  useChanges(["comments", "structure"]);
  const page = useEditor((s) => s.page);
  const active = useEditor((s) => s.activeComment);
  const [filter, setFilter] = useState<Filter>("open");
  const [allPages, setAllPages] = useState(false);
  const unreadCount = useUnreadCount();
  // A resolved thread with a reply you haven't read (an agent's "Done") stays under Open until read.
  const comments = listComments(doc, { includeResolved: filter !== "ai", page: allPages ? undefined : (page ?? undefined) })
    .filter((c) => (filter === "resolved" ? c.resolved : filter === "ai" ? needsAI(c) : !c.resolved || c.id === active || isUnread(c)))
    .reverse();
  const pageName = (id: string | null) => listPages(doc).find((p) => p.id === id)?.name ?? "";

  return (
    <aside className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" aria-label="Comments">
      <header className="flex h-10 flex-none items-center gap-0.5 border-b pr-1.5 pl-4">
        <h2 className="mr-auto truncate text-xs font-medium">Comments</h2>
        <ZoomMenu />
        <Button
          variant="ghost"
          size="icon-sm"
          className="[&_svg:not([class*='size-'])]:size-3.5"
          aria-label="Close comments"
          title="Close comments (Esc)"
          onClick={() => useEditor.getState().set({ commentsOpen: false, draftComment: null })}
        >
          <X />
        </Button>
      </header>
      <div className="flex flex-none flex-col items-start gap-2.5 px-3 pt-3 pb-2">
        <Segmented<Filter>
          label="Show"
          size="sm"
          className="w-full"
          value={filter}
          options={[
            { value: "open", label: "Open" },
            { value: "ai", label: "For AI" },
            { value: "resolved", label: "Resolved" },
          ]}
          onChange={setFilter}
        />
        <label className="flex flex-none cursor-pointer items-center gap-1.5 text-xs select-none">
          <Checkbox checked={allPages} onCheckedChange={(on) => setAllPages(on)} />
          All pages
        </label>
      </div>
      <p className="flex-none px-3 pb-3 text-2xs text-muted-foreground">
        Click the canvas to comment. Mention <Mention /> to ask an agent.
      </p>
      {unreadCount > 0 && (
        <div
          className="comments-unread mx-3 mb-2 flex flex-none items-center justify-between gap-2 rounded-md bg-muted py-1 pr-1 pl-2"
          role="status"
        >
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <UnreadDot />
            {unreadCount} unread
          </span>
          <Button variant="ghost" size="sm" className="text-primary-text" onClick={markAllRead}>
            Mark all as read
          </Button>
        </div>
      )}
      {comments.length === 0 && <p className="px-3 text-xs text-muted-foreground">No comments here.</p>}
      <ul className="comment-list flex min-h-0 flex-col gap-2 overflow-y-auto px-3 pb-4">
        {comments.map((c) => {
          const unread = isUnread(c);
          const current = c.id === active;
          return (
            // Clicking or tabbing into a thread in the list counts as reading it.
            // biome-ignore lint/a11y/useKeyWithClickEvents: focusing it (Tab) marks it read too
            <li
              key={c.id}
              className={cn(
                "flex flex-col gap-1.5 rounded-lg border p-2.5 transition-colors focus-within:border-ring",
                current && "is-active border-ring",
                unread && "is-unread",
                unread && !current && "border-destructive/50",
              )}
              onFocus={() => markRead(c.id)}
              onClick={() => markRead(c.id)}
            >
              <div className="flex min-h-5 items-center justify-between gap-2">
                <span className="inline-flex min-w-0 items-center gap-2 text-2xs text-muted-foreground">
                  {unread && (
                    <span className="inline-flex items-center gap-1 font-semibold text-foreground">
                      <UnreadDot />
                      New
                    </span>
                  )}
                  {c.resolved && filter !== "resolved" && <span>Resolved</span>}
                  {allPages && <span className="truncate">{pageName(c.page)}</span>}
                </span>
                <Button
                  variant="link"
                  className="h-auto flex-none p-0 text-2xs font-normal"
                  aria-label={`Show on canvas: comment by ${shownName(c.author)}${unread ? ", unread" : ""}`}
                  onClick={() => openThread(c.id)}
                >
                  Show on canvas
                </Button>
              </div>
              <CommentThread comment={c} compact />
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
