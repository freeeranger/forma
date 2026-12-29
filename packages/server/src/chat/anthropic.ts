/**
 * Chat turns with Claude, through the official Anthropic SDK: a streaming
 * manual tool loop. Text and thinking summaries stream to the editor; each
 * assistant message is appended to the history exactly as returned.
 */
import Anthropic, { type ClientOptions } from "@anthropic-ai/sdk";
import { type Effort, effortOf, type EnvVars } from "@forma/core";
import type { ToolOutput } from "../tools";
import type { TurnInput } from "./agent";
import type { KnownModel } from "./models";
import { customHeaders, steerText, summarize, urlOf } from "./shared";

type Params = Anthropic.Beta.MessageCreateParamsStreaming;

/** If the model declines, the API reruns the request on a fallback model chosen by refusal category. */
export const FALLBACK_BETA = "server-side-fallback-2026-07-01";

/**
 * Models with adaptive thinking (and effort) and with server-side refusal fallbacks, for when Anthropic hasn't said
 * (models.ts asks it).
 */
const ADAPTIVE = /^claude-(fable|mythos|opus|sonnet|haiku)-5|^claude-opus-4-[678]|^claude-sonnet-4-6/;
const FALLBACKS = /^claude-(fable-5-[12]|opus-5(-[56])?|sonnet-5-[56])$/;

export function modelParams(model: string, known?: KnownModel, chosen?: Effort): Partial<Params> & { max_tokens: number } {
  const p: Partial<Params> & { max_tokens: number } = { max_tokens: Math.min(64000, known?.maxTokens ?? 64000) };
  const adaptive = known?.adaptive ?? ADAPTIVE.test(model);
  if (adaptive) p.thinking = { type: "adaptive", display: "summarized" };
  const effort = known ? effortOf(known, chosen) : adaptive ? (chosen ?? "high") : undefined;
  if (effort) p.output_config = { effort };
  if (known?.fallbacks ?? FALLBACKS.test(model)) {
    p.betas = [FALLBACK_BETA];
    p.fallbacks = "default";
  }
  return p;
}

function toolResult(id: string, out: ToolOutput): Anthropic.Beta.BetaToolResultBlockParam {
  return {
    type: "tool_result",
    tool_use_id: id,
    is_error: !!out.isError,
    content: out.content.map((c) =>
      c.type === "text"
        ? { type: "text" as const, text: c.text || "(empty)" }
        : { type: "image" as const, source: { type: "base64" as const, media_type: "image/png" as const, data: c.data } },
    ),
  };
}

/**
 * What goes back of an answer another model finished, because the first one declined partway: the thinking and tool
 * calls from before it took over stay out.
 */
export function sendBack(content: Anthropic.Beta.BetaContentBlock[]): Anthropic.Beta.BetaContentBlock[] {
  const taken = content.findLastIndex((b) => b.type === "fallback");
  return content.filter((b, i) => i >= taken || !["thinking", "redacted_thinking", "connector_text", "tool_use"].includes(b.type));
}

/** The conversation has an answer like that in it. */
const handedOver = (history: Anthropic.Beta.BetaMessageParam[]) =>
  history.some((m) => Array.isArray(m.content) && m.content.some((b) => b.type === "fallback"));

/** The SDK, with the variables the person set as it would read them from the environment itself. */
export function anthropicClient(apiKey: string, vars: EnvVars, options?: ClientOptions): Anthropic {
  const { ANTHROPIC_AUTH_TOKEN: authToken, ANTHROPIC_CUSTOM_HEADERS: headers } = vars;
  return new Anthropic({
    ...(authToken ? { authToken } : { apiKey }),
    baseURL: urlOf(vars, "ANTHROPIC_BASE_URL"),
    ...(headers ? { defaultHeaders: customHeaders(headers) } : {}),
    ...options,
  });
}

export async function anthropicTurn(t: TurnInput): Promise<string> {
  const client = anthropicClient(t.apiKey, t.vars);
  const history = t.history as Anthropic.Beta.BetaMessageParam[];
  // The person's images first, then the text (Claude reads images best before the question).
  history.push({
    role: "user",
    content: t.images.length
      ? [
          ...t.images.map((img) => ({
            type: "image" as const,
            source: { type: "base64" as const, media_type: img.mediaType, data: img.data },
          })),
          { type: "text" as const, text: t.userText },
        ]
      : t.userText,
  });
  const tools: Anthropic.Beta.BetaTool[] = t.tools.map((tool, i) => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.schema as Anthropic.Beta.BetaTool.InputSchema,
    eager_input_streaming: true,
    // Tools and system prompt never change: cache them.
    ...(i === t.tools.length - 1 ? { cache_control: { type: "ephemeral" as const } } : {}),
  }));

  let retries = 0;
  // No step limit: the turn runs until the model is done, or the person stops it.
  for (;;) {
    const params = modelParams(t.model, t.known, t.effort);
    // It's only read with the beta, also by a model without fallbacks of its own.
    if (!params.betas && handedOver(history)) params.betas = [FALLBACK_BETA];
    const stream = client.beta.messages.stream(
      {
        model: t.model,
        system: [{ type: "text", text: t.system }],
        tools,
        messages: history,
        cache_control: { type: "ephemeral" },
        ...params,
      },
      { signal: t.signal },
    );

    let message: Anthropic.Beta.BetaMessage;
    try {
      for await (const ev of stream) {
        if (ev.type !== "content_block_delta") continue;
        if (ev.delta.type === "text_delta") t.emit({ type: "text", delta: ev.delta.text });
        else if (ev.delta.type === "thinking_delta") t.emit({ type: "thinking", delta: ev.delta.thinking });
      }
      message = await stream.finalMessage();
      retries = 0;
    } catch (err) {
      // Unparseable streamed tool input or a dropped connection: re-issue the turn. API errors are real.
      if (err instanceof Anthropic.APIError || t.signal.aborted || retries++ >= 2) throw err;
      continue;
    }

    // What it was making is cut off, and there's no room to go on: the caller finds a way.
    if (message.stop_reason === "model_context_window_exceeded") throw new Error("The conversation is over the model's context window.");
    const content = sendBack(message.content);
    history.push({ role: "assistant", content });
    const uses = content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");

    if (message.stop_reason === "pause_turn") continue;
    if (message.stop_reason === "refusal" || message.stop_reason === "max_tokens") {
      // Tool input may be cut off: answer every tool call without running it, so the history stays valid.
      if (uses.length) {
        const why = message.stop_reason === "refusal" ? "Not run: the response was declined." : "Not run: the response was cut off.";
        history.push({
          role: "user",
          content: uses.map((u) => toolResult(u.id, { isError: true, content: [{ type: "text", text: why }] })),
        });
      }
      t.emit({
        type: "notice",
        text: message.stop_reason === "refusal" ? "The model declined to continue." : "The response hit the length limit.",
      });
      return message.stop_reason;
    }
    if (!uses.length) {
      // A message sent while it worked, that it hasn't read yet: the turn goes on with it.
      if (t.signal.aborted || !t.steering.pending.length) return message.stop_reason ?? "end_turn";
      const steer = t.steering.take();
      history.push({ role: "user", content: steerText(steer) });
      t.emit({ type: "steered", ids: steer.map((m) => m.id) });
      continue;
    }

    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const use of uses) {
      t.emit({ type: "tool", id: use.id, name: use.name, ...t.describe(use.name, use.input) });
      const out = t.signal.aborted
        ? { isError: true, content: [{ type: "text" as const, text: "Stopped by the person." }] }
        : await t.runTool(use.name, use.input);
      t.emit({ type: "tool-result", id: use.id, ok: !out.isError, summary: summarize(out) });
      results.push(toolResult(use.id, out));
    }
    // All results of one assistant message go back in a single user message, with what the person sent
    // meanwhile after them.
    const steer = t.signal.aborted ? [] : t.steering.take();
    history.push({ role: "user", content: steer.length ? [...results, { type: "text", text: steerText(steer) }] : results });
    if (steer.length) t.emit({ type: "steered", ids: steer.map((m) => m.id) });
    if (t.signal.aborted) return "stopped";
  }
}
