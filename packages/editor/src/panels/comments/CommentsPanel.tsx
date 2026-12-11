/** All comments on the current page (or the whole design), open or resolved. */
import { useState } from "react";
import { X } from "lucide-react";
import { listComments, listPages, needsAI } from "@design/core";
import { doc } from "../../doc";
import { useEditor } from "../../state";
import { CommentThread } from "./Thread";
import { isUnread, markAllRead, markRead, openThread, useUnreadCount } from "./unread";
import "./comments.css";

export function CommentsPanel() {
  useEditor((s) => s.version);
  const page = useEditor((s) => s.page);
  const active = useEditor((s) => s.activeComment);
  const [filter, setFilter] = useState<"open" | "ai" | "resolved">("open");
  const [allPages, setAllPages] = useState(false);
  const unreadCount = useUnreadCount();
  // A resolved thread with a reply you haven't read (an agent's "Done") stays under Open until read.
  const comments = listComments(doc, { includeResolved: filter !== "ai", page: allPages ? undefined : page ?? undefined })
    .filter((c) => (filter === "resolved" ? c.resolved : filter === "ai" ? needsAI(c) : !c.resolved || c.id === active || isUnread(c)))
    .reverse();
  const pageName = (id: string | null) => listPages(doc).find((p) => p.id === id)?.name ?? "";

  return (
    <aside className="panel panel-right comments-panel" aria-label="Comments">
      <header className="panel-head">
        <h2 className="panel-title">Comments</h2>
        <button className="icon-btn" aria-label="Close comments" title="Close (C toggles comment mode)" onClick={() => useEditor.getState().set({ commentsOpen: false, tool: "move", draftComment: null })}>
          <X size={14} />
        </button>
      </header>
      <div className="panel-toolbar">
        <div className="segmented" role="radiogroup" aria-label="Show">
          {(["open", "ai", "resolved"] as const).map((f) => (
            <button key={f} role="radio" aria-checked={filter === f} className={filter === f ? "is-active" : ""} onClick={() => setFilter(f)}>
              {f === "open" ? "Open" : f === "ai" ? "For AI" : "Resolved"}
            </button>
          ))}
        </div>
        <label className="checkbox"><input type="checkbox" checked={allPages} onChange={(e) => setAllPages(e.target.checked)} />All pages</label>
      </div>
      <p className="hint small">Press C and click the canvas to comment. Mention <mark className="mention">@ai</mark> to ask an agent.</p>
      {unreadCount > 0 && (
        <div className="comments-unread" role="status">
          <span><span className="unread-dot" aria-hidden />{unreadCount} unread</span>
          <button className="link-btn" onClick={markAllRead}>Mark all as read</button>
        </div>
      )}
      {comments.length === 0 && <p className="panel-empty">No comments here.</p>}
      <ul className="comment-list">
        {comments.map((c) => {
          const unread = isUnread(c);
          return (
            // Clicking or tabbing into a thread in the list counts as reading it.
            <li key={c.id} className={(c.id === active ? "is-active" : "") + (unread ? " is-unread" : "")} onFocus={() => markRead(c.id)} onClick={() => markRead(c.id)}>
              <div className="comment-jump">
                <span className="comment-jump-info">
                  {unread && <span className="unread-tag"><span className="unread-dot" aria-hidden />New</span>}
                  {c.resolved && filter !== "resolved" && <span className="muted small">Resolved</span>}
                  {allPages && <span className="muted small">{pageName(c.page)}</span>}
                </span>
                <button
                  className="link-btn small"
                  aria-label={`Show on canvas: comment by ${c.author}${unread ? ", unread" : ""}`}
                  onClick={() => openThread(c.id)}
                >Show on canvas</button>
              </div>
              <CommentThread comment={c} compact />
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
