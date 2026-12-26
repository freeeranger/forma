/**
 * Quick ask: a one-line AI prompt under the selection (Mod+Enter, or the "Ask AI" pill). What you type
 * goes to the AI chat without opening it; the agent bar shows the work, and the AI button (right panel
 * header) gets a dot when the reply is in. When the chat still needs setting up, it opens with the
 * prompt waiting.
 */
import { useEffect, useRef, useState } from "react";
import { attrsOf, getNode } from "@forma/core";
import { ArrowUp, Sparkle } from "@/ui/icons";
import { doc } from "../state/doc";
import { useEditor, type Rect } from "../state/store";
import { askChat, useChat } from "../panels/chat/store";
import { isReady, onTeamServer, useAiSettings } from "../panels/chat/settings";

const WIDTH = 320;
const close = () => useEditor.getState().set({ quickAsk: false });

async function ask(text: string) {
  const ai = useAiSettings.getState();
  if (!ai.settings) await ai.load();
  const { settings } = useAiSettings.getState();
  if (settings && isReady(settings, onTeamServer(useEditor.getState()))) void useChat.getState().steer(text);
  else askChat(text);
}

function subject(ids: string[]) {
  if (ids.length > 1) return `${ids.length} layers`;
  const n = getNode(doc, ids[0]);
  const name = n ? attrsOf(n)?.get("data-name") : undefined;
  return name ? `“${name.length > 24 ? `${name.slice(0, 23)}…` : name}”` : "this layer";
}

export function QuickAsk({ r }: { r: Rect }) {
  const selection = useEditor((s) => s.selection);
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const key = selection.join(",");
  const first = useRef(key);

  useEffect(() => input.current?.focus(), []);
  // About this selection only: selecting something else puts it away.
  useEffect(() => {
    if (key !== first.current) close();
  }, [key]);

  const submit = () => {
    const t = text.trim();
    if (!t) return;
    void ask(t);
    close();
  };

  return (
    <form
      // `quick-ask`: a test hook.
      className="quick-ask pointer-events-auto absolute flex h-9 items-center gap-2 rounded-lg bg-popover pr-1 pl-2.5 text-popover-foreground shadow-overlay ring-1 ring-ai/40"
      style={{ left: Math.max(8, r.x + r.w / 2 - WIDTH / 2), top: r.y + r.h + 32, width: WIDTH }}
      onPointerDown={(e) => e.stopPropagation()}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Sparkle className="size-3.5 flex-none text-ai" aria-hidden />
      <input
        ref={input}
        value={text}
        onChange={(e) => setText(e.target.value)}
        // Typing here isn't for the canvas shortcuts; Escape puts it away, and so does leaving it empty.
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") close();
        }}
        onBlur={() => !text.trim() && close()}
        className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        placeholder={`Ask AI about ${subject(selection)}…`}
        aria-label="Ask AI about the selection"
        autoComplete="off"
        spellCheck={false}
      />
      <button
        type="submit"
        className="grid size-7 flex-none place-items-center rounded-md bg-ai text-white transition-opacity disabled:opacity-30"
        disabled={!text.trim()}
        aria-label="Send"
      >
        <ArrowUp className="size-3.5" aria-hidden />
      </button>
    </form>
  );
}
