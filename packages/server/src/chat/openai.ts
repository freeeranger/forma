/**
 * Chat turns with OpenAI-compatible Chat Completions APIs: OpenAI,
 * OpenRouter, and local servers (Ollama, LM Studio, llama.cpp, vLLM).
 * Streams text and tool calls over server-sent events.
 */
import type { ToolOutput } from "../tools";
import type { TurnInput } from "./agent";
import { ProviderError, steerText, summarize } from "./shared";

/** Where OpenAI and OpenRouter are (tests have their own). */
export const OPENAI_URL = process.env.FORMA_OPENAI_URL ?? "https://api.openai.com/v1";
export const OPENROUTER_URL = process.env.FORMA_OPENROUTER_URL ?? "https://openrouter.ai/api/v1";

type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
type Message =
  | { role: "system" | "user"; content: string | ContentPart[] }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };
type ContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

type Delta = {
  content?: string | null;
  reasoning?: string | null;
  reasoning_content?: string | null;
  tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[];
};
type Chunk = { choices?: { delta?: Delta; finish_reason?: string | null }[]; error?: { message?: string } };

async function* sse(body: ReadableStream<Uint8Array>): AsyncGenerator<Chunk> {
  const decoder = new TextDecoder();
  let buf = "";
  for await (const part of body as unknown as AsyncIterable<Uint8Array>) {
    buf += decoder.decode(part, { stream: true });
    for (let nl = buf.indexOf("\n"); nl >= 0; nl = buf.indexOf("\n")) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return;
      try {
        yield JSON.parse(data) as Chunk;
      } catch {
        // keep-alive comments and partial lines
      }
    }
  }
}

async function providerError(res: Response): Promise<ProviderError> {
  const body = await res.text().catch(() => "");
  try {
    const j = JSON.parse(body) as { error?: { message?: string } | string; message?: string };
    const m = typeof j.error === "string" ? j.error : (j.error?.message ?? j.message);
    if (m) return new ProviderError(res.status, m);
  } catch {
    // not JSON
  }
  return new ProviderError(res.status, `${res.status} ${res.statusText}${body ? `: ${body.slice(0, 300)}` : ""}`);
}

const textOf = (out: ToolOutput) => out.content.map((c) => (c.type === "text" ? c.text : "[image attached below]")).join("\n") || "(empty)";

export async function openaiTurn(t: TurnInput, opts: { images: boolean }): Promise<string> {
  const history = t.history as Message[];
  history.push({
    role: "user",
    content: t.images.length
      ? [
          { type: "text", text: t.userText },
          ...t.images.map((img) => ({ type: "image_url" as const, image_url: { url: `data:${img.mediaType};base64,${img.data}` } })),
        ]
      : t.userText,
  });
  const tools = t.tools.map((tool) => ({
    type: "function",
    function: { name: tool.name, description: tool.description, parameters: tool.schema },
  }));

  // No step limit: the turn runs until the model is done, or the person stops it.
  for (let step = 0; ; step++) {
    let res: Response;
    try {
      res = await fetch(`${t.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${t.apiKey}`,
          "x-title": "design", // OpenRouter shows this as the app name
        },
        body: JSON.stringify({ model: t.model, stream: true, messages: [{ role: "system", content: t.system }, ...history], tools }),
        signal: t.signal,
        redirect: "error",
      });
    } catch (e) {
      if (t.signal.aborted) throw e;
      throw new Error(`Couldn't reach ${t.baseUrl}: ${(e as Error).message}`);
    }
    if (!res.ok || !res.body) throw await providerError(res);

    let text = "";
    let finish = "stop";
    const calls: ToolCall[] = [];
    for await (const chunk of sse(res.body)) {
      if (chunk.error) throw new Error(chunk.error.message ?? "The model returned an error.");
      const choice = chunk.choices?.[0];
      if (!choice) continue;
      const d = choice.delta ?? {};
      if (d.content) {
        text += d.content;
        t.emit({ type: "text", delta: d.content });
      }
      const reasoning = d.reasoning ?? d.reasoning_content;
      if (reasoning) t.emit({ type: "thinking", delta: reasoning });
      for (const tc of d.tool_calls ?? []) {
        calls[tc.index] ??= { id: "", type: "function", function: { name: "", arguments: "" } };
        const call = calls[tc.index];
        if (tc.id) call.id = tc.id;
        if (tc.function?.name) call.function.name += tc.function.name;
        if (tc.function?.arguments) call.function.arguments += tc.function.arguments;
      }
      if (choice.finish_reason) finish = choice.finish_reason;
    }

    const toolCalls = calls.filter(Boolean).map((c, i) => ({ ...c, id: c.id || `call_${step}_${i}` }));
    history.push({ role: "assistant", content: text || null, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) });
    if (!toolCalls.length) {
      if (finish === "length") t.emit({ type: "notice", text: "The response hit the length limit." });
      // A message sent while it worked, that it hasn't read yet: the turn goes on with it.
      if (finish === "length" || t.signal.aborted || !t.steering.pending.length) return finish;
      const steer = t.steering.take();
      history.push({ role: "user", content: steerText(steer) });
      t.emit({ type: "steered", ids: steer.map((m) => m.id) });
      continue;
    }

    const images: string[] = [];
    for (const call of toolCalls) {
      t.emit({ type: "tool", id: call.id, name: call.function.name, ...t.describe(call.function.name, safeJson(call.function.arguments)) });
      let out: ToolOutput;
      const args = safeJson(call.function.arguments);
      if (finish === "length") out = { isError: true, content: [{ type: "text", text: "Not run: the response was cut off." }] };
      else if (args === undefined)
        out = { isError: true, content: [{ type: "text", text: "Invalid JSON arguments. Call the tool again with valid JSON." }] };
      else if (t.signal.aborted) out = { isError: true, content: [{ type: "text", text: "Stopped by the person." }] };
      else out = await t.runTool(call.function.name, args);
      t.emit({ type: "tool-result", id: call.id, ok: !out.isError, summary: summarize(out) });
      history.push({ role: "tool", tool_call_id: call.id, content: textOf(out) });
      for (const c of out.content) if (c.type === "image") images.push(c.data);
    }
    // Tool messages can't carry images; vision models get renders in a follow-up user message.
    if (images.length && opts.images) {
      history.push({
        role: "user",
        content: [
          { type: "text", text: "Rendered images from the tool calls above:" },
          ...images.map((data) => ({ type: "image_url" as const, image_url: { url: `data:image/png;base64,${data}` } })),
        ],
      });
    }
    if (t.signal.aborted) return "stopped";
    // What the person sent meanwhile, after the tool results.
    const steer = t.steering.take();
    if (steer.length) {
      history.push({ role: "user", content: steerText(steer) });
      t.emit({ type: "steered", ids: steer.map((m) => m.id) });
    }
  }
}

function safeJson(s: string): unknown {
  if (!s.trim()) return {};
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}
