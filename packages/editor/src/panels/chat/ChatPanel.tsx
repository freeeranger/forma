/** The built-in AI chat: talks to the model of your choice with your own key, and edits the design live. */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronRight, CircleAlert, LoaderCircle, Plus, Settings, Square, X } from "lucide-react";
import { useEditor } from "../../state";
import { MenuButton, tidy, type MenuEntry } from "../../ui/Menu";
import { CopyButton, Markdown } from "./markdown";
import { currentLabel, isReady, modelLabel, modelOf, PROVIDERS, providersFor, useAiSettings, type Settings as AiSettings } from "./settings";
import { SetupCard } from "./SetupCard";
import { useChat, type Item, type Part } from "./store";
import "./chat.css";

type ToolPart = Extract<Part, { kind: "tool" }>;
const STATUS = { running: "running", ok: "done", error: "failed" } as const;

function ToolRow({ part }: { part: ToolPart }) {
  const Icon = part.status === "running" ? LoaderCircle : part.status === "ok" ? Check : CircleAlert;
  return (
    <div className={`chat-tool is-${part.status}`} title={part.summary}>
      <Icon size={12} className={part.status === "running" ? "spin" : ""} aria-hidden />
      <span className="chat-tool-title">{part.title}</span>
      <span className="sr-only">({STATUS[part.status]})</span>
      {part.status === "error" && part.summary && <span className="chat-tool-error">{part.summary}</span>}
    </div>
  );
}

/** Long runs of tool calls fold into one line so the reply stays readable. */
function ToolGroup({ tools }: { tools: ToolPart[] }) {
  if (tools.length < 4) return <>{tools.map((t) => <ToolRow key={t.id} part={t} />)}</>;
  const running = tools.some((t) => t.status === "running");
  const failed = tools.filter((t) => t.status === "error").length;
  const Icon = running ? LoaderCircle : failed ? CircleAlert : Check;
  return (
    <details className={`chat-tools${failed ? " has-error" : ""}`}>
      <summary>
        <ChevronRight size={12} className="chat-chevron" aria-hidden />
        <Icon size={12} className={running ? "spin" : ""} aria-hidden />
        <span>{tools.length} steps{failed ? `, ${failed} failed` : ""}</span>
        <span className="chat-tools-last">{tools[tools.length - 1].title}</span>
      </summary>
      <div className="chat-tools-list">{tools.map((t) => <ToolRow key={t.id} part={t} />)}</div>
    </details>
  );
}

function Thinking({ text, active }: { text: string; active: boolean }) {
  return (
    <details className="chat-thinking">
      <summary>
        <ChevronRight size={12} className="chat-chevron" aria-hidden />
        <span>{active ? <>Thinking<span className="chat-dots" aria-hidden /></> : "Thought"}</span>
      </summary>
      <div className="chat-thinking-text">{text}</div>
    </details>
  );
}

function Working() {
  return <div className="chat-working"><span className="chat-pulse" aria-hidden /><span>Working<span className="chat-dots" aria-hidden /></span></div>;
}

/** Text parts in order, each run of tool calls as one group. */
function AssistantView({ parts, live }: { parts: Part[]; live: boolean }) {
  const out: ReactNode[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const last = i === parts.length - 1;
    if (p.kind === "text") out.push(<Markdown key={i} text={p.text} streaming={live && last} />);
    else if (p.kind === "thinking") out.push(<Thinking key={i} text={p.text} active={live && last} />);
    else {
      const tools: ToolPart[] = [];
      while (i < parts.length && parts[i].kind === "tool") tools.push(parts[i++] as ToolPart);
      i--;
      out.push(<ToolGroup key={i} tools={tools} />);
    }
  }
  const tail = parts[parts.length - 1];
  // Before the first token, and between a finished tool call and the model's next step, nothing else moves.
  const waiting = live && (!tail || (tail.kind === "tool" && tail.status !== "running"));
  const text = parts.filter((p) => p.kind === "text").map((p) => p.text).join("\n\n");
  return (
    <div className="chat-msg is-assistant">
      <span className="sr-only">Assistant:</span>
      {out}
      {waiting && <Working />}
      {!live && text && (
        <div className="chat-msg-actions">
          <CopyButton text={() => text} label="Copy reply" className="chat-msg-action" />
        </div>
      )}
    </div>
  );
}

function ItemView({ item, live, busy, onFixKey, onRetry }: { item: Item; live: boolean; busy: boolean; onFixKey: () => void; onRetry?: () => void }) {
  if (item.role === "user") {
    return (
      <div className="chat-msg is-user">
        <span className="sr-only">You:</span>
        <div className="chat-bubble">{item.text}</div>
        <div className="chat-msg-actions">
          <CopyButton text={() => item.text} label="Copy" className="chat-msg-action" />
        </div>
      </div>
    );
  }
  if (item.role === "assistant") return <AssistantView parts={item.parts} live={live} />;
  if (item.role === "notice") return <div className="chat-msg is-notice">{item.text}</div>;
  return (
    <div className="chat-msg is-error" role="alert">
      <CircleAlert size={14} aria-hidden className="chat-error-icon" />
      <div className="chat-error-body">
        <p>{item.code === "auth" ? "Your API key didn't work." : item.code === "setup" ? "The chat isn't set up yet." : "Something went wrong."}</p>
        <p className="chat-error-detail">{item.text}</p>
        {(item.code === "auth" || onRetry) && (
          <div className="chat-error-actions">
            {item.code === "auth" && <button className="btn btn-small" onClick={onFixKey}>Update key</button>}
            {onRetry && <button className="btn btn-small" disabled={busy} onClick={onRetry}>Try again</button>}
          </div>
        )}
      </div>
    </div>
  );
}

/** The model in use, and a quick switch between models of providers that are set up. */
function ModelMenu({ settings, hosted }: { settings: AiSettings; hosted: boolean }) {
  const current = settings.ai.provider;
  const model = modelOf(settings);
  const ready = isReady(settings, hosted);
  const name = ready ? currentLabel(settings) : "Not set up";

  const items = (): MenuEntry[] => [
    ...providersFor(hosted).filter((p) => isReady(settings, hosted, p.id)).flatMap((p): MenuEntry[] => [
      { heading: p.short },
      // Claude Code can also be left on its own default model ("").
      ...[...new Set([...(p.id === "claude-code" ? [""] : []), ...p.models, modelOf(settings, p.id)].filter((m) => m || p.id === "claude-code"))].map((m) => ({
        label: m ? modelLabel(m) : "Default model",
        title: m || "Claude Code's default",
        checked: p.id === current && m === model,
        run: () => void useAiSettings.getState().save({ ai: { provider: p.id, models: { [p.id]: m } } })
          .catch((e: Error) => useEditor.getState().notify(e.message)),
      })),
    ]),
    "separator",
    { label: "Providers and keys…", icon: Settings, run: () => useEditor.getState().set({ dialog: "settings" }) },
  ];

  return (
    <div className="chat-model">
      <MenuButton
        className="chat-model-btn"
        label={`Model: ${name}`}
        title={ready ? `${PROVIDERS.find((p) => p.id === current)!.short}: ${model || "default model"}` : "Set up a model"}
        items={() => tidy(items())}
      >
        <span className="chat-model-name">{name}</span>
        <ChevronDown size={12} aria-hidden />
      </MenuButton>
    </div>
  );
}

const IDEAS = [
  "Design a landing page for a coffee subscription",
  "Create a mobile sign-in screen",
  "Build a pricing section with three plans",
];
const IDEAS_SELECTED = [
  "Make the selection feel more premium",
  "Create a mobile version of this",
  "Tighten the spacing and alignment",
];

export function ChatPanel() {
  const { items, busy, send, stop, reset, retry } = useChat();
  const { settings, error: settingsError } = useAiSettings();
  const hosted = !!useEditor((s) => s.hosted);
  const hasSelection = useEditor((s) => s.selection.length > 0);
  const [text, setText] = useState("");
  const [fixing, setFixing] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [status, setStatus] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  /** Scroll to the end on the next update, whatever the position (after sending, or "Scroll to latest"). */
  const follow = useRef(true);
  const lastHeight = useRef(0);

  // Fresh settings each time the panel opens: they may have changed in another tab or through the API.
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    void useAiSettings.getState().load().finally(() => setFresh(true));
  }, []);

  // A "not set up" error (e.g. Claude Code signed out meanwhile): look again, so the setup card can say what to do.
  const lastError = items[items.length - 1]?.role === "error" && (items[items.length - 1] as { code?: string }).code === "setup";
  useEffect(() => {
    if (lastError && settings?.ai.provider === "claude-code") void useAiSettings.getState().checkClaudeCode(true);
  }, [lastError]);

  // null while settings load; a failed load falls back to the plain chat (the server will say what's wrong).
  const ready = settingsError ? true : fresh && settings ? isReady(settings, hosted) : null;
  const setup = !!settings && (fixing || ready === false);

  // Follow new content only when the reader was at the bottom of the previous content. Measured here
  // rather than from scroll events, which can arrive after a token and would yank a reader back down.
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    if (follow.current || lastHeight.current - el.scrollTop - el.clientHeight < 48) el.scrollTop = el.scrollHeight;
    follow.current = false;
    lastHeight.current = el.scrollHeight;
  }, [items, busy, setup]);
  const onScroll = () => {
    const el = list.current!;
    setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 48);
  };
  const toBottom = () => {
    follow.current = true;
    list.current?.scrollTo({ top: list.current.scrollHeight });
  };

  // Grow the composer with its text, up to a limit (then it scrolls).
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight + 2, 200)}px`;
  }, [text, setup]);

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

  // Back to the composer after setup, for keyboard users.
  const wasSetup = useRef(setup);
  useEffect(() => {
    if (wasSetup.current && !setup) input.current?.focus();
    wasSetup.current = setup;
  }, [setup]);

  const submit = (message = text) => {
    if (!message.trim() || busy) return;
    follow.current = true;
    void send(message);
    if (message === text) setText("");
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation();
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    } else if (e.key === "Escape" && busy) {
      e.preventDefault();
      stop();
    }
  };

  const last = items[items.length - 1];
  const lastUser = items.findLastIndex((it) => it.role === "user");
  return (
    // Plain keys pressed in the panel (arrows to scroll, Backspace…) shouldn't reach the canvas shortcuts.
    <aside className="panel chat-panel" aria-label="AI chat" onKeyDown={(e) => !e.metaKey && !e.ctrlKey && e.key !== "Escape" && e.stopPropagation()}>
      <header className="panel-head chat-head">
        <h2 className="panel-title">AI</h2>
        {settings && <ModelMenu settings={settings} hosted={hosted} />}
        <span className="panel-head-actions">
          <button className="icon-btn" aria-label="New chat" title="New chat" disabled={!items.length && !busy} onClick={reset}><Plus size={14} /></button>
          <button className="icon-btn" aria-label="AI settings" title="Providers and keys" onClick={() => useEditor.getState().set({ dialog: "settings" })}>
            <Settings size={14} />
          </button>
          <button className="icon-btn" aria-label="Close chat" title="Close" onClick={() => useEditor.getState().set({ chatOpen: false })}><X size={14} /></button>
        </span>
      </header>
      <div className="chat-body">
        <div className="chat-list" ref={list} onScroll={onScroll} tabIndex={0} role="region" aria-label="Conversation">
          {items.length === 0 && (
            <div className="chat-empty">
              <p>Ask for a design or a change. The assistant edits the canvas live, and you can undo its whole turn.</p>
              {ready && !setup && (
                <>
                  <p className="chat-empty-label">{hasSelection ? "For the selection" : "Try"}</p>
                  {(hasSelection ? IDEAS_SELECTED : IDEAS).map((s) => (
                    <button key={s} className="chat-suggestion" onClick={() => submit(s)}>{s}</button>
                  ))}
                  {!hasSelection && <p className="chat-empty-tip">Select a layer first to change just that part.</p>}
                </>
              )}
            </div>
          )}
          {items.map((item, i) => (
            <ItemView
              key={item.id}
              item={item}
              live={busy && item === last}
              busy={busy}
              onFixKey={() => setFixing(true)}
              onRetry={item.role === "error" && i === items.length - 1 && lastUser >= 0 && !setup ? () => {
                follow.current = true;
                void retry();
              } : undefined}
            />
          ))}
          {setup && settings && <SetupCard key={settings.ai.provider} settings={settings} hosted={hosted} fix={fixing && ready !== false} onDone={() => setFixing(false)} />}
        </div>
        {!atBottom && (
          <button className="chat-jump" aria-label="Scroll to latest" title="Scroll to latest" onClick={toBottom}><ArrowDown size={14} /></button>
        )}
      </div>
      <div className="sr-only" role="status">{status}</div>
      {ready !== null && !setup && (
        <div className="chat-input">
          <textarea
            ref={input}
            value={text}
            rows={1}
            placeholder={hasSelection ? "Ask about the selection…" : "Describe a design or a change…"}
            aria-label="Message"
            aria-keyshortcuts="Enter"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
          />
          {busy ? (
            <button className="send-btn" aria-label="Stop" title="Stop (Esc)" onClick={stop}><Square size={12} /></button>
          ) : (
            <button className="send-btn" aria-label="Send" title="Send (Enter). Shift+Enter for a new line" disabled={!text.trim()} onClick={() => submit()}><ArrowUp size={14} /></button>
          )}
        </div>
      )}
    </aside>
  );
}
