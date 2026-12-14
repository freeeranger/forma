/**
 * The empty canvas card: prompt-first when the built-in chat is available (type
 * what you want, or pick a starting point; it goes to the AI chat), with the
 * design brief the AI follows and, below, how to connect your own agent over
 * MCP. Also the "connect your agent" command it shares with the Design tab.
 */
import { useState, type KeyboardEvent } from "react";
import { ArrowUp, Check, Copy, FileText, Sparkles } from "lucide-react";
import { briefText } from "@design/core";
import { doc } from "../state/doc";
import { canEdit, useEditor } from "../state/store";
import { Button } from "../ui/button";
import { Code } from "../ui/highlight";
import { Textarea } from "../ui/textarea";
import { IDEAS } from "./chat/ideas";
import { useChat } from "./chat/store";
import { Suggestions } from "./chat/elements/suggestion";
import { useChanges } from "../state/changes";

function useMcpCommand() {
  const server = useEditor((s) => s.server);
  const url = server?.mcpUrl ?? `${location.origin}/mcp`;
  return `claude mcp add --transport http design ${url}`;
}

export function ConnectCard({ compact = false, title = "Connect your AI" }: { compact?: boolean; title?: string }) {
  const cmd = useMcpCommand();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(cmd);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  // In the Design tab: a panel section, the command and a copy button, nothing to read around it.
  if (compact)
    return (
      <section className="prop-section border-b px-3 pt-1.5 pb-3" aria-labelledby="connect-title">
        <header className="flex h-7 items-center justify-between gap-2">
          <h3 id="connect-title" className="truncate text-2xs font-semibold">
            {title}
          </h3>
          <Button variant="ghost" size="xs" className="-mr-1" onClick={copy}>
            {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
            {copied ? "Copied" : "Copy"}
          </Button>
        </header>
        <Code code={cmd} lang="shell" className="mt-1 block rounded-md bg-muted px-2 py-1.5 text-2xs wrap-anywhere select-all" />
      </section>
    );
  return (
    <div className="flex flex-col gap-1.5">
      <p className="font-semibold">{title}</p>
      <p className="text-muted-foreground">Add this canvas to Claude Code (or any MCP client) using your own subscription:</p>
      <div className="flex items-center gap-2 rounded-md bg-muted py-1.5 pr-1.5 pl-2.5">
        <Code code={cmd} lang="shell" className="min-w-0 flex-1 wrap-anywhere select-all" />
        <Button variant="outline" size="sm" onClick={copy}>
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
    </div>
  );
}

/** Send a first prompt to the AI chat (it opens, sets up if needed, then sends). */
function startWith(text: string) {
  if (!text.trim()) return;
  useChat.setState({ draft: text.trim() });
  useEditor.getState().set({ chatOpen: true });
}

/** One line about the brief, with a button to write or edit it. */
export function BriefNote() {
  useChanges(["structure"]);
  const has = !!briefText(doc).trim();
  return (
    <p className="m-0 flex items-center gap-2 text-xs text-muted-foreground">
      <FileText className="size-3.5 flex-none" aria-hidden />
      <span className="flex-1">
        {has ? "The AI follows your design brief." : "Tell the AI what this is for, the brand and the rules: it reads the brief first."}
      </span>
      <Button variant="link" size="xs" className="text-xs" onClick={() => useEditor.getState().set({ dialog: "brief" })}>
        {has ? "Edit brief" : "Write a brief"}
      </Button>
    </p>
  );
}

export function EmptyState() {
  const chat = useEditor((s) => s.features.chat) && canEdit();
  const chatOpen = useEditor((s) => s.chatOpen);
  const [text, setText] = useState("");
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation();
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      startWith(text);
    }
  };

  return (
    <div
      className="empty-state absolute top-1/2 left-1/2 flex w-[min(520px,calc(100%-32px))] -translate-1/2 cursor-auto flex-col gap-4 rounded-xl bg-background p-6 shadow-overlay"
      onPointerDown={(e) => e.stopPropagation()}
    >
      {chat && !chatOpen && (
        <>
          <div className="flex flex-col gap-1">
            <h1 className="m-0 flex items-center gap-2 text-lg font-semibold">
              <Sparkles className="size-4 text-ai" aria-hidden /> What do you want to design?
            </h1>
            <p className="m-0 text-sm text-muted-foreground">
              Frames appear here as the AI works. Then select anything to refine it, by hand or by asking.
            </p>
          </div>
          <div className="relative">
            <Textarea
              aria-label="Describe a design"
              className="field-sizing-content max-h-40 min-h-16 resize-none pr-10 text-sm"
              placeholder="A landing page for a coffee subscription…"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKeyDown}
            />
            <Button
              size="icon-sm"
              className="absolute right-2 bottom-2 rounded-full"
              aria-label="Start designing"
              title="Send to the AI chat (Enter)"
              disabled={!text.trim()}
              onClick={() => startWith(text)}
            >
              <ArrowUp />
            </Button>
          </div>
          <Suggestions items={IDEAS} onPick={startWith} />
        </>
      )}
      {chat && chatOpen && (
        <div className="flex flex-col gap-1">
          <h1 className="m-0 flex items-center gap-2 text-lg font-semibold">
            <Sparkles className="size-4 text-ai" aria-hidden /> Describe it in the chat
          </h1>
          <p className="m-0 text-sm text-muted-foreground">
            Frames appear here as the AI works. Then select anything to refine it, by hand or by asking.
          </p>
        </div>
      )}
      {!chat && (
        <div className="flex flex-col gap-1">
          <h1 className="m-0 text-lg font-semibold">Empty canvas</h1>
          <p className="m-0 text-sm text-muted-foreground">
            Ask your agent to design something, for example “Design a landing page for a coffee subscription.” Frames appear here as it
            works.
          </p>
        </div>
      )}
      {canEdit() && <BriefNote />}
      <div className="border-t pt-4">
        <ConnectCard title={chat ? "Or use your own agent" : "Connect your AI"} />
      </div>
    </div>
  );
}
