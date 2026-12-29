/**
 * The built-in chat: an agent that edits the design with the same tools as
 * MCP agents, using the person's own API key (Anthropic, OpenAI, OpenRouter
 * or a local OpenAI-compatible model).
 *
 * This runs one turn. The model's side of a conversation is kept in each provider's
 * own message format, appended to and never rewritten (Claude's thinking blocks must
 * come back unchanged); chats.ts keeps the conversations. A whole turn is one step on
 * the agent undo stack.
 */
import { z } from "zod";
import { AGENT_GUIDE, type Effort, getNode, layerName, listPages } from "@forma/core";
import type { AgentOrigin } from "../agent";
import type { Provider, Settings } from "../settings";
import { allTools, callTool, type ToolContext, type ToolOutput } from "../tools";
import { anthropicTurn } from "./anthropic";
import { claudeCodeTurn } from "./claudeCode";
import { completionsTurn, OPENROUTER_URL } from "./completions";
import type { KnownModel, ModelLists } from "./models";
import { responsesTurn } from "./responses";
import { ChatError, imageError, type ChatImage, type Steering } from "./shared";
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
 * What the model has of a conversation: its messages in the provider's own format (for Claude Code, its
 * session id). It belongs to one model; another one starts over.
 */
export type ModelState = { provider: Provider | null; model: string; history: unknown[] };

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
  /** The conversation has replies already (so a model that starts over is worth a word). */
  continues: boolean;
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
  // A local model or Claude Code means "a program on this machine": fine on your own. On a team's server the
  // first would let people make the server call into its own network, the second would run Claude for others.
  if (provider === "local" && !opts.ctx.allowPrivateUrls)
    throw new ChatError("Local models aren't available on hosted servers. Choose Anthropic, OpenAI or OpenRouter.", "setup");
  if (provider === "claude-code" && !opts.claudeCodeUrl)
    throw new ChatError("Claude Code works only when you run Forma on your own computer, or on a personal server.", "setup");
  if (provider !== "claude-code") {
    if (!model) throw new ChatError(`Choose a model for ${provider} in chat settings.`, "setup");
    if (!apiKey)
      throw new ChatError(
        `Add your ${provider === "openrouter" ? "OpenRouter" : provider === "openai" ? "OpenAI" : "Anthropic"} API key in chat settings.`,
        "setup",
      );
  }

  // Claude Code's access changes its tools and working folder: that's a new conversation too. With OpenAI, one from
  // before the Responses API is in a format that this one doesn't read.
  const access = settings.ai.access;
  const kind = provider === "claude-code" ? access : provider === "openai" ? "responses" : "";
  const variant = kind ? `${model}|${kind}` : model;
  if (state.provider !== provider || state.model !== variant) {
    if (state.history.length) emit({ type: "notice", text: "Started a new conversation (the model or access changed)." });
    else if (opts.continues && !state.provider)
      emit({ type: "notice", text: "Started a new conversation: the AI doesn't have the earlier messages anymore." });
    Object.assign(state, { provider, model: variant, history: [] });
  }

  const ws = opts.ctx.ws;
  const { images } = opts;
  const again = opts.retry
    ? `\n[The person discarded your previous reply to this message${opts.retry === "undone" ? " (its changes are undone)" : ""} and asks again. Take a fresh approach.]`
    : "";
  // The selection when the message was sent is what the turn is about, whatever the person selects meanwhile.
  const scope = scopeOf(ws.doc, ws.sync.selection(opts.ctx.user?.id));
  const userText = `${contextLine(opts.ctx, scope)}${again}${images.length ? `\n[${images.length} image${images.length === 1 ? "" : "s"} attached]` : ""}\n\n${opts.message}`;
  const ctx: ToolContext = { ...opts.ctx, origin, scope, made: new Set() };
  ws.agents.begin();
  try {
    if (provider === "claude-code") {
      // Claude Code keeps the conversation itself; we keep its session id.
      const { sessionId, stop } = await claudeCodeTurn({
        model,
        effort,
        access,
        designDir: ws.dir,
        sessionId: state.history[0] as string | undefined,
        system: access === "design" ? CHAT_ROLE : `${CHAT_ROLE}\n\n${fullAccessRole(ws.dir)}`,
        userText,
        images,
        // The server listens on 127.0.0.1; "localhost" may resolve to ::1 first.
        mcpUrl: opts.claudeCodeUrl!.replace("//localhost:", "//127.0.0.1:"),
        ctx,
        emit,
        signal: opts.signal,
        steering,
      });
      if (sessionId) state.history = [sessionId];
      return stop;
    }
    const input: TurnInput = {
      apiKey,
      model,
      known,
      effort,
      baseUrl: provider === "openrouter" ? OPENROUTER_URL : settings.ai.localUrl,
      system: SYSTEM_PROMPT,
      tools: chatTools(),
      history: state.history,
      userText,
      images,
      describe: (name, args) => describeStep(name, args, ws.doc),
      runTool: (name, args) => callTool(name, args, ctx),
      emit,
      signal: opts.signal,
      steering,
    };
    const mark = state.history.length;
    try {
      if (provider === "anthropic") return await anthropicTurn(input);
      if (provider === "openai") return await responsesTurn(input);
      return await completionsTurn(input, { images: provider !== "local" });
    } catch (e) {
      const err = images.length ? imageError(e, model) : e;
      // Images the model can't read would fail every later turn too: forget this message.
      if (err instanceof ChatError && err.code === "images") state.history.length = mark;
      throw err;
    }
  } finally {
    ws.agents.end();
  }
}
