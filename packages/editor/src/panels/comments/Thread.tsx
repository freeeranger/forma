/** A comment thread (popover on the canvas and the comments panel) and the composer for new comments. */
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Bot, Check, RotateCcw, Sparkles, Trash2 } from "lucide-react";
import { addComment, deleteComment, layerName, getNode, mentionsAI, replyToComment, resolveComment, type Comment } from "@design/core";
import { doc, LOCAL } from "../../state/doc";
import { canEdit, useEditor, type DraftComment } from "../../state/store";
import { askChat } from "../chat/store";
import { markRead } from "./unread";
import { cn } from "@/lib/utils";
import { Button } from "@/ui/button";
import { Textarea } from "@/ui/textarea";

/** An @ai mention, in the AI's color. */
export const Mention = ({ text = "@ai" }: { text?: string }) => (
  <mark className="mention rounded-sm bg-ai-soft px-0.5 font-semibold text-ai">{text}</mark>
);

const ICON = "[&_svg:not([class*='size-'])]:size-3.5";

const when = (at: number) => {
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
  return (
    <div className="flex flex-col gap-1.5">
      {draft.target && getNode(doc, draft.target) && (
        <p className="truncate text-2xs text-muted-foreground">On {layerName(doc, draft.target)}</p>
      )}
      <Composer
        autoFocus
        placeholder="Add a comment. Mention @ai to ask the AI"
        onSubmit={(text) => {
          const page = useEditor.getState().page;
          const id = addComment(doc, { ...draft, page, author: author(), text }, LOCAL);
          useEditor.getState().set({ draftComment: null, activeComment: id, tool: "move" });
          if (mentionsAI(text)) sentToAI(id, text);
        }}
      />
    </div>
  );
}

/** Hand an @ai comment to the built-in chat (MCP agents pick them up with the comments tool). */
function askAboutComment(id: string, text: string) {
  askChat(`Handle comment #${id}: "${text}". Make the change, then reply to the comment and resolve it.`);
}

/** Connected agents see @ai comments on their own; the built-in chat only when asked. */
function sentToAI(id: string, text: string) {
  const { features, notify } = useEditor.getState();
  notify("Sent to AI agents", features.chat && canEdit() ? { label: "Ask AI chat", run: () => askAboutComment(id, text) } : undefined);
}

export function CommentThread({ comment: c, compact = false }: { comment: Comment; compact?: boolean }) {
  const editable = canEdit();
  const target = c.target && getNode(doc, c.target) ? c.target : null;
  const messages = [{ id: c.id, author: c.author, text: c.text, at: c.at, ai: c.ai }, ...c.replies];
  const lastHuman = [...messages].reverse().find((m) => !m.ai);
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
        <span className="inline-flex flex-none gap-0.5">
          {editable && useEditor.getState().features.chat && lastHuman && (
            <Button
              variant="ghost"
              size="icon-sm"
              className={cn(ICON, "text-ai hover:text-ai")}
              title="Ask the built-in AI to handle this"
              aria-label="Ask AI"
              onClick={() => askAboutComment(c.id, lastHuman.text)}
            >
              <Sparkles />
            </Button>
          )}
          {editable && (
            <Button
              variant="ghost"
              size="icon-sm"
              className={ICON}
              title={c.resolved ? "Reopen" : "Resolve"}
              aria-label={c.resolved ? "Reopen" : "Resolve"}
              onClick={() => resolveComment(doc, c.id, !c.resolved, LOCAL)}
            >
              {c.resolved ? <RotateCcw /> : <Check />}
            </Button>
          )}
          {editable && (
            <Button
              variant="ghost"
              size="icon-sm"
              className={cn(ICON, "hover:text-destructive-text")}
              title="Delete thread"
              aria-label="Delete thread"
              onClick={() => {
                deleteComment(doc, c.id, LOCAL);
                useEditor.getState().set({ activeComment: null });
              }}
            >
              <Trash2 />
            </Button>
          )}
        </span>
      </div>
      <ol className="flex max-h-72 flex-col gap-2.5 overflow-y-auto" aria-label="Messages">
        {messages.map((m) => (
          <li key={m.id} className={cn("flex flex-col gap-0.5", m.ai && "border-l-2 border-ai pl-2")}>
            <div className="flex min-w-0 items-center gap-1.5">
              {m.ai && <Bot className="size-3.5 flex-none text-ai" aria-hidden />}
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
      {editable && !c.resolved && (
        <Composer
          placeholder="Reply"
          onSubmit={(text) => {
            replyToComment(doc, c.id, { author: author(), text }, LOCAL);
            // Replying means you've read the thread.
            markRead(c.id);
            if (mentionsAI(text)) sentToAI(c.id, text);
          }}
        />
      )}
    </div>
  );
}
