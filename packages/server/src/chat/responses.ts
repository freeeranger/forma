/**
 * Chat turns with OpenAI, over its Responses API (the only one where its newer models can use tools). Text and
 * summaries of the model's thinking stream to the editor. OpenAI is asked to keep nothing (`store: false`), so every
 * request has the whole conversation in it: what the model made goes back exactly as it came, its thinking (which
 * only OpenAI can read) included.
 */
import { type Effort, effortOf, type EnvVars } from "@forma/core";
import type { ToolOutput } from "../tools";
import type { TurnInput } from "./agent";
import { customHeaders, post, ProviderError, runCall, sse, steerText, urlOf } from "./shared";

/** Where OpenAI is (tests have their own). */
const OPENAI_URL = process.env.FORMA_OPENAI_URL ?? "https://api.openai.com/v1";

/** Where OpenAI is asked, and with what besides the key, going by the variables the person set (OpenAI's SDK has the same ones). */
export function openaiAt(vars: EnvVars): { baseUrl: string; headers: Record<string, string> } {
  const { OPENAI_ORG_ID: organization, OPENAI_PROJECT_ID: project } = vars;
  return {
    baseUrl: urlOf(vars, "OPENAI_BASE_URL") ?? OPENAI_URL,
    headers: {
      ...(organization ? { "openai-organization": organization } : {}),
      ...(project ? { "openai-project": project } : {}),
      ...customHeaders(vars.OPENAI_CUSTOM_HEADERS),
    },
  };
}

type Part = { type: "input_text"; text: string } | { type: "input_image"; image_url: string; detail: "auto" };
type Call = { type: "function_call"; call_id: string; name: string; arguments: string };
/** What the model makes: messages, thinking, tool calls. */
type Made = Call | { type: "message" | "reasoning" };
type Item =
  | Made
  | { role: "user"; content: string | Part[] }
  | { role: "assistant"; content: string }
  | { type: "function_call_output"; call_id: string; output: Part[] };

type Failure = { code?: string | null; message?: string };
type Event =
  | { type: "response.output_text.delta" | "response.refusal.delta" | "response.reasoning_summary_text.delta"; delta: string }
  | { type: "response.output_item.added" | "response.reasoning_summary_part.added" }
  | { type: "response.output_item.done"; item: Made }
  | { type: "response.completed" }
  | { type: "response.incomplete"; response: { incomplete_details?: { reason?: string } | null } }
  | { type: "response.failed"; response: { error?: Failure | null } }
  | ({ type: "error"; error?: Failure } & Failure);

const picture = (mediaType: string, data: string): Part => ({
  type: "input_image",
  image_url: `data:${mediaType};base64,${data}`,
  detail: "auto",
});

const output = (out: ToolOutput): Part[] =>
  out.content.length
    ? out.content.map((c) => (c.type === "text" ? { type: "input_text", text: c.text || "(empty)" } : picture("image/png", c.data)))
    : [{ type: "input_text", text: "(empty)" }];

/** A failure after the answer began. A picture it can't read counts as a refused request, as it does before that. */
function failure(e: Failure | null | undefined): Error {
  const message = e?.message || "OpenAI couldn't finish the reply.";
  return /image/.test(e?.code ?? "") ? new ProviderError(400, message) : new Error(message);
}

export async function responsesTurn(t: TurnInput): Promise<string> {
  const { baseUrl, headers } = openaiAt(t.vars);
  const history = t.history as Item[];
  history.push({
    role: "user",
    content: t.images.length
      ? [{ type: "input_text", text: t.userText }, ...t.images.map((img) => picture(img.mediaType, img.data))]
      : t.userText,
  });
  const tools = t.tools.map((tool) => ({
    type: "function",
    name: tool.name,
    description: tool.description,
    parameters: tool.schema,
    // Otherwise every argument would have to be given.
    strict: false,
  }));

  const effort = effortOf(t.known, t.effort);
  let reasoning: { summary?: "auto"; effort?: Effort } | undefined = { summary: "auto", ...(effort ? { effort } : {}) };
  const ask = (): Promise<ReadableStream<Uint8Array>> =>
    post(
      baseUrl,
      "/responses",
      t,
      { model: t.model, stream: true, store: false, instructions: t.system, input: history, tools, reasoning },
      headers,
    ).catch((e) => {
      // Not every account may see summaries, and not every model thinks: the reply matters more.
      const refused = e instanceof ProviderError && (e.status === 400 || e.status === 403) && /reasoning/i.test(e.message);
      if (!reasoning || !refused) throw e;
      reasoning = reasoning.summary && effort ? { effort } : undefined;
      return ask();
    });

  // No step limit: the turn runs until the model is done, or the person stops it.
  for (;;) {
    const body = await ask();

    let text = "";
    let ended = false;
    let cut: string | undefined;
    const made: Made[] = [];
    // Its thoughts and messages come in parts: each is a paragraph of its own.
    let part = false;
    let last = "";
    const say = (type: "text" | "thinking", delta: string) => {
      const said = part && last === type ? `\n\n${delta}` : delta;
      if (type === "text") text += said;
      t.emit({ type, delta: said });
      part = false;
      last = type;
    };
    for await (const e of sse<Event>(body)) {
      switch (e.type) {
        case "response.output_item.added":
        case "response.reasoning_summary_part.added":
          part = true;
          break;
        case "response.output_text.delta":
        case "response.refusal.delta":
          say("text", e.delta);
          break;
        case "response.reasoning_summary_text.delta":
          say("thinking", e.delta);
          break;
        case "response.output_item.done":
          made.push(e.item);
          break;
        case "response.completed":
          ended = true;
          break;
        case "response.incomplete":
          ended = true;
          cut = e.response.incomplete_details?.reason ?? "incomplete";
          break;
        case "response.failed":
          throw failure(e.response.error);
        case "error":
          throw failure(e.error ?? e);
      }
    }
    if (!ended) throw new Error("The connection to OpenAI broke off before the reply was done.");

    if (cut) {
      // What it was making may be cut off too: only its words stay.
      if (text) history.push({ role: "assistant", content: text });
      t.emit({ type: "notice", text: cut === "content_filter" ? "The model declined to continue." : "The response hit the length limit." });
      return cut;
    }
    history.push(...made);

    const calls = made.filter((m): m is Call => m.type === "function_call");
    for (const call of calls) {
      const out = await runCall(t, { id: call.call_id, name: call.name, args: call.arguments });
      history.push({ type: "function_call_output", call_id: call.call_id, output: output(out) });
    }
    if (t.signal.aborted) return "stopped";
    // What the person sent meanwhile: the turn goes on with it, even if the model was done.
    const steer = t.steering.take();
    if (steer.length) {
      history.push({ role: "user", content: steerText(steer) });
      t.emit({ type: "steered", ids: steer.map((m) => m.id) });
    } else if (!calls.length) return "stop";
  }
}
