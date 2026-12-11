/** Comment pins on the canvas (a dot marks unread ones) and the thread popover next to the open one. */
import type { PointerEvent } from "react";
import { frameInfo, getNode, listComments, type Comment } from "@design/core";
import { doc } from "../doc";
import { CommentThread, NewComment } from "../panels/comments/Thread";
import { isUnread, useUnreadCount } from "../panels/comments/unread";
import { useEditor } from "../state";

/** Canvas position of a pin (frames move, their comments move with them). */
export function pinPosition(c: { frame: string | null; x: number; y: number }): { x: number; y: number } | null {
  if (!c.frame) return { x: c.x, y: c.y };
  if (!getNode(doc, c.frame)) return null;
  const f = frameInfo(doc, c.frame);
  return { x: f.x + c.x, y: f.y + c.y };
}

const initials = (name: string) => name.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase() || "?";

export function CommentPins() {
  useEditor((s) => s.version);
  useUnreadCount(); // re-render when read state changes
  const page = useEditor((s) => s.page);
  const zoom = useEditor((s) => s.camera.zoom);
  const visible = useEditor((s) => s.commentsOpen || s.tool === "comment");
  const active = useEditor((s) => s.activeComment);
  const draft = useEditor((s) => s.draftComment);
  if (!visible || !page) return null;
  // Resolved threads stay pinned while they have a reply you haven't read.
  const comments = listComments(doc, { page, includeResolved: true }).filter((c) => !c.resolved || c.id === active || isUnread(c));
  const scale = { transform: `scale(${1 / zoom})` };
  const stop = (e: PointerEvent) => e.stopPropagation();

  const pin = (c: Comment) => {
    const at = pinPosition(c);
    if (!at) return null;
    const open = c.id === active;
    const unread = isUnread(c);
    const count = c.replies.length + 1;
    return (
      <div key={c.id} className="pin-anchor" style={{ left: at.x, top: at.y, ...scale }} onPointerDown={stop}>
        <button
          className={"comment-pin" + (open ? " is-open" : "") + (c.ai ? " is-ai" : "") + (unread ? " is-unread" : "") + (c.resolved ? " is-resolved" : "")}
          aria-label={`Comment by ${c.author}${unread ? ", unread" : ""}${c.resolved ? ", resolved" : ""}${count > 1 ? `, ${count} messages` : ""}: ${c.text}`}
          aria-expanded={open}
          onClick={() => useEditor.getState().set({ activeComment: open ? null : c.id, draftComment: null })}
        >
          {c.ai ? "AI" : initials(c.author)}
          {count > 1 && <span className="pin-count" aria-hidden>{count}</span>}
          {unread && <span className="pin-unread" aria-hidden />}
        </button>
        {open && (
          <div className="comment-popover" role="group" aria-label={`Comment thread by ${c.author}`}>
            <CommentThread comment={c} />
          </div>
        )}
      </div>
    );
  };

  const draftAt = draft ? pinPosition(draft) : null;
  return (
    <>
      {comments.map(pin)}
      {draft && draftAt && (
        <div className="pin-anchor" style={{ left: draftAt.x, top: draftAt.y, ...scale }} onPointerDown={stop}>
          <span className="comment-pin is-open is-draft" aria-hidden>+</span>
          <div className="comment-popover">
            <NewComment draft={draft} />
          </div>
        </div>
      )}
    </>
  );
}
