/** A comment thread (popover on the canvas and the comments panel) and the composer for new comments. */
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Bot, Check, RotateCcw, Sparkles, Trash2 } from "lucide-react";
import { addComment, deleteComment, layerName, getNode, mentionsAI, replyToComment, resolveComment, type Comment } from "@design/core";
import { doc, LOCAL } from "../../doc";
import { canEdit, useEditor, type DraftComment } from "../../state";
import { askChat } from "../chat/store";
import { markRead } from "./unread";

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
  return <p className="comment-text">{parts.map((p, i) => (/^@ai$/i.test(p) ? <mark key={i} className="mention">{p}</mark> : p))}</p>;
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
    <div className="composer">
      <textarea
        ref={box}
        value={text}
        rows={2}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKey}
      />
      <button className="btn btn-primary" disabled={!text.trim()} onClick={submit}>Post</button>
    </div>
  );
}

const author = () => useEditor.getState().me?.user.name ?? "You";

export function NewComment({ draft }: { draft: DraftComment }) {
  return (
    <div className="thread">
      {draft.target && getNode(doc, draft.target) && <p className="thread-about">On {layerName(doc, draft.target)}</p>}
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
    <div className={"thread" + (compact ? " is-compact" : "")}>
      <div className="thread-head">
        {target ? (
          <button className="link-btn" onClick={() => useEditor.getState().select(target)}>On {layerName(doc, target)}</button>
        ) : <span />}
        <span className="thread-actions">
          {editable && useEditor.getState().features.chat && lastHuman && (
            <button className="icon-btn" title="Ask the built-in AI to handle this" aria-label="Ask AI" onClick={() => askAboutComment(c.id, lastHuman.text)}>
              <Sparkles size={14} />
            </button>
          )}
          {editable && (
            <button
              className="icon-btn"
              title={c.resolved ? "Reopen" : "Resolve"}
              aria-label={c.resolved ? "Reopen" : "Resolve"}
              onClick={() => resolveComment(doc, c.id, !c.resolved, LOCAL)}
            >
              {c.resolved ? <RotateCcw size={14} /> : <Check size={14} />}
            </button>
          )}
          {editable && (
            <button className="icon-btn" title="Delete thread" aria-label="Delete thread" onClick={() => {
              deleteComment(doc, c.id, LOCAL);
              useEditor.getState().set({ activeComment: null });
            }}>
              <Trash2 size={14} />
            </button>
          )}
        </span>
      </div>
      <ol className="thread-messages" aria-label="Messages">
        {messages.map((m) => (
          <li key={m.id} className={m.ai ? "is-ai" : ""}>
            <div className="comment-meta">
              {m.ai && <Bot size={12} aria-hidden />}
              <strong>{m.author}</strong>
              {m.ai && <span className="comment-sr">(AI)</span>}
              <time className="muted" dateTime={new Date(m.at).toISOString()} title={new Date(m.at).toLocaleString()}>{when(m.at)}</time>
            </div>
            <Body text={m.text} />
          </li>
        ))}
      </ol>
      {editable && !c.resolved && (
        <Composer placeholder="Reply" onSubmit={(text) => {
          replyToComment(doc, c.id, { author: author(), text }, LOCAL);
          // Replying means you've read the thread.
          markRead(c.id);
          if (mentionsAI(text)) sentToAI(c.id, text);
        }} />
      )}
    </div>
  );
}
