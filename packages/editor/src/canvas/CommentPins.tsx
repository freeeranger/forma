/** Comment pins on the canvas (a dot marks unread ones) and the thread popover next to the open one. */
import type { PointerEvent } from "react";
import { frameInfo, getNode, listComments, type Comment } from "@forma/core";
import { doc } from "../state/doc";
import { CommentThread, NewComment } from "../panels/comments/Thread";
import { isUnread, useUnreadCount } from "../panels/comments/unread";
import { shownName } from "../state/me";
import { useEditor } from "../state/store";
import { useChanges } from "../state/changes";
import { useDrawnZoom } from "./motion";
import { usePhone } from "../lib/phone";

/** Canvas position of a pin (frames move, their comments move with them). */
export function pinPosition(c: { frame: string | null; x: number; y: number }): { x: number; y: number } | null {
  if (!c.frame) return { x: c.x, y: c.y };
  if (!getNode(doc, c.frame)) return null;
  const f = frameInfo(doc, c.frame);
  return { x: f.x + c.x, y: f.y + c.y };
}

// The pin is a speech bubble pointing at its spot (bottom left); the popover floats beside it.
const ANCHOR = "pin-anchor absolute z-5 origin-top-left";
const PIN =
  "comment-pin absolute bottom-0 left-0 h-7 min-w-7 rounded-full rounded-bl-xs border-2 border-white px-1.5 text-center text-2xs leading-6 font-semibold " +
  "shadow-[0_2px_8px_rgb(0_0_0/0.25)] focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring";
const OPEN = "is-open origin-bottom-left scale-110";
const POPOVER =
  "comment-popover absolute -top-7 left-8.5 w-70 cursor-auto rounded-xl bg-popover p-2.5 text-xs text-popover-foreground shadow-overlay select-text";

const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase() || "?";

export function CommentPins() {
  useChanges(["comments", "any"]);
  useUnreadCount(); // re-render when read state changes
  const page = useEditor((s) => s.page);
  const zoom = useDrawnZoom(); // screen size for the drawn zoom: no re-render per camera move (motion.ts)
  // Shown with the list or the comment tool, and while a thread or a new comment is open on the canvas.
  // On a phone always: reading them is what a phone is for. What's in a popover here is in its sheet there.
  const phone = usePhone();
  const visible = useEditor((s) => phone || s.commentsOpen || s.tool === "comment" || s.activeComment !== null || s.draftComment !== null);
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
      <div key={c.id} className={ANCHOR} style={{ left: at.x, top: at.y, ...scale }} onPointerDown={stop}>
        <button
          type="button"
          className={
            PIN +
            (open ? ` ${OPEN}` : "") +
            // White text on the accent fill (--of-ai is a lighter text tone in dark mode).
            (c.ai ? " is-ai bg-primary text-white" : " bg-primary text-primary-foreground") +
            (unread ? " is-unread" : "") +
            (c.resolved ? " is-resolved" : "")
          }
          aria-label={`Comment by ${shownName(c.author)}${unread ? ", unread" : ""}${c.resolved ? ", resolved" : ""}${count > 1 ? `, ${count} messages` : ""}: ${c.text}`}
          aria-expanded={open}
          onClick={() =>
            useEditor
              .getState()
              .set({ activeComment: open && !phone ? null : c.id, draftComment: null, ...(phone && { commentsOpen: true }) })
          }
        >
          {c.ai ? "AI" : initials(shownName(c.author))}
          {count > 1 && (
            <span
              className="pin-count absolute -top-2 -right-2 h-4 min-w-4 rounded-full bg-foreground px-1 text-3xs leading-4 text-background"
              aria-hidden
            >
              {count}
            </span>
          )}
          {unread && (
            <span
              className="pin-unread pointer-events-none absolute -top-1 -left-1 size-2.5 rounded-full bg-destructive ring-2 ring-white"
              aria-hidden
            />
          )}
        </button>
        {open && !phone && (
          <div className={POPOVER} role="group" aria-label={`Comment thread by ${shownName(c.author)}`}>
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
        <div className={ANCHOR} style={{ left: draftAt.x, top: draftAt.y, ...scale }} onPointerDown={stop}>
          <span className={`${PIN} ${OPEN} is-draft bg-foreground text-background`} aria-hidden>
            +
          </span>
          {!phone && (
            <div className={POPOVER}>
              <NewComment draft={draft} />
            </div>
          )}
        </div>
      )}
    </>
  );
}
