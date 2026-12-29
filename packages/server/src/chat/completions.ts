/**
 * Chat turns over the Chat Completions API: OpenRouter, and local servers
 * (Ollama, LM Studio, llama.cpp, vLLM). Streams text and tool calls over
 * server-sent events. OpenAI itself has a newer one (responses.ts).
 */
import type { ToolOutput } from "../tools";
import { effortOf } from "@forma/core";
import type { TurnInput } from "./agent";
import { post, runCall, sse, steerText } from "./shared";

/** Where OpenRouter is (tests have their own). */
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

const textOf = (out: ToolOutput) => out.content.map((c) => (c.type === "text" ? c.text : "[image attached below]")).join("\n") || "(empty)";

export async function completionsTurn(t: TurnInput, opts: { images: boolean }): Promise<string> {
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

  // Only OpenRouter says which models can be told.
  const effort = t.known && effortOf(t.known, t.effort);

  // No step limit: the turn runs until the model is done, or the person stops it.
  for (let step = 0; ; step++) {
    const body = await post(t.baseUrl!, "/chat/completions", t, {
      model: t.model,
      stream: true,
      messages: [{ role: "system", content: t.system }, ...history],
      tools,
      ...(effort ? { reasoning: { effort } } : {}),
    });

    let text = "";
    let finish = "stop";
    const calls: ToolCall[] = [];
    for await (const chunk of sse<Chunk>(body)) {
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
      const { name, arguments: args } = call.function;
      const out = await runCall(t, { id: call.id, name, args }, finish === "length" ? "Not run: the response was cut off." : undefined);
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
