/** A comment thread (popover on the canvas and the comments panel) and the composer for new comments. */
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { ArrowUp, Bot, Check, RotateCcw, Sparkle, Trash2 } from "@/ui/icons";
import { addComment, deleteComment, layerName, getNode, mentionsAI, replyToComment, resolveComment, type Comment } from "@forma/core";
import { doc, LOCAL } from "../../state/doc";
import { canEdit, useEditor, type DraftComment } from "../../state/store";
import { askChat } from "../chat/store";
import { markRead } from "./unread";
import { cn } from "@/lib/utils";
import { usePhone } from "@/lib/phone";
import { Button } from "@/ui/button";
import { Textarea } from "@/ui/textarea";

/** An @ai mention, in the AI's color. */
export const Mention = ({ text = "@ai" }: { text?: string }) => (
  <mark className="mention rounded-sm bg-ai-soft px-0.5 font-semibold text-ai">{text}</mark>
);

const ICON = "[&_svg:not([class*='size-'])]:size-3.5";

export const when = (at: number) => {
  const s = Math.round((Date.now() - at) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(at).toLocaleDateString();
};

/** Text with @ai mentions highlighted. */
function Body({ text }: { text: string }) {
  const parts = text.split(/(@ai\b)/i);
  return (
    <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
      {parts.map((p, i) => (/^@ai$/i.test(p) ? <Mention key={i} text={p} /> : p))}
    </p>
  );
}

function Composer({ placeholder, onSubmit, autoFocus }: { placeholder: string; onSubmit: (text: string) => void; autoFocus?: boolean }) {
  const [text, setText] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  // Focus as soon as the box exists, so typing right after the click lands here.
  useLayoutEffect(() => {
    if (autoFocus) box.current?.focus({ preventScroll: true });
  }, [autoFocus]);
  const submit = () => {
    if (!text.trim()) return;
    onSubmit(text.trim());
    setText("");
  };
  const onKey = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
    if (e.key === "Escape") useEditor.getState().set({ draftComment: null, activeComment: null });
  };
  // On a phone: one box with the button in it, like the chat's.
  if (usePhone())
    return (
      <div className="flex items-end gap-1 rounded-xl bg-muted p-1">
        <Textarea
          ref={box}
          className="max-h-40 min-h-8 rounded-lg border-0 bg-transparent px-2.5 py-1.5 text-sm hover:border-0 focus-visible:bg-transparent"
          value={text}
          rows={1}
          placeholder={placeholder}
          aria-label={placeholder}
          enterKeyHint="send"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
        />
        <Button
          size="icon-lg"
          className="rounded-lg disabled:bg-foreground/8 disabled:text-muted-foreground disabled:opacity-100"
          disabled={!text.trim()}
          onClick={submit}
          aria-label="Post"
        >
          <ArrowUp />
        </Button>
      </div>
    );
  return (
    <div className="flex flex-col gap-1.5">
      <Textarea
        ref={box}
        className="max-h-40 min-h-12 py-1.5"
        value={text}
        rows={2}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKey}
      />
      <Button size="sm" className="self-end px-3" disabled={!text.trim()} onClick={submit} title="Post (Enter)">
        Post
      </Button>
    </div>
  );
}

const author = () => useEditor.getState().me?.user.name ?? "You";

export function NewComment({ draft }: { draft: DraftComment }) {
  const phone = usePhone(); // its sheet's title says what it's on
  return (
    <div className="flex flex-col gap-1.5">
      {!phone && draft.target && getNode(doc, draft.target) && (
        <p className="truncate text-2xs text-muted-foreground">On {layerName(doc, draft.target)}</p>
      )}
      <Composer
        autoFocus
        placeholder={phone ? "Comment, or ask @ai" : "Add a comment. Mention @ai to ask the AI"}
        onSubmit={(text) => {
          const page = useEditor.getState().page;
          const id = addComment(doc, { ...draft, page, author: author(), text }, LOCAL);
          // Still in comment mode (Esc or V leaves it): the new thread shows in the list and on the canvas.
          useEditor.getState().set({ draftComment: null, activeComment: id });
          if (mentionsAI(text)) sentToAI(id, text);
        }}
      />
    </div>
  );
}

/**
 * @ai in a comment asks the AI: the built-in chat takes it as its next message, makes the change and
 * answers in the thread. Without the chat (view-only access), agents connected over MCP still see it
 * with their comments tool.
 */
function sentToAI(id: string, text: string) {
  const { features, notify } = useEditor.getState();
  if (features.chat && canEdit()) askChat(`Handle comment #${id}: "${text}". Make the change, then reply to the comment and resolve it.`);
  else notify("Agents connected to this design will see it");
}

/** Resolve (or reopen) and delete. */
export function ThreadActions({ comment: c, size = "icon-sm" }: { comment: Comment; size?: "icon-sm" | "icon-lg" }) {
  if (!canEdit()) return null;
  return (
    <span className="inline-flex flex-none gap-0.5">
      <Button
        variant="ghost"
        size={size}
        className={size === "icon-sm" ? ICON : undefined}
        title={c.resolved ? "Reopen" : "Resolve"}
        aria-label={c.resolved ? "Reopen" : "Resolve"}
        onClick={() => resolveComment(doc, c.id, !c.resolved, LOCAL)}
      >
        {c.resolved ? <RotateCcw /> : <Check />}
      </Button>
      <Button
        variant="ghost"
        size={size}
        className={cn(size === "icon-sm" && ICON, "hover:text-destructive-text")}
        title="Delete thread"
        aria-label="Delete thread"
        onClick={() => {
          deleteComment(doc, c.id, LOCAL);
          useEditor.getState().set({ activeComment: null });
        }}
      >
        <Trash2 />
      </Button>
    </span>
  );
}

export function ThreadMessages({ comment: c, className }: { comment: Comment; className?: string }) {
  const messages = [{ id: c.id, author: c.author, text: c.text, at: c.at, ai: c.ai }, ...c.replies];
  const phone = usePhone();
  return (
    <ol className={cn("flex flex-col gap-2.5 phone:gap-3.5", className)} aria-label="Messages">
      {messages.map((m) => (
        <li key={m.id} className={cn("flex flex-col gap-0.5", phone ? "relative pl-9.5" : m.ai && "border-l-2 border-ai pl-2")}>
          {phone && (
            <span className="absolute top-0.5 left-0">
              <Face name={m.author} ai={m.ai} />
            </span>
          )}
          <div className="flex min-w-0 items-center gap-1.5">
            {m.ai && !phone && <Bot className="size-3.5 flex-none text-ai" aria-hidden />}
            <strong className="truncate font-semibold">{m.author}</strong>
            {m.ai && <span className="sr-only">(AI)</span>}
            <time
              className="flex-none text-2xs text-muted-foreground"
              dateTime={new Date(m.at).toISOString()}
              title={new Date(m.at).toLocaleString()}
            >
              {when(m.at)}
            </time>
          </div>
          <Body text={m.text} />
        </li>
      ))}
    </ol>
  );
}

/** On a phone's roomier rows: who wrote it, at a glance. */
function Face({ name, ai }: { name: string; ai?: boolean }) {
  return (
    <span
      className={cn("grid size-7 flex-none place-items-center rounded-full text-xs font-semibold", ai ? "bg-ai-soft text-ai" : "bg-muted")}
      aria-hidden
    >
      {ai ? <Sparkle className="size-4" /> : name.trim().slice(0, 1).toUpperCase() || "?"}
    </span>
  );
}

/** Answer a thread (not offered on a resolved one, or to viewers). */
export function ThreadReply({ comment: c }: { comment: Comment }) {
  const phone = usePhone();
  if (!canEdit() || c.resolved) return null;
  return (
    <Composer
      placeholder={phone ? "Reply, or ask @ai" : "Reply"}
      onSubmit={(text) => {
        replyToComment(doc, c.id, { author: author(), text }, LOCAL);
        // Replying means you've read the thread.
        markRead(c.id);
        if (mentionsAI(text)) sentToAI(c.id, text);
      }}
    />
  );
}

export function CommentThread({ comment: c, compact = false }: { comment: Comment; compact?: boolean }) {
  const target = c.target && getNode(doc, c.target) ? c.target : null;
  return (
    <div className={cn("flex flex-col gap-2", compact && "is-compact")}>
      <div className="-mr-1 flex min-h-6 items-center justify-between gap-2">
        {target ? (
          <Button
            variant="link"
            className="h-auto min-w-0 justify-start p-0 text-2xs font-normal"
            onClick={() => useEditor.getState().select(target)}
          >
            <span className="truncate">On {layerName(doc, target)}</span>
          </Button>
        ) : (
          <span />
        )}
        <ThreadActions comment={c} />
      </div>
      <ThreadMessages comment={c} className="max-h-72 overflow-y-auto" />
      <ThreadReply comment={c} />
    </div>
  );
}
