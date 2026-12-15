/** The built-in AI chat: talks to the model of your choice with your own key, and edits the design live. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ChevronDown,
  CircleAlert,
  FileText,
  Gauge,
  ImageOff,
  ImagePlus,
  KeyRound,
  MousePointer2,
  RotateCcw,
  Settings,
  Sparkles,
  SquarePen,
  X,
} from "@/ui/icons";
import { getNode, layerName, listPages } from "@design/core";
import { Button } from "@/ui/button";
import { FollowToggle } from "../../canvas/FollowAI";
import { doc } from "../../state/doc";
import { useEditor } from "../../state/store";
import { MenuButton, tidy, type MenuEntry } from "../../ui/Menu";
import { CopyButton, InlineMarkdown, Markdown } from "./markdown";
import {
  currentLabel,
  isReady,
  modelLabel,
  modelOf,
  PROVIDERS,
  providersFor,
  useAiSettings,
  type Settings as AiSettings,
} from "./settings";
import { SetupCard } from "./SetupCard";
import { useChat, type Item } from "./store";
import { MAX_IMAGES, pickImages, prepareImage, type Attachment } from "./images";
import { followUps, type FollowUp } from "./turn";
import { ChatHistory } from "./elements/history";
import { Conversation, type ConversationHandle } from "./elements/conversation";
import { Alert, AssistantMessage, MessageActions, Notice, UserMessage } from "./elements/message";
import { PromptInput } from "./elements/prompt-input";
import { Reasoning } from "./elements/reasoning";
import { Working } from "./elements/shimmer";
import { Suggestions } from "./elements/suggestion";
import { PermissionCard } from "./elements/permission";
import { ToolGroup, type ToolPart } from "./elements/tool";
import { TurnChanges } from "./elements/turn-changes";
import { useChanges } from "../../state/changes";

/** Text parts in order, thinking as Reasoning, each run of tool calls as one group. */
function AssistantView({
  item,
  live,
  latest,
  onRetry,
  suggestions,
  onPick,
}: {
  item: Extract<Item, { role: "assistant" }>;
  live: boolean;
  latest: boolean;
  /** "Try again" (the latest reply only). */
  onRetry?: () => void;
  /** Follow-ups to offer under it (the latest finished reply only). */
  suggestions?: FollowUp[];
  onPick: (prompt: string) => void;
}) {
  const { parts } = item;
  const out: ReactNode[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const last = i === parts.length - 1;
    if (p.kind === "text") out.push(<Markdown key={i} text={p.text} streaming={live && last} />);
    else if (p.kind === "thinking") out.push(<Reasoning key={i} text={p.text} active={live && last} ms={p.ms} />);
    else if (p.kind === "ask") {
      const id = p.id;
      out.push(<PermissionCard key={i} part={p} onAnswer={(allow) => void useChat.getState().answer(id, allow)} />);
    } else {
      const tools: ToolPart[] = [];
      while (i < parts.length && parts[i].kind === "tool") tools.push(parts[i++] as ToolPart);
      i--;
      out.push(<ToolGroup key={i} tools={tools} live={live} />);
    }
  }
  const tail = parts[parts.length - 1];
  // Before the first token, and between a finished tool call and the model's next step, nothing else moves.
  const waiting = live && (!tail || (tail.kind === "tool" && tail.status !== "running"));
  const text = parts
    .filter((p) => p.kind === "text")
    .map((p) => p.text)
    .join("\n\n");
  return (
    <AssistantMessage>
      {out}
      {waiting && <Working />}
      {/* After the reply: Copy and Try again, then what the turn changed (Show / Undo), then follow-ups. */}
      {!live && (text || onRetry) && (
        <MessageActions shown={latest} className="-mt-1 -ml-1">
          {text && <CopyButton text={() => text} label="Copy reply" />}
          {onRetry && (
            <Button
              variant="ghost"
              size="icon-sm"
              className="chat-retry text-muted-foreground"
              aria-label="Try again"
              title={item.changed?.length && !item.undone ? "Try again (undoes this reply's changes first)" : "Try again"}
              onClick={onRetry}
            >
              <RotateCcw className="size-3.5" aria-hidden />
            </Button>
          )}
        </MessageActions>
      )}
      {!live && !!item.changed?.length && <TurnChanges item={item} />}
      {!live && !!suggestions?.length && (
        <div className="chat-followups pt-0.5">
          <Suggestions items={suggestions} onPick={onPick} align="start" label="Suggestions" />
        </div>
      )}
    </AssistantMessage>
  );
}

/** What went wrong, in plain words, with the next step. */
function ErrorView({
  item,
  busy,
  onFixKey,
  onRetry,
}: {
  item: Extract<Item, { role: "error" }>;
  busy: boolean;
  onFixKey: () => void;
  onRetry?: (withoutImages?: boolean) => void;
}) {
  const limit = /usage limit/i.test(item.text);
  const retry = onRetry && (
    <Button variant="outline" size="sm" disabled={busy} onClick={() => onRetry()}>
      Try again
    </Button>
  );
  if (item.code === "auth") {
    return (
      <Alert
        icon={KeyRound}
        tone="error"
        title="Your API key didn't work."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={onFixKey}>
              Update key
            </Button>
            {retry}
          </>
        }
      >
        <InlineMarkdown text={item.text} />
      </Alert>
    );
  }
  if (item.code === "setup") {
    return (
      <Alert
        icon={Settings}
        tone="info"
        title="The chat isn't set up yet."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => useEditor.getState().set({ dialog: "settings", settingsSection: "ai" })}>
              Providers and keys
            </Button>
            {retry}
          </>
        }
      >
        <InlineMarkdown text={item.text} />
      </Alert>
    );
  }
  if (item.code === "images") {
    return (
      <Alert
        icon={ImageOff}
        tone="info"
        title="This model can't read images."
        actions={
          onRetry && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => onRetry(true)}>
              Send without images
            </Button>
          )
        }
      >
        <InlineMarkdown text={item.text} />
      </Alert>
    );
  }
  if (limit) {
    return (
      <Alert icon={Gauge} tone="info" title="Usage limit reached" actions={retry}>
        <InlineMarkdown text={item.text} />
      </Alert>
    );
  }
  return (
    <Alert icon={CircleAlert} tone="error" title="Something went wrong." actions={retry}>
      <InlineMarkdown text={item.text} />
    </Alert>
  );
}

/** The model in use, and a quick switch between models of providers that are set up. */
function ModelMenu({ settings, hosted }: { settings: AiSettings; hosted: boolean }) {
  const current = settings.ai.provider;
  const model = modelOf(settings);
  const name = currentLabel(settings);

  const items = (): MenuEntry[] => [
    ...providersFor(hosted)
      .filter((p) => isReady(settings, hosted, p.id))
      .flatMap((p): MenuEntry[] => {
        const pick = (m: string): MenuEntry => ({
          label: m ? modelLabel(m) : "Default model",
          title: m || "Claude Code's default",
          checked: p.id === current && m === model,
          run: () =>
            void useAiSettings
              .getState()
              .save({ ai: { provider: p.id, models: { [p.id]: m } } })
              .catch((e: Error) => useEditor.getState().notify(e.message)),
        });
        const more = p.more ?? [];
        const saved = modelOf(settings, p.id);
        // Claude Code can also be left on its own default model (""); a custom id stays listed.
        const top = [
          ...new Set([...(p.id === "claude-code" ? [""] : []), ...p.models, ...(saved && !more.includes(saved) ? [saved] : [])]),
        ];
        return [{ heading: p.short }, ...top.map(pick), ...(more.length ? [{ label: "More models", submenu: more.map(pick) }] : [])];
      }),
    "separator",
    { label: "Providers and keys…", icon: Settings, run: () => useEditor.getState().set({ dialog: "settings", settingsSection: "ai" }) },
  ];

  return (
    <MenuButton
      className="chat-model-btn inline-flex h-6 max-w-[45%] min-w-0 flex-none items-center gap-0.5 rounded-full pr-1.5 pl-2 text-xs text-muted-foreground outline-none hover:bg-foreground/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring aria-expanded:bg-foreground/5 aria-expanded:text-foreground"
      label={`Model: ${name}`}
      title={`${PROVIDERS.find((p) => p.id === current)!.short}: ${model || "default model"}`}
      items={() => tidy(items())}
    >
      <span className="chat-model-name truncate">{name}</span>
      <ChevronDown className="size-3 flex-none" aria-hidden />
    </MenuButton>
  );
}

/**
 * What the AI will see with the next message: the selection, or the page when nothing is selected.
 * The server adds this as a [Context: …] line to each message (server/src/chat/agent.ts); the chip only shows it.
 */
function ContextChip() {
  const selection = useEditor((s) => s.selection);
  const pageId = useEditor((s) => s.page);
  useChanges(["structure"]); // layer and page names can change
  const pages = listPages(doc);
  const page = (pages.find((p) => p.id === pageId) ?? pages[0])?.name ?? "Page";
  const names = selection.filter((id) => getNode(doc, id)).map((id) => layerName(doc, id));
  const Icon = names.length ? MousePointer2 : FileText;
  const title = names.length
    ? `The AI works on what you have selected: ${names.slice(0, 6).join(", ")}${names.length > 6 ? `, +${names.length - 6}` : ""} and what's inside (on “${page}”). Say so to change more.`
    : `The AI sees the page “${page}”. Select layers to point it at them.`;
  return (
    <span
      className="chat-context inline-flex h-6 max-w-[50%] min-w-0 items-center gap-1 rounded-full border bg-muted/50 px-2 text-xs text-muted-foreground"
      title={title}
    >
      <Icon className="size-3 flex-none" aria-hidden />
      <span className="sr-only">Context:</span>
      <span className="truncate">{names[0] ?? page}</span>
      {names.length > 1 && <span className="flex-none tabular-nums">+{names.length - 1}</span>}
    </span>
  );
}

function EmptyState({ hasSelection }: { hasSelection: boolean }) {
  return (
    <div className="chat-empty my-auto flex flex-col items-center gap-3 px-2 py-6 text-center animate-in fade-in-0 duration-300">
      <span className="grid size-10 place-items-center rounded-xl bg-ai-soft text-ai" aria-hidden>
        <Sparkles className="size-5" />
      </span>
      <p className="m-0 text-sm font-semibold">{hasSelection ? "What should change?" : "What should we design?"}</p>
    </div>
  );
}

export function ChatPanel() {
  const { items, busy, send, stop, reset, retry, regenerate, canResend } = useChat();
  const { settings, error: settingsError } = useAiSettings();
  const hosted = !!useEditor((s) => s.hosted);
  const hasSelection = useEditor((s) => s.selection.length > 0);
  const focusRequest = useEditor((s) => s.chatFocusRequest);
  const [text, setText] = useState("");
  const [fixing, setFixing] = useState(false);
  const [status, setStatus] = useState("");
  const conversation = useRef<ConversationHandle>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  // Images for the next message: checked and downscaled as they come in (paste, drop, the button).
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [attachError, setAttachError] = useState("");
  const [dragging, setDragging] = useState(false);
  // A new or different conversation starts with an empty message box: no leftover text or images.
  const clearComposer = () => {
    setText("");
    setAttachments([]);
    setAttachError("");
  };
  const attach = async (files: File[]) => {
    const { files: ok, errors } = pickImages(files, MAX_IMAGES - attachments.length);
    setAttachError(errors.join(" "));
    for (const f of ok) {
      try {
        const a = await prepareImage(f);
        setAttachments((list) => (list.length < MAX_IMAGES ? [...list, a] : list));
      } catch (e) {
        setAttachError((e as Error).message);
      }
    }
    input.current?.focus();
  };

  // Fresh settings each time the panel opens: they may have changed in another tab or through the API.
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    void useAiSettings
      .getState()
      .load()
      .finally(() => setFresh(true));
  }, []);

  // A "not set up" error (e.g. Claude Code signed out meanwhile): look again, so the setup card can say what to do.
  const lastError = items[items.length - 1]?.role === "error" && (items[items.length - 1] as { code?: string }).code === "setup";
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-checks Claude Code only when a new error arrives
  useEffect(() => {
    if (lastError && settings?.ai.provider === "claude-code") void useAiSettings.getState().checkClaudeCode(true);
  }, [lastError]);

  // null while settings load; a failed load falls back to the plain chat (the server will say what's wrong).
  const ready = settingsError ? true : fresh && settings ? isReady(settings, hosted) : null;
  const setup = !!settings && (fixing || ready === false);
  const composer = ready !== null && !setup;

  // Focus the message box when the chat opens, when it comes back after setup, and when asked (a shortcut);
  // while the chat needs setting up, the setup card's first field instead.
  // biome-ignore lint/correctness/useExhaustiveDependencies: focuses the message box on each request (focusRequest is the trigger)
  useEffect(() => {
    if (composer) input.current?.focus();
    else if (setup)
      document.querySelector<HTMLElement>(".chat-setup [data-autofocus], .chat-setup :is(.chat-setup-provider, input)")?.focus();
  }, [composer, setup, focusRequest]);

  // Announce the start and end of a turn, not every token.
  const wasBusy = useRef(busy);
  useEffect(() => {
    if (busy !== wasBusy.current) {
      // Errors announce themselves (role=alert); a stop leaves its own notice.
      const end = useChat.getState().items.at(-1);
      setStatus(busy ? "Working…" : end?.role === "error" ? "" : end?.role === "notice" ? end.text : "Reply finished.");
    }
    wasBusy.current = busy;
  }, [busy]);

  /** Send the message box (with its images), or a prompt picked from a suggestion. */
  const submit = (message = text) => {
    if (!message.trim() || busy) return;
    conversation.current?.toBottom();
    const typed = message === text;
    void send(message, typed ? attachments : undefined);
    if (typed) {
      setText("");
      setAttachments([]);
      setAttachError("");
    }
  };

  // Prompts handed over from elsewhere (askChat), one at a time: once the chat is set up and between replies.
  const queue = useChat((s) => s.queue);
  // biome-ignore lint/correctness/useExhaustiveDependencies: sends the next queued prompt when the chat is free
  useEffect(() => {
    if (!composer || busy || !queue.length) return;
    const [next, ...rest] = queue;
    useChat.setState({ queue: rest });
    submit(next);
  }, [composer, busy, queue]);

  const last = items[items.length - 1];
  const lastUser = items.findLastIndex((it) => it.role === "user");
  const lastAssistant = items.findLastIndex((it) => it.role === "assistant");
  // The latest reply, once finished, gets follow-ups and can be tried again (with its images, while they're still here).
  const replyDone = !busy && !setup && lastAssistant === items.length - 1 && lastUser >= 0 && lastUser < lastAssistant;
  const canRegenerate = replyDone && canResend(items[lastUser].id);
  return (
    // Plain keys pressed in the panel (arrows to scroll, Backspace…) shouldn't reach the canvas shortcuts.
    <aside
      className="chat-panel relative flex min-w-0 flex-1 flex-col overflow-hidden border-l bg-background"
      aria-label="AI chat"
      onKeyDown={(e) => !e.metaKey && !e.ctrlKey && e.key !== "Escape" && e.stopPropagation()}
      // Images dropped anywhere on the chat attach to the next message.
      onDragOver={(e) => {
        if (!composer || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setDragging(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDragging(false)}
      onDrop={(e) => {
        if (!composer || !e.dataTransfer.files.length) return;
        e.preventDefault();
        setDragging(false);
        void attach([...e.dataTransfer.files]);
      }}
    >
      {dragging && (
        <div className="chat-drop pointer-events-none absolute inset-2 z-10 grid place-items-center rounded-xl border-2 border-dashed border-ring bg-background/90 animate-in fade-in-0 duration-150">
          <span className="flex items-center gap-2 text-sm font-medium">
            <ImagePlus className="size-4" aria-hidden /> Drop images to attach
          </span>
        </div>
      )}
      <header className="chat-head flex h-11 flex-none items-center gap-0.5 border-b pr-1.5 pl-3">
        <h2 className="m-0 mr-auto flex items-center gap-1.5 text-xs font-semibold">
          <Sparkles className="size-3.5 text-ai" aria-hidden />
          AI
        </h2>
        <FollowToggle className="size-6 [&_svg]:size-3.5" />
        <ChatHistory disabled={busy} onOpen={clearComposer} />
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="New chat"
          title="New chat (this one stays in Past chats)"
          disabled={!items.length && !busy}
          onClick={() => {
            reset();
            clearComposer();
          }}
        >
          <SquarePen className="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="AI settings"
          title="Providers and keys"
          onClick={() => useEditor.getState().set({ dialog: "settings", settingsSection: "ai" })}
        >
          <Settings className="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Close chat"
          title="Close"
          onClick={() => useEditor.getState().set({ chatOpen: false })}
        >
          <X className="size-3.5" />
        </Button>
      </header>
      <Conversation ref={conversation} label="Conversation" className="chat-body">
        {items.length === 0 && !setup && <EmptyState hasSelection={hasSelection} />}
        {items.map((item, i) => {
          if (item.role === "user") {
            return (
              <UserMessage
                key={item.id}
                text={item.text}
                images={item.images}
                actions={
                  <MessageActions>
                    <CopyButton text={() => item.text} label="Copy" />
                  </MessageActions>
                }
              />
            );
          }
          if (item.role === "assistant") {
            const isLatest = i === lastAssistant;
            return (
              <AssistantView
                key={item.id}
                item={item}
                live={busy && item === last}
                latest={isLatest}
                onRetry={
                  isLatest && canRegenerate
                    ? () => {
                        conversation.current?.toBottom();
                        void regenerate();
                      }
                    : undefined
                }
                suggestions={isLatest && replyDone ? followUps(item) : undefined}
                onPick={submit}
              />
            );
          }
          if (item.role === "notice") return <Notice key={item.id}>{item.text}</Notice>;
          const canRetry = i === items.length - 1 && lastUser >= 0 && !setup;
          return (
            <ErrorView
              key={item.id}
              item={item}
              busy={busy}
              onFixKey={() => setFixing(true)}
              onRetry={
                canRetry
                  ? (withoutImages) => {
                      conversation.current?.toBottom();
                      void retry(withoutImages);
                    }
                  : undefined
              }
            />
          );
        })}
        {queue.length > 0 && (setup || busy) && (
          <Notice>
            {setup ? "Connect a model below and this will be sent" : "Next, after this reply"}: “
            {queue[0].length > 60 ? `${queue[0].slice(0, 60).trimEnd()}…` : queue[0]}”{queue.length > 1 && ` and ${queue.length - 1} more`}{" "}
            <Button variant="link" size="xs" className="chat-queue-cancel h-auto p-0" onClick={() => useChat.getState().clearQueue()}>
              Don't send
            </Button>
          </Notice>
        )}
        {setup && settings && (
          <SetupCard
            key={settings.ai.provider}
            settings={settings}
            hosted={hosted}
            fix={fixing && ready !== false}
            onDone={() => setFixing(false)}
          />
        )}
      </Conversation>
      <div className="sr-only" role="status">
        {status}
      </div>
      {composer && (
        <PromptInput
          inputRef={input}
          value={text}
          onChange={setText}
          onSubmit={() => submit()}
          onStop={stop}
          busy={busy}
          waiting={busy && last?.role === "assistant" && last.parts.length === 0}
          placeholder={hasSelection ? "Ask about the selection…" : "Describe a design or a change…"}
          toolbar={
            <>
              <ContextChip />
              {settings && <ModelMenu settings={settings} hosted={hosted} />}
            </>
          }
          attachments={attachments}
          onAttach={(files) => void attach(files)}
          onRemove={(id) => {
            setAttachments((list) => list.filter((a) => a.id !== id));
            setAttachError("");
          }}
          maxAttachments={MAX_IMAGES}
          error={attachError}
        />
      )}
    </aside>
  );
}
