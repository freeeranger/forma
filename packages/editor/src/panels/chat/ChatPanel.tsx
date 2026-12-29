/** The built-in AI chat: talks to the model of your choice with your own key, and edits the design live. */
import { use, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  ArrowUp,
  Brain,
  ChevronDown,
  CircleAlert,
  CircleUser,
  Clock,
  CornerDownRight,
  FileText,
  Gauge,
  ImageOff,
  ImagePlus,
  LoaderCircle,
  KeyRound,
  MessageSquare,
  MousePointer2,
  Pencil,
  RotateCcw,
  Settings,
  Sparkle,
  SquarePen,
  X,
} from "@/ui/icons";
import { type AnsweredBy, commentAsked, getNode, layerName, listPages, messageLine, takeover, takeovers } from "@forma/core";
import { Button } from "@/ui/button";
import { cn } from "@/lib/utils";
import { FollowToggle } from "../../canvas/FollowAI";
import { frameInView } from "../../commands/editing";
import { doc } from "../../state/doc";
import { useEditor } from "../../state/store";
import { MenuButton, tidy, type MenuEntry } from "../../ui/Menu";
import { SheetKeep } from "../../ui/Sheet";
import { CopyButton, InlineMarkdown, Markdown } from "./markdown";
import {
  currentLabel,
  fullLabel,
  isReady,
  modelLabel,
  modelOf,
  nextAnswer,
  onTeamServer,
  profileOf,
  providersFor,
  thinkingOf,
  useAiSettings,
  type Settings as AiSettings,
  type SettingsPatch,
} from "./settings";
import { modelItems } from "./ModelPicker";
import { SetupCard } from "./SetupCard";
import { useChat, type Item, type Queued } from "./store";
import { setImages, setText, useDraft } from "./draft";
import { MAX_IMAGES, pickImages, prepareImage } from "./images";
import { followUps, starters, type FollowUp } from "./turn";
import { ChatHistory } from "./elements/history";
import { Conversation, type ConversationHandle } from "./elements/conversation";
import { Alert, AssistantMessage, MessageActions, Notice, SteerMessage, UserMessage } from "./elements/message";
import { PromptInput } from "./elements/prompt-input";
import { Reasoning } from "./elements/reasoning";
import { Working } from "./elements/shimmer";
import { Starters, Suggestions } from "./elements/suggestion";
import { PermissionCard } from "./elements/permission";
import { ToolGroup, type ToolPart } from "./elements/tool";
import { TurnChanges } from "./elements/turn-changes";
import { useChanges } from "../../state/changes";
import { currentFrames } from "../../state/page";
import { Mentions } from "../comments/Thread";
import { openThread } from "../comments/unread";
import { app } from "../../lib/app";
import { useKeyboard } from "../../lib/keyboard";
import { isPhone, usePhone, usePhoneLayout } from "../../lib/phone";
import { speak, useIncoming } from "./incoming";

/** A message as people see it. One that hands over an @ai comment is that comment, with the way to its thread. */
function said(message: string): { text: ReactNode; plain: string; from?: ReactNode } {
  const comment = commentAsked(message);
  if (!comment) return { text: message, plain: message };
  return {
    text: <Mentions text={comment.text} />,
    plain: comment.text,
    from: (
      <Button
        variant="ghost"
        size="xs"
        // `chat-comment`: a test hook.
        className="chat-comment relative h-5 gap-1 px-1 text-2xs font-normal text-muted-foreground before:absolute before:-inset-y-1.5 before:inset-x-0 [&_svg]:size-3"
        title="Show the comment"
        onClick={() => openThread(comment.id)}
      >
        <MessageSquare aria-hidden /> Comment
      </Button>
    ),
  };
}

/** Text parts in order, thinking as Reasoning, each run of tool calls as one group. */
function AssistantView({
  item,
  live,
  latest,
  onRetry,
  again,
  suggestions,
  onPick,
}: {
  item: Extract<Item, { role: "assistant" }>;
  live: boolean;
  latest: boolean;
  /** "Try again" (the latest reply only), and what that's called. */
  onRetry?: () => void;
  again: string;
  /** Follow-ups to offer under it (the latest finished reply only). */
  suggestions?: FollowUp[];
  onPick: (prompt: string) => void;
}) {
  const phone = usePhone();
  const { parts } = item;
  const out: ReactNode[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const last = i === parts.length - 1;
    if (p.kind === "text") out.push(<Markdown key={i} text={p.text} streaming={live && last} />);
    else if (p.kind === "thinking") out.push(<Reasoning key={i} text={p.text} active={live && last} ms={p.ms} />);
    else if (p.kind === "steer") {
      const { text, from } = said(p.text);
      out.push(<SteerMessage key={i} text={text} from={from} read={p.status === "read"} />);
    } else if (p.kind === "ask") {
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
  // Before the first token, between a finished tool call and the model's next step, and while it puts together what it
  // just said it would do, nothing else moves.
  const quiet = useQuiet(live && tail?.kind === "text" ? `${parts.length} ${tail.text.length}` : null);
  const waiting = live && (!tail || quiet || tail.kind === "steer" || (tail.kind === "tool" && tail.status !== "running"));
  const text = parts
    .filter((p) => p.kind === "text")
    .map((p) => p.text)
    .join("\n\n");
  const more = !live && suggestions?.length ? suggestions : null;
  const actions = !live && (text || onRetry) && (
    <MessageActions shown={latest} className={phone && more ? "" : "-mt-1 -ml-1 phone:-ml-2.5"}>
      {text && <CopyButton text={() => text} label="Copy reply" className="phone:size-9" />}
      {onRetry && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="chat-retry text-muted-foreground phone:size-9"
          aria-label={again}
          title={item.changed?.length && !item.undone ? `${again} (undoes this reply's changes first)` : again}
          onClick={onRetry}
        >
          <RotateCcw className="size-3.5" aria-hidden />
        </Button>
      )}
    </MessageActions>
  );
  return (
    <AssistantMessage>
      {out}
      {waiting && <Working />}
      {!live && !!item.changed?.length && <TurnChanges item={item} />}
      {/* After the reply: what the turn changed (Show / Undo), Copy and Try again, then follow-ups. */}
      {phone && more ? (
        // One row there, so the reply itself stays in view.
        <div className="chat-followups -mx-3.5 -mt-1.5 -mb-2">
          <Starters items={more} onPick={onPick} start={actions} />
        </div>
      ) : (
        <>
          {actions}
          {more && (
            <div className="chat-followups -mt-1">
              <Suggestions items={more} onPick={onPick} label="Suggestions" />
            </div>
          )}
        </>
      )}
    </AssistantMessage>
  );
}

/** Whether something that was coming in (null: nothing is) stopped a moment ago, without being over. */
function useQuiet(sofar: string | null) {
  const [seen, setSeen] = useState<string | null>(null);
  useEffect(() => {
    if (sofar === null) return;
    const timer = setTimeout(() => setSeen(sofar), 1500);
    return () => clearTimeout(timer);
  }, [sofar]);
  return sofar !== null && seen === sofar;
}

/** What went wrong, in plain words, with the next step. */
function ErrorView({
  item,
  busy,
  again,
  onFixKey,
  onRetry,
}: {
  item: Extract<Item, { role: "error" }>;
  busy: boolean;
  /** "Try again", or with the model that's chosen by now. */
  again: string;
  onFixKey: () => void;
  onRetry?: (withoutImages?: boolean) => void;
}) {
  const limit = /usage limit/i.test(item.text);
  const retry = onRetry && (
    <Button variant="outline" size="sm" className="max-w-full" disabled={busy} onClick={() => onRetry()}>
      <span className="truncate">{again}</span>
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
            <>
              {again !== AGAIN && retry}
              <Button variant="outline" size="sm" disabled={busy} onClick={() => onRetry(true)}>
                Send without images
              </Button>
            </>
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

/**
 * The model in use, and a quick switch between models of providers that are set up, and between profiles. The
 * conversation goes on with another one. `input`: the message box, where the focus goes after a choice.
 */
function ModelMenu({ settings, team, input }: { settings: AiSettings; team: boolean; input: RefObject<HTMLElement | null> }) {
  // The names come with the providers' lists.
  useAiSettings((s) => s.models);
  const current = settings.ai.provider;
  const name = currentLabel(settings);
  const profile = profileOf(settings);
  const openSettings = () => useEditor.getState().set({ dialog: "settings", settingsSection: "ai" });

  const picked = useRef(false);
  const change = (done: Promise<void>) => {
    picked.current = true;
    done.catch((e: Error) => useEditor.getState().notify(e.message));
  };
  const save = (ai: SettingsPatch["ai"]) => change(useAiSettings.getState().save({ ai }));

  /** How hard the model in use thinks, if it can be told. */
  const thinking = (): MenuEntry[] => {
    const t = isReady(settings, team) && thinkingOf(settings);
    if (!t) return [];
    const submenu = t.levels.map((l) => ({
      label: l.name,
      checked: l.id === t.now,
      run: () => save({ efforts: { [current]: l.id } }),
    }));
    return [{ label: "Thinking", icon: Brain, hint: t.name, submenu }];
  };
  const profiles = (): MenuEntry[] => {
    if (!profile) return [];
    const submenu = settings.profiles.map((p) => ({
      label: p.name,
      checked: p.id === settings.profile,
      run: () => change(useAiSettings.getState().switchProfile(p.id)),
    }));
    return [{ label: "Profile", icon: CircleUser, hint: profile, submenu }];
  };

  const items = (): MenuEntry[] => [
    ...providersFor(team)
      .filter((p) => isReady(settings, team, p.id))
      .flatMap((p): MenuEntry[] => {
        // For the next time it opens: the server looks for new ones now and then.
        void useAiSettings.getState().loadModels(p.id);
        const pick = (m: string) => save({ provider: p.id, models: { [p.id]: m } });
        const saved = modelOf(settings, p.id);
        // One of hundreds is picked in Settings; here it's the one in use.
        if (!p.lists)
          return [
            { heading: p.label },
            { label: modelLabel(saved, p.id), title: saved, checked: p.id === current, run: () => pick(saved) },
          ];
        return [{ heading: p.label }, ...modelItems(p.id, saved, pick, { inUse: p.id === current, onUpdate: openSettings })];
      }),
    "separator",
    ...thinking(),
    ...profiles(),
    { label: "Providers and keys…", icon: Settings, run: openSettings },
  ];

  return (
    <MenuButton
      className={cn(
        "chat-model-btn inline-flex h-6 phone:h-8 min-w-0 items-center gap-0.5 rounded-md pr-1 pl-1.5 text-xs text-muted-foreground outline-none hover:bg-foreground/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring aria-expanded:bg-foreground/5 aria-expanded:text-foreground",
        // What it works on makes room for whose account it is, up to a point.
        profile ? "max-w-[60%] shrink-[0.1]" : "max-w-[45%] flex-none",
      )}
      label={`Model: ${profile ? `${profile} · ` : ""}${name}`}
      heading="Model"
      title={fullLabel(settings)}
      items={() => {
        picked.current = false;
        return tidy(items());
      }}
      finalFocus={() => (picked.current && !isPhone() ? input.current : true)}
    >
      {profile && <span className="chat-model-profile min-w-0 truncate">{profile}</span>}
      {profile && (
        <span className="mx-0.5" aria-hidden>
          ·
        </span>
      )}
      <span className={cn("chat-model-name truncate", profile && "max-w-[70%] flex-none")}>{name}</span>
      <ChevronDown className="size-3 flex-none" aria-hidden />
    </MenuButton>
  );
}

/**
 * What the AI will see with the next message: the selection, or the page when nothing is selected.
 * The server adds this as a [Context: …] line to each message (server/src/chat/agent.ts); the chip only shows it.
 */
function ContextChip({ tight }: { /** On a phone there's room for a selection only. */ tight?: boolean }) {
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
      className={cn(
        "chat-context inline-flex h-6 max-w-[50%] min-w-0 items-center gap-1 rounded-md bg-muted px-1.5 text-xs text-muted-foreground",
        tight && !names.length && "phone-tall:hidden",
      )}
      title={title}
    >
      <Icon className="size-3 flex-none" aria-hidden />
      <span className="sr-only">Context:</span>
      <span className="truncate">{names[0] ?? page}</span>
      {names.length > 1 && <span className="flex-none tabular-nums">+{names.length - 1}</span>}
    </span>
  );
}

/** Messages waiting for the reply under way, on top of the message box: steer one in now, edit it, or drop it. */
function QueueTray({
  queue,
  busy,
  paused,
  onSend,
  onEdit,
}: {
  queue: Queued[];
  busy: boolean;
  /** Stopped: nothing goes until the person sends (or resumes). */
  paused: boolean;
  onSend: (q: Queued) => void;
  onEdit: (q: Queued) => void;
}) {
  const { unqueue } = useChat.getState();
  const act =
    "grid size-5.5 phone:size-8 flex-none place-items-center rounded-sm text-muted-foreground outline-none hover:bg-foreground/8 hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring [&_svg]:size-3.5";
  return (
    <div className="chat-queue mx-2 flex flex-col gap-px rounded-t-lg border border-b-0 bg-muted/50 p-1 animate-in fade-in-0 slide-in-from-bottom-1 duration-150">
      {paused && !busy && (
        <div className="flex items-center gap-1.5 px-1.5 pt-0.5 pb-1 text-2xs text-muted-foreground">
          <span className="flex-1">Paused after Stop</span>
          <Button
            variant="link"
            size="xs"
            className="chat-queue-resume h-auto p-0 text-2xs no-underline hover:underline"
            onClick={() => useChat.setState({ queuePaused: false })}
          >
            Resume
          </Button>
        </div>
      )}
      <ul className="m-0 flex list-none flex-col gap-px p-0" aria-label="Queue">
        {queue.map((q) => {
          // Steering takes text: one with images waits for its turn.
          const canSend = !busy || !q.images?.length;
          return (
            <li
              key={q.id}
              className="chat-queued group/q flex h-7 min-w-0 items-center gap-2 rounded-md pr-0.5 pl-1.5 text-xs hover:bg-foreground/5 focus-within:bg-foreground/5"
            >
              <Clock className="size-3.5 flex-none text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 truncate" title={said(q.text).plain}>
                {said(q.text).text}
              </span>
              {!!q.images?.length && (
                <span className="flex-none text-2xs text-muted-foreground tabular-nums">
                  {q.images.length} {q.images.length === 1 ? "image" : "images"}
                </span>
              )}
              <span className="flex max-w-0 flex-none gap-px overflow-hidden opacity-0 transition-opacity duration-100 group-hover/q:max-w-20 group-hover/q:opacity-100 group-focus-within/q:max-w-20 group-focus-within/q:opacity-100 pointer-coarse:max-w-20 pointer-coarse:opacity-100 phone:max-w-26">
                {canSend && (
                  <button
                    type="button"
                    className={cn(act, "text-primary-text hover:text-primary-text")}
                    aria-label={busy ? "Steer now" : "Send now"}
                    title={busy ? "Steer now: it reads this at its next step" : "Send now"}
                    onClick={() => onSend(q)}
                  >
                    {busy ? <CornerDownRight aria-hidden /> : <ArrowUp aria-hidden />}
                  </button>
                )}
                {/* A comment is edited where it is. */}
                {!commentAsked(q.text) && (
                  <button type="button" className={act} aria-label="Edit" title="Edit" onClick={() => onEdit(q)}>
                    <Pencil aria-hidden />
                  </button>
                )}
                <button type="button" className={act} aria-label="Remove" title="Remove" onClick={() => unqueue(q.id)}>
                  <X aria-hidden />
                </button>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function EmptyState({ hasSelection }: { hasSelection: boolean }) {
  useChanges(["structure"]);
  const change = hasSelection || currentFrames().length > 0;
  return (
    <div className="chat-empty my-auto flex flex-col items-center gap-2 px-2 py-6 text-center animate-in fade-in-0 duration-300">
      <Sparkle className="size-5 text-ai" aria-hidden />
      <p className="m-0 text-sm font-medium text-muted-foreground">{change ? "What should change?" : "What should we design?"}</p>
    </div>
  );
}

/** What to ask for first, on a phone: a tap instead of typing. */
function FirstAsk({ onPick }: { onPick: (prompt: string) => void }) {
  useChanges(["structure"]);
  const selection = useEditor((s) => s.selection);
  return <Starters items={starters(selection, frameInView())} onPick={onPick} />;
}

const AGAIN = "Try again";

/** The last request to focus the message box that was answered. */
let focusedFor = 0;
const clip = (text: string) => (text.length > 60 ? `${text.slice(0, 60).trimEnd()}…` : text);
/** Kept in this browser: the AI chat was set up when it was last open. */
const WORKED = "forma-chat-ready";

export function ChatPanel() {
  const phone = usePhone();
  const { items, chatId, busy, loading, send, steer, enqueue, unqueue, stop, reset, retry, regenerate, canResend } = useChat();
  const { settings, claudeCode, error: settingsError } = useAiSettings();
  const team = useEditor(onTeamServer);
  const hasSelection = useEditor((s) => s.selection.length > 0);
  const focusRequest = useEditor((s) => s.chatFocusRequest);
  const { text, images: attachments } = useDraft();
  const [fixing, setFixing] = useState(false);
  const [status, setStatus] = useState("");
  const conversation = useRef<ConversationHandle>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const keep = use(SheetKeep);
  const keyboard = useKeyboard();

  // Images for the next message: checked and downscaled as they come in (paste, drop, the button).
  const [attachError, setAttachError] = useState("");
  const [dragging, setDragging] = useState(false);
  const clearComposer = () => {
    useDraft.setState({ text: "", images: [] });
    setAttachError("");
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: what was wrong with an image goes with its conversation
  useEffect(() => setAttachError(""), [chatId]);
  const attach = async (files: File[]) => {
    const { files: ok, errors } = pickImages(files, MAX_IMAGES - attachments.length);
    setAttachError(errors.join(" "));
    for (const f of ok) {
      try {
        const a = await prepareImage(f);
        setImages((list) => (list.length < MAX_IMAGES ? [...list, a] : list));
      } catch (e) {
        setAttachError((e as Error).message);
      }
    }
    input.current?.focus();
  };

  // Pictures shared to the Android app from another one, and a message spoken into it.
  const incoming = useIncoming();
  // biome-ignore lint/correctness/useExhaustiveDependencies: takes what came in once
  useEffect(() => {
    if (!incoming.files.length && !incoming.text) return;
    const { files, text: said } = useIncoming.getState();
    useIncoming.setState({ files: [], text: "" });
    if (files.length) void attach(files);
    if (said) setText((t) => (t.trim() ? `${t.trimEnd()} ${said}` : said));
  }, [incoming]);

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

  // null while settings load, unless the chat worked the last time: then you can write right away, and if it's no
  // longer set up that shows in a moment. A failed load falls back to the plain chat (the server will say what's wrong).
  const known = fresh && settings && !(settings.ai.provider === "claude-code" && !claudeCode && !team) ? isReady(settings, team) : null;
  useEffect(() => {
    if (known) localStorage.setItem(WORKED, "1");
    else if (known === false) localStorage.removeItem(WORKED);
  }, [known]);
  const ready = settingsError ? true : (known ?? (localStorage.getItem(WORKED) !== null || null));
  const setup = !!settings && (fixing || ready === false);
  const composer = ready !== null && !setup;

  // Focus the message box when the chat opens, when it comes back after setup, and when asked (a shortcut);
  // while the chat needs setting up, the setup card's first field instead.
  // On a phone only when asked: the keyboard would cover what the chat was opened to read.
  useEffect(() => {
    if (isPhone()) {
      if (focusRequest === focusedFor) return;
      if (composer) focusedFor = focusRequest;
    }
    // Set up in Settings, or another profile chosen there: the focus stays in it.
    if (useEditor.getState().dialog) return;
    if (composer) {
      const box = input.current;
      box?.focus();
      // After what was left in it, when the chat was opened again.
      if (box && !box.selectionEnd) box.setSelectionRange(box.value.length, box.value.length);
    } else if (setup)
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

  /**
   * Send the message box (with its images), or a prompt picked from a suggestion. While a reply runs it
   * steers that reply, or with `queue` (Alt+Enter) waits for it to end.
   */
  const submit = (message = text, queue = false) => {
    if (!message.trim()) return;
    const typed = message === text;
    const images = typed && attachments.length ? attachments : undefined;
    if (busy && queue) enqueue(message, images);
    else {
      conversation.current?.toBottom();
      void (busy ? steer(message, images) : send(message, images));
    }
    if (typed) clearComposer();
    // The keyboard goes, and the design it's changing comes into view.
    if (phone) input.current?.blur();
  };

  // Queued messages (Alt+Enter, or handed over from elsewhere: askChat), one at a time: once the chat is
  // set up and between replies. After Stop they wait until the person sends something.
  const queue = useChat((s) => s.queue);
  const queuePaused = useChat((s) => s.queuePaused);
  // biome-ignore lint/correctness/useExhaustiveDependencies: sends the next queued message when the chat is free
  useEffect(() => {
    if (!composer || busy || loading || queuePaused || !queue.length) return;
    const next = unqueue(queue[0].id);
    if (!next) return;
    conversation.current?.toBottom();
    void send(next.text, next.images);
  }, [composer, busy, loading, queue, queuePaused]);
  /** A queued message now: steer it into the reply under way, or send it. */
  const sendQueued = (q: Queued) => {
    if (!unqueue(q.id)) return;
    conversation.current?.toBottom();
    void (busy ? steer(q.text, q.images) : send(q.text, q.images));
  };
  /** Back into the message box, after anything already typed there. */
  const editQueued = (q: Queued) => {
    if (!unqueue(q.id)) return;
    setText((t) => (t.trim() ? `${t.trimEnd()}\n\n${q.text}` : q.text));
    if (q.images?.length) setImages((list) => [...list, ...q.images!].slice(0, MAX_IMAGES));
    input.current?.focus();
  };

  const last = items[items.length - 1];
  // Who answered so far, and who answers next.
  const { at: switched, last: current } = takeovers(items);
  const next = nextAnswer(settings);
  const againWith = (by: AnsweredBy) => {
    const name = takeover(by, next);
    return name ? `Try with ${name}` : AGAIN;
  };
  const lastUser = items.findLastIndex((it) => it.role === "user");
  const lastAssistant = items.findLastIndex((it) => it.role === "assistant");
  // The latest reply, once finished (or stopped), can be tried again (with its images, while they're still here).
  const replyDone =
    !busy && !setup && lastUser >= 0 && lastUser < lastAssistant && items.slice(lastAssistant + 1).every((it) => it.role === "notice");
  const canRegenerate = replyDone && canResend(items[lastUser].id);
  /** One item of the conversation. */
  const row = (item: Item, i: number) => {
    if (item.role === "user") {
      const { text, plain, from } = said(item.text);
      return (
        <UserMessage
          key={item.id}
          text={text}
          from={from}
          images={item.images}
          actions={
            <MessageActions>
              <CopyButton text={() => plain} label="Copy" />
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
          again={againWith(item)}
          onRetry={
            isLatest && canRegenerate
              ? () => {
                  conversation.current?.toBottom();
                  void regenerate();
                }
              : undefined
          }
          // Above a keyboard there's room for what was said, not for more ways to answer it.
          suggestions={item === last && replyDone && !keyboard ? followUps(item) : undefined}
          onPick={submit}
        />
      );
    }
    if (item.role === "notice") return <Notice key={item.id}>{item.text}</Notice>;
    const canRetry = item === last && lastUser >= 0 && !setup;
    return (
      <ErrorView
        key={item.id}
        item={item}
        busy={busy}
        again={againWith(item)}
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
  };
  /**
   * The conversation, with a line where another model (or profile) took over. After a switch that line is at the end already, and
   * stays where it is when the next message is sent (its key is the same).
   */
  const transcript = () => {
    const rows: ReactNode[] = [];
    let lines = 0;
    const line = (name: string) => rows.push(<Notice key={`takeover-${lines++}`}>{name} continues from here</Notice>);
    for (const [i, item] of items.entries()) {
      const name = switched.get(item.id);
      if (name) line(name);
      rows.push(row(item, i));
    }
    // (After an error, its button says so.)
    const name = !busy && composer && last?.role !== "error" && current && takeover(current, next);
    if (name) line(name);
    return rows;
  };

  // On a phone, before anything was said, there's only the box to say it in: the design stays in view.
  const bare = phone && items.length === 0 && !setup && !loading;
  // Held sideways, the keyboard leaves room for the box and nothing else.
  const cramped = usePhoneLayout() === "landscape" && keyboard && composer;
  return (
    // Plain keys pressed in the panel (arrows to scroll, Backspace…) shouldn't reach the canvas shortcuts.
    <aside
      className="chat-panel relative flex min-w-0 flex-1 flex-col overflow-hidden border-l phone:border-l-0 bg-background"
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
      {/* On a phone this can be out of sight while you write, down to nothing (ui/Sheet.tsx). */}
      <div className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", cramped && "invisible")}>
        {/* On a phone it's the top row of a sheet, which it moves; the brief and Follow AI are in the main menu there. */}
        <header
          className="chat-head flex h-11 flex-none items-center gap-0.5 border-b pr-1.5 pl-3 phone:touch-none phone:border-b-0 phone:pl-3.5 phone:[&_button]:size-8 phone:[&_button_svg]:size-4"
          data-sheet-grip={phone || undefined}
        >
          <h2 className="mr-auto flex min-w-0 items-center gap-1.5 text-xs font-medium phone:text-sm phone:font-semibold">
            {!phone && <Sparkle className="size-3.5 text-ai" aria-hidden />}
            AI
          </h2>
          {!phone && (
            <>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Design brief"
                title="Design brief: what the AI reads before every change"
                onClick={() => useEditor.getState().set({ dialog: "brief" })}
              >
                <FileText className="size-3.5" />
              </Button>
              <FollowToggle className="size-6 [&_svg]:size-3.5" />
            </>
          )}
          <ChatHistory input={input} />
          {!bare && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="New chat"
              title="New chat (this one stays in Past chats)"
              disabled={!items.length && !busy}
              onClick={() => {
                reset();
                // On a phone the keyboard would cover the design it's about.
                if (!phone) input.current?.focus();
              }}
            >
              <SquarePen className="size-3.5" />
            </Button>
          )}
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
        {bare && !composer && (
          // Finding out whether there's a model takes a moment, the first time.
          <div className="grid h-40 place-items-center" aria-busy>
            <LoaderCircle className="size-5 animate-spin text-muted-foreground" aria-hidden />
          </div>
        )}
        {!bare && (
          <Conversation ref={conversation} label="Conversation" className="chat-body" natural={!items.length}>
            {items.length === 0 && !setup && !loading && <EmptyState hasSelection={hasSelection} />}
            {transcript()}
            {queue.length > 0 && setup && (
              <Notice>
                Connect a model below and this will be sent: “{clip(messageLine(queue[0].text))}”
                {queue.length > 1 && ` and ${queue.length - 1} more`}{" "}
                <Button variant="link" size="xs" className="chat-queue-cancel h-auto p-0" onClick={() => useChat.getState().clearQueue()}>
                  Don't send
                </Button>
              </Notice>
            )}
            {setup && settings && (
              <SetupCard
                key={`${settings.profile} ${settings.ai.provider}`}
                settings={settings}
                team={team}
                fix={fixing && ready !== false}
                onDone={() => setFixing(false)}
              />
            )}
          </Conversation>
        )}
      </div>
      <div className="sr-only" role="status">
        {status}
      </div>
      {composer && (
        <div ref={keep} className="flex-none phone:pt-2">
          {bare && !cramped && !text && !attachments.length && <FirstAsk onPick={submit} />}
          <PromptInput
            inputRef={input}
            value={text}
            onChange={setText}
            onSubmit={() => submit()}
            onQueue={() => submit(text, true)}
            onStop={stop}
            busy={busy}
            waiting={busy && last?.role === "assistant" && last.parts.length === 0}
            placeholder={
              phone
                ? busy
                  ? "Add to it…"
                  : hasSelection
                    ? "Ask about the selection"
                    : "Ask for a change"
                : busy
                  ? "Steer, or queue with Alt+Enter…"
                  : hasSelection
                    ? "Ask about the selection…"
                    : "Describe a design or a change…"
            }
            onSpeak={app?.can("dictate") ? () => void speak() : undefined}
            tray={queue.length > 0 && <QueueTray queue={queue} busy={busy} paused={queuePaused} onSend={sendQueued} onEdit={editQueued} />}
            toolbar={
              <>
                <ContextChip tight={!!settings && !!profileOf(settings)} />
                {settings && <ModelMenu settings={settings} team={team} input={input} />}
              </>
            }
            cramped={cramped}
            attachments={attachments}
            onAttach={(files) => void attach(files)}
            onRemove={(id) => {
              setImages((list) => list.filter((a) => a.id !== id));
              setAttachError("");
            }}
            maxAttachments={MAX_IMAGES}
            error={attachError}
          />
        </div>
      )}
    </aside>
  );
}
