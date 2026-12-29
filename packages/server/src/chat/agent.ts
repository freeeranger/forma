/**
 * The built-in chat: an agent that edits the design with the same tools as
 * MCP agents, using the person's own API key (Anthropic, OpenAI, OpenRouter
 * or a local OpenAI-compatible model).
 *
 * This runs one turn. The model's side of a conversation is kept in each provider's
 * own message format, appended to and never rewritten (Claude's thinking blocks must
 * come back unchanged); chats.ts keeps the conversations. A conversation goes on when the
 * person switches models: one of the same provider reads what's there, one of another is told
 * what was said and done (handoff.ts). A whole turn is one step on the agent undo stack.
 */
import { z } from "zod";
import {
  AGENT_GUIDE,
  type AnsweredBy,
  answeringModel,
  type ChatItem,
  type Effort,
  type EnvVars,
  FIRST_PROFILE,
  getNode,
  layerName,
  listPages,
} from "@forma/core";
import type { AgentOrigin } from "../agent";
import { envOf, type Provider, type Settings } from "../settings";
import { allTools, callTool, type ToolContext, type ToolOutput } from "../tools";
import { anthropicTurn } from "./anthropic";
import { claudeCodeTurn } from "./claudeCode";
import { completionsTurn, OPENROUTER_URL } from "./completions";
import { HANDOFF_CHARS, handoff, LOCAL_HANDOFF_CHARS } from "./handoff";
import type { KnownModel, ModelLists } from "./models";
import { responsesTurn } from "./responses";
import { ChatError, imageError, tooLong, type ChatImage, type Steering } from "./shared";
import { scopeContext, scopeOf } from "./scope";
import { describeStep, type Step } from "./steps";

/** What a turn reports as it goes (chats.ts turns these into the conversation's events, core/chat.ts). */
export type TurnEvent =
  | { type: "text" | "thinking"; delta: string }
  /** A tool call in plain words (steps.ts): `title` when done, `doing` while it runs, `failed`, and whether it only looked. */
  | ({ type: "tool"; id: string; name: string } & Step)
  | { type: "tool-result"; id: string; ok: boolean; summary: string }
  /** Claude Code with full access asks before using one of its tools (answered over POST /api/chat/permission). */
  | { type: "permission"; id: string; title: string; detail: string }
  | { type: "notice"; text: string }
  /** The model read these messages, sent while the reply ran. */
  | { type: "steered"; ids: string[] };

export type Emit = (e: TurnEvent) => void;

/** A tool as providers see it: JSON Schema input. */
export type ChatTool = { name: string; description: string; schema: Record<string, unknown> };

/** What a provider adapter needs to run one turn (possibly many model calls). */
export type TurnInput = {
  apiKey: string;
  model: string;
  /** What the provider says about it, when it has. */
  known?: KnownModel;
  /** How hard the person wants it to think (the model may not have it: core's effortOf). */
  effort?: Effort;
  /** Where the Chat Completions API is (OpenRouter's, or the person's own server). */
  baseUrl?: string;
  /** Environment variables the person set for the provider. */
  vars: EnvVars;
  system: string;
  tools: ChatTool[];
  /** Provider-native history; the adapter appends to it. */
  history: unknown[];
  userText: string;
  /** Images the person attached to this message. */
  images: ChatImage[];
  /** The plain-words step for a tool call (names layers from the design). */
  describe: (name: string, input: unknown) => Step;
  runTool: (name: string, input: unknown) => Promise<ToolOutput>;
  emit: Emit;
  signal: AbortSignal;
  /** Messages the person sends while this runs: read them between steps (shared.ts steerText). */
  steering: Steering;
};

/** Used when none is chosen and the provider doesn't say what it has (otherwise it's the first of its list, models.ts). */
const DEFAULT_MODELS: Partial<Record<Provider, string>> = {
  anthropic: "claude-opus-5-5",
  openai: "gpt-6.2-sol",
};

/** The chat's own instructions on top of the agent guide (Claude Code gets the guide from MCP). */
export const CHAT_ROLE = `## You are the built-in assistant
You run inside the design editor's chat panel. The person sees every change live on the canvas as you make it, and can undo your whole turn with one click.
- Act, don't ask: make reasonable design decisions and build. Ask only when the request is truly ambiguous.
- Each message starts with a [Context: …] line saying which page the person is viewing and what they have selected.
- A selection is the scope of the message. With layers selected, the message is about them: "this", "it", "make it better", "fix the spacing" mean the selected layers and what's inside them. Change those, and leave everything else as it is (their parent, siblings, the rest of the frame, other frames), unless the message clearly asks for more ("the whole page", "every card", "the header too"). Improving a selected card means a better card: its own styles and its contents, redesigned as boldly as it needs. If something outside it should change too, suggest it in your reply instead of doing it. With nothing selected, the page is yours to work on.
- Your draws and edits come back with a picture and a list of problems: fix what's off before you finish. You don't need context, done, finish or show here: the chat already shows your work and makes the whole turn one undo step.
- Finish with one or two short sentences on what you did. No lists of every property you set.`;

export const SYSTEM_PROMPT = `${AGENT_GUIDE}
${CHAT_ROLE}`;

/** Added for Claude Code with full access. */
export const fullAccessRole = (designDir: string) => `## Full access
Besides the design's tools you have your usual tools (files, terminal, web), working in the folder the design is in. The design itself is the folder ${designDir}.
- Change the design only with the design tools, never by editing its files: that way the person sees each change live and can undo the turn.
- Use the rest for what the request needs around the design: read the person's code and components, turn a design into code, look things up.`;

let toolCache: ChatTool[] | null = null;
export function chatTools(): ChatTool[] {
  toolCache ??= allTools()
    .filter((t) => !t.hostedOnly)
    .map((t) => {
      const schema = z.toJSONSchema(z.object(t.input)) as Record<string, unknown>;
      delete schema.$schema;
      return { name: t.name, description: t.description, schema };
    });
  return toolCache;
}

/**
 * What the models of one kind have of a conversation: its messages in their provider's own format (for Claude Code,
 * its session id). They can switch among themselves: a provider leaves out what the next one can't read.
 */
export type Memory = {
  kind: string;
  /** The model that was asked last. */
  model: string;
  history: unknown[];
  /** The last message they were asked, and the reply they gave: what came after is news to them. */
  asked: string;
  reply: string;
};
/** Everyone's who took part, the latest first. */
export type ModelState = { memories: Memory[] };

/**
 * Claude Code keeps its instructions for a whole session, and full access has its own. Another profile's is another
 * account, which has none of the first one's sessions, and can't read all of its messages.
 */
const kindOf = (provider: Provider, access: string, profile = FIRST_PROFILE) =>
  (provider === "claude-code" ? `claude-code:${access === "design" ? "design" : "files"}` : provider) +
  (profile === FIRST_PROFILE ? "" : `@${profile}`);

/** What was kept, also by a Forma from when a conversation had one model only. */
export function readModelState(saved: unknown): ModelState {
  const { memories, provider, model, history } = (saved ?? {}) as Partial<ModelState> & Record<string, unknown>;
  if (Array.isArray(memories)) return { memories };
  if (typeof provider !== "string" || typeof model !== "string" || !Array.isArray(history) || !history.length) return { memories: [] };
  const [name, variant = ""] = model.split("|");
  // Before the Responses API, OpenAI's was in a format that isn't read anymore.
  if (provider === "openai" && variant !== "responses") return { memories: [] };
  return { memories: [{ kind: kindOf(provider as Provider, variant), model: name, history, asked: "", reply: "" }] };
}

/** Who would answer now: the model, if it's known, and the profile. */
export async function answererNow({ ai, profile }: Settings, lists?: ModelLists): Promise<AnsweredBy> {
  const { provider } = ai;
  const models = (await lists?.kept(provider)) ?? [];
  const id = ai.models[provider] || (provider === "claude-code" ? "" : models[0]?.id || DEFAULT_MODELS[provider] || "");
  const model = answeringModel(models, id, provider === "claude-code" || provider === "anthropic");
  return { ...(model ? { model } : {}), ...(profile ? { profile } : {}) };
}

/**
 * Context for the model, before the message: where the person is and what's selected, and with a
 * selection, the scope rule and the selected layers' HTML (chat/scope.ts).
 */
export function contextLine(ctx: ToolContext, scope: string[]): string {
  const doc = ctx.ws.doc;
  const pageId = ctx.ws.sync.currentPage(ctx.user?.id);
  const page = listPages(doc).find((p) => p.id === pageId) ?? listPages(doc)[0];
  const sel = ctx.ws.sync.selection(ctx.user?.id).filter((id) => getNode(doc, id));
  const selected = sel.length
    ? sel
        .slice(0, 20)
        .map((id) => `#${id} (${layerName(doc, id)})`)
        .join(", ")
    : "nothing";
  const line = `[Context: viewing page "${page?.name ?? "Page 1"}" #${page?.id ?? "?"}; selected: ${selected}]`;
  return scope.length ? `${line}\n${scopeContext(doc, scope)}` : line;
}

export type TurnOptions = {
  /** Continued, and updated as the turn goes. */
  model: ModelState;
  /** The conversation as people see it, right now: for a model that wasn't there. */
  transcript: () => ChatItem[];
  /** The message in it, and the reply this turn makes. */
  userId: string;
  replyId: string;
  message: string;
  images: ChatImage[];
  /** The person asked for this message again after discarding the previous reply ("Try again"); "undone": its changes were undone. */
  retry?: "undone" | "again";
  settings: Settings;
  /** The models of the person's providers. */
  lists?: ModelLists;
  ctx: ToolContext;
  /** Every change the turn makes carries it: one step on the agent undo stack. */
  origin: AgentOrigin;
  steering: Steering;
  emit: Emit;
  signal: AbortSignal;
  /**
   * Where the Claude Code on this machine reaches the design's MCP endpoint. Missing on a team server,
   * which doesn't offer Claude Code: it would run on one person's plan for everybody.
   */
  claudeCodeUrl?: string;
};

/** How often one reply may start over because its conversation got too long. */
const MAX_RESTARTS = 5;

/** Run one turn. Resolves with why it stopped. */
export async function runTurn(opts: TurnOptions): Promise<string> {
  const { settings, emit, steering, origin, model: state } = opts;
  const provider = settings.ai.provider;
  const chosen = settings.ai.models[provider];
  const effort = settings.ai.efforts[provider];
  // OpenRouter's list is long, and only says what a model may be told.
  const asks = provider in DEFAULT_MODELS || (provider === "openrouter" && !!effort);
  const known = asks ? await opts.lists?.find(provider, chosen) : undefined;
  const model = chosen || known?.id || DEFAULT_MODELS[provider] || "";
  const apiKey = settings.ai.keys[provider] ?? (provider === "local" ? "local" : "");
  const vars = envOf(settings, provider);
  // A local model or Claude Code means "a program on this machine": fine on your own. On a team's server the
  // first would let people make the server call into its own network, the second would run Claude for others.
  if (provider === "local" && !opts.ctx.allowPrivateUrls)
    throw new ChatError("Local models aren't available on hosted servers. Choose Anthropic, OpenAI or OpenRouter.", "setup");
  if (provider === "claude-code" && !opts.claudeCodeUrl)
    throw new ChatError("Claude Code works only when you run Forma on your own computer, or on a personal server.", "setup");
  if (provider !== "claude-code") {
    if (!model) throw new ChatError(`Choose a model for ${provider} in chat settings.`, "setup");
    if (!apiKey && !vars.ANTHROPIC_AUTH_TOKEN)
      throw new ChatError(
        `Add your ${provider === "openrouter" ? "OpenRouter" : provider === "openai" ? "OpenAI" : "Anthropic"} API key in chat settings.`,
        "setup",
      );
  }

  const { access } = settings.ai;
  const kind = kindOf(provider, access, settings.profile?.id);
  const memory: Memory = state.memories.find((m) => m.kind === kind) ?? { kind, model, history: [], asked: "", reply: "" };

  const ws = opts.ctx.ws;
  const { images } = opts;
  const again = opts.retry
    ? `\n[The person discarded the previous reply to this message${opts.retry === "undone" ? " (its changes are undone)" : ""} and asks again. Take a fresh approach.]`
    : "";
  // The selection when the message was sent is what the turn is about, whatever the person selects meanwhile.
  const scope = scopeOf(ws.doc, ws.sync.selection(opts.ctx.user?.id));
  const asked = `${contextLine(opts.ctx, scope)}${again}${images.length ? `\n[${images.length} image${images.length === 1 ? "" : "s"} attached]` : ""}\n\n${opts.message}`;
  const ctx: ToolContext = { ...opts.ctx, origin, scope, made: new Set() };
  // Whether the model said or did anything yet, since it was asked (again).
  let answered = false;
  const said: Emit = (e) => {
    answered ||= e.type !== "notice";
    emit(e);
  };

  /** Ask the model, with what it has of the conversation, and what it has to be told of it. */
  const ask = async (): Promise<string> => {
    const items = opts.transcript();
    // The last of it that it was there for.
    let since = memory.history.length ? items.findLastIndex((it) => it.id === memory.reply || it.id === memory.asked) : -1;
    // That isn't in there anymore (or, from an earlier Forma, not known): if others were here since, it can't be told what it missed.
    if (since < 0 && memory === state.memories[0]) since = memory.history.length ? items.length : -1;
    if (since < 0) memory.history = [];
    const max = provider === "local" ? LOCAL_HANDOFF_CHARS : HANDOFF_CHARS;
    const userText = `${handoff(ws.doc, items, opts.userId, since, max)}${asked}`;
    Object.assign(memory, { model, asked: opts.userId, reply: opts.replyId });
    state.memories = [memory, ...state.memories.filter((m) => m !== memory)];
    answered = false;

    if (provider === "claude-code") {
      // Claude Code keeps the conversation itself; we keep its session id.
      return claudeCodeTurn({
        model,
        effort,
        access,
        vars,
        designDir: ws.dir,
        sessionId: memory.history[0] as string | undefined,
        onSession: (id) => {
          memory.history = [id];
        },
        system: access === "design" ? CHAT_ROLE : `${CHAT_ROLE}\n\n${fullAccessRole(ws.dir)}`,
        userText,
        images,
        // The server listens on 127.0.0.1; "localhost" may resolve to ::1 first.
        mcpUrl: opts.claudeCodeUrl!.replace("//localhost:", "//127.0.0.1:"),
        ctx,
        emit: said,
        signal: opts.signal,
        steering,
      });
    }
    const input: TurnInput = {
      apiKey,
      model,
      known,
      effort,
      vars,
      baseUrl: provider === "openrouter" ? OPENROUTER_URL : settings.ai.localUrl,
      system: SYSTEM_PROMPT,
      tools: chatTools(),
      history: memory.history,
      userText,
      images,
      describe: (name, args) => describeStep(name, args, ws.doc),
      runTool: (name, args) => callTool(name, args, ctx),
      emit: said,
      signal: opts.signal,
      steering,
    };
    if (provider === "anthropic") return anthropicTurn(input);
    if (provider === "openai") return responsesTurn(input);
    return completionsTurn(input, { images: provider !== "local" });
  };

  ws.agents.begin();
  // What it had of the conversation before it was told about it instead, and how much of that is from before this turn.
  let lost: { history: unknown[]; had: number } | undefined;
  let shortened = false;
  try {
    // A model with room for little can fill it again and again: not forever.
    for (let restarts = 0; ; restarts++) {
      const had = memory.history.length;
      try {
        const stop = await ask();
        if (shortened) emit({ type: "notice", text: "This chat got long, so the AI went on with a shorter version of it." });
        return stop;
      } catch (e) {
        const err = images.length ? imageError(e, model) : e;
        const full = tooLong(e);
        // Gone, refused, or too long by now: it starts over, told what was said and done.
        const over = full ? restarts < MAX_RESTARTS && (had || answered) : had && !answered && refused(e);
        if (!(err instanceof ChatError) && !opts.signal.aborted && over) {
          lost = { history: memory.history, had };
          memory.history = [];
          shortened ||= full;
          continue;
        }
        // It wasn't that: what it had is worth more.
        const back = lost && !answered ? lost : { history: memory.history, had };
        memory.history = back.history;
        // Images the model can't read would fail every later turn too: forget this message.
        if (err instanceof ChatError && err.code === "images") memory.history.length = back.had;
        // Another API key wouldn't help.
        if (vars.ANTHROPIC_AUTH_TOKEN && provider === "anthropic" && [401, 403].includes((e as { status?: number }).status ?? 0))
          throw new Error("ANTHROPIC_AUTH_TOKEN isn't accepted. Change it in Settings › AI chat.");
        throw err;
      }
    }
  } finally {
    ws.agents.end();
  }
}

/**
 * The provider didn't take the conversation as it is: a session Claude Code cleaned up (it does after 30 days) or that
 * belongs to another account, or what one of its models doesn't read of another's.
 */
function refused(e: unknown): boolean {
  const { status, message } = (e ?? {}) as { status?: unknown; message?: unknown };
  return status === 400 || status === 404 || status === 422 || /No conversation found|This session was started with/i.test(String(message));
}
