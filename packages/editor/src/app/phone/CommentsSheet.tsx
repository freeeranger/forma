/**
 * Comments on a phone: tap the design to write one, tap a pin to read its thread, or pick one from the list. The pins
 * stay on the canvas; what's in their popover on a computer is in the sheet here.
 */
import { useEffect } from "react";
import { getNode, layerName, listComments, listPages, readComment, type Comment } from "@forma/core";
import { ArrowLeft, X } from "@/ui/icons";
import { relativeDate } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { animateCamera } from "../../canvas/camera";
import { pinPosition } from "../../canvas/CommentPins";
import { visibleArea } from "../../canvas/insets";
import { Mention, NewComment, ThreadActions, ThreadMessages, ThreadReply } from "../../panels/comments/Thread";
import { isUnread, markRead } from "../../panels/comments/unread";
import { doc } from "../../state/doc";
import { goToPage } from "../../state/page";
import { shownName } from "../../state/me";
import { useEditor, type DraftComment } from "../../state/store";
import { useChanges } from "../../state/changes";
import type { SheetView } from "../../ui/Sheet";
import { SheetHeader, SheetIconButton } from "./SheetHeader";

const set = (p: Parameters<ReturnType<typeof useEditor.getState>["set"]>[0]) => useEditor.getState().set(p);
const close = () => set({ commentsOpen: false, draftComment: null, activeComment: null });
/** From a thread or a new comment to the list. */
const toList = () => set({ commentsOpen: true, draftComment: null, activeComment: null });

/** Bring a pin into the part of the canvas above the sheet, at a size where the design can be read. */
function showPin(at: { x: number; y: number } | null) {
  if (!at) return;
  const { camera } = useEditor.getState();
  const a = visibleArea();
  const x = at.x * camera.zoom + camera.x;
  const y = at.y * camera.zoom + camera.y;
  if (camera.zoom >= 0.35 && x > a.x + 32 && x < a.x + a.w - 40 && y > a.y + 40 && y < a.y + a.h - 12) return;
  const zoom = Math.max(camera.zoom, 0.6);
  animateCamera({ zoom, x: a.x + a.w / 2 - at.x * zoom, y: a.y + a.h / 2 - at.y * zoom });
}

const Close = () => (
  <SheetIconButton label="Close comments" onClick={close}>
    <X />
  </SheetIconButton>
);
const Back = () => (
  <SheetIconButton label="All comments" onClick={toList}>
    <ArrowLeft />
  </SheetIconButton>
);

function Draft({ draft }: { draft: DraftComment }) {
  useEffect(() => {
    // Once the keyboard has taken its place.
    const t = setTimeout(() => showPin(pinPosition(draft)), 350);
    return () => clearTimeout(t);
  }, [draft]);
  return (
    <div className="px-3 pb-3">
      <NewComment key={`${draft.x},${draft.y}`} draft={draft} />
    </div>
  );
}

function Thread({ id }: { id: string }) {
  useChanges(["comments"]);
  const c = readComment(doc, id);
  useEffect(() => {
    markRead(id);
    const c = readComment(doc, id);
    if (!c) return toList();
    if (c.page && c.page !== useEditor.getState().page) goToPage(c.page);
    const t = setTimeout(() => showPin(pinPosition(c)), 250);
    return () => clearTimeout(t);
  }, [id]);
  if (!c) return null;
  return (
    <div className="flex flex-col gap-3 px-3 pt-0.5 pb-3">
      <ThreadMessages comment={c} />
      {c.resolved && <p className="text-xs text-muted-foreground">Resolved</p>}
      <ThreadReply comment={c} />
    </div>
  );
}

function Row({ comment: c, page }: { comment: Comment; page: string | null }) {
  const unread = isUnread(c);
  const last = c.replies.at(-1);
  return (
    <li>
      <button
        type="button"
        className="flex w-full flex-col gap-0.5 rounded-md px-2 py-2 text-left outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring active:bg-muted"
        onClick={() => set({ commentsOpen: true, activeComment: c.id, draftComment: null })}
      >
        <span className="flex w-full min-w-0 items-center gap-1.5">
          {unread && <span className="size-2 flex-none rounded-full bg-destructive" aria-hidden />}
          <strong className="min-w-0 truncate font-semibold">{shownName(c.author)}</strong>
          <span className="flex-none text-2xs text-muted-foreground">{relativeDate(last?.at ?? c.at)}</span>
          <span className="flex-1" />
          {(c.replies.length > 0 || page || c.resolved) && (
            <span className="min-w-0 truncate text-2xs text-muted-foreground">
              {[
                c.resolved && "Resolved",
                page,
                c.replies.length > 0 && `${c.replies.length} ${c.replies.length === 1 ? "reply" : "replies"}`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          )}
          {unread && <span className="sr-only">Unread</span>}
        </span>
        <span className={cn("line-clamp-2 w-full wrap-anywhere", !unread && "text-muted-foreground")}>{c.text}</span>
      </button>
    </li>
  );
}

/** The whole design's open threads, this page's first. */
function List() {
  useChanges(["comments", "structure"]);
  const page = useEditor((s) => s.page);
  const pages = listPages(doc);
  const open = listComments(doc, { includeResolved: true })
    .filter((c) => !c.resolved || isUnread(c))
    .reverse()
    .sort((a, b) => Number(b.page === page) - Number(a.page === page));
  return (
    <div className="px-2 pb-3">
      <p className="px-2 pb-2 text-muted-foreground">
        Tap the design to write one. Mention <Mention /> to ask the AI.
      </p>
      <ul className="flex flex-col gap-px">
        {open.map((c) => (
          <Row
            key={c.id}
            comment={c}
            page={c.page !== page && pages.length > 1 ? (pages.find((p) => p.id === c.page)?.name ?? null) : null}
          />
        ))}
      </ul>
    </div>
  );
}

const titleOf = (target: string | null) => (target && getNode(doc, target) ? `Comment on ${layerName(doc, target)}` : "Comment");

export function commentsSheet({
  draft,
  active,
  listed,
}: {
  draft: DraftComment | null;
  active: string | null;
  listed: boolean;
}): SheetView {
  if (draft)
    return {
      id: "comment-new",
      label: "New comment",
      rest: "content",
      header: (
        <SheetHeader title={titleOf(draft.target)}>
          <Close />
        </SheetHeader>
      ),
      body: <Draft draft={draft} />,
      onClose: toList,
      onBack: toList,
    };
  const c = active ? readComment(doc, active) : undefined;
  if (c)
    return {
      id: `comment:${c.id}`,
      label: "Comment",
      rest: "content",
      header: (
        <SheetHeader start={<Back />} title={titleOf(c.target)}>
          <ThreadActions comment={c} size="icon-lg" />
          <Close />
        </SheetHeader>
      ),
      body: <Thread id={c.id} />,
      onClose: close,
      // From a pin it was opened by itself.
      onBack: listed ? toList : undefined,
    };
  return {
    id: "comments",
    label: "Comments",
    rest: "content",
    header: (
      <SheetHeader title="Comments">
        <Close />
      </SheetHeader>
    ),
    body: <List />,
    onClose: close,
  };
}
