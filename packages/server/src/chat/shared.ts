/** Helpers shared by the chat provider adapters. */
import type { EnvVars } from "@forma/core";
import type { ToolOutput } from "../tools";
import type { TurnInput } from "./agent";

/** Short, readable summary of a tool result for the chat transcript. */
export function summarize(out: ToolOutput): string {
  const t = out.content.find((c) => c.type === "text");
  const text = t && t.type === "text" ? t.text : out.content.some((c) => c.type === "image") ? "Rendered" : "";
  const first = text.split("\n")[0];
  return first.length > 160 ? `${first.slice(0, 159)}…` : first;
}

/** An image the person attached to a message (already downscaled by the editor). */
export type ChatImage = { mediaType: "image/png" | "image/jpeg" | "image/webp"; data: string };

/** At most this many images per message, each at most this big (base64 characters, ~6 MB of image). */
export const MAX_IMAGES = 4;
const MAX_IMAGE_CHARS = 8_000_000;

/** Images from a request body ([{ mediaType, data }]); throws a message for the person when they don't fit. */
export function parseImages(raw: unknown): ChatImage[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new Error("Images must be a list.");
  if (raw.length > MAX_IMAGES) throw new Error(`Attach at most ${MAX_IMAGES} images to one message.`);
  return raw.map((img) => {
    const { mediaType, data } = (img ?? {}) as { mediaType?: unknown; data?: unknown };
    if (mediaType !== "image/png" && mediaType !== "image/jpeg" && mediaType !== "image/webp")
      throw new Error("Images must be PNG, JPEG or WebP.");
    if (typeof data !== "string" || !data || data.length > MAX_IMAGE_CHARS || !/^[A-Za-z0-9+/]+=*$/.test(data))
      throw new Error("An image is too large or unreadable.");
    return { mediaType, data };
  });
}

/**
 * An error the editor can act on: "auth" (key rejected) offers a key fix, "setup" (no key or model) the setup card,
 * "images" (the model can't read the attached images) sending without them.
 */
export type ChatErrorCode = "auth" | "setup" | "images";
export class ChatError extends Error {
  constructor(
    message: string,
    readonly code: ChatErrorCode,
  ) {
    super(message);
  }
}

/** A provider HTTP error; the status tells a rejected key apart from other failures. */
export class ProviderError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Extra headers a person set as an environment variable, the way the providers' SDKs read them: "Name: value" on each line. */
export function customHeaders(text = ""): Record<string, string> {
  const lines = text.split("\n").filter((l) => l.indexOf(":") > 0);
  return Object.fromEntries(lines.map((l) => [l.slice(0, l.indexOf(":")).trim().toLowerCase(), l.slice(l.indexOf(":") + 1).trim()]));
}

/** Where a person's variables send requests to instead ("https://gateway.example/v1"). */
export const urlOf = (vars: EnvVars, name: string) => vars[name]?.replace(/\/+$/, "") || undefined;

/** POST to a provider at `base`, and the stream it answers with. */
export async function post(
  base: string,
  path: string,
  t: TurnInput,
  body: object,
  headers?: Record<string, string>,
): Promise<ReadableStream<Uint8Array>> {
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${t.apiKey}`,
        "x-title": "Forma", // OpenRouter shows this as the app name
        ...headers,
      },
      body: JSON.stringify(body),
      signal: t.signal,
      redirect: "error",
    });
  } catch (e) {
    if (t.signal.aborted) throw e;
    throw new Error(`Couldn't reach ${base}: ${(e as Error).message}`);
  }
  if (!res.ok || !res.body) throw await providerError(res);
  return res.body;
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

/** The JSON of each server-sent event. */
export async function* sse<T>(body: ReadableStream<Uint8Array>): AsyncGenerator<T> {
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
        yield JSON.parse(data) as T;
      } catch {
        // keep-alive comments and partial lines
      }
    }
  }
}

/**
 * Run a tool the model called, shown in the chat as it goes. `args` is the JSON as the model wrote it; `not`: why it
 * isn't run after all.
 */
export async function runCall(t: TurnInput, call: { id: string; name: string; args: string }, not?: string): Promise<ToolOutput> {
  let input: unknown;
  try {
    input = call.args.trim() ? JSON.parse(call.args) : {};
  } catch {
    not ??= "Invalid JSON arguments. Call the tool again with valid JSON.";
  }
  t.emit({ type: "tool", id: call.id, name: call.name, ...t.describe(call.name, input) });
  if (t.signal.aborted) not ??= "Stopped by the person.";
  const out: ToolOutput = not ? { isError: true, content: [{ type: "text", text: not }] } : await t.runTool(call.name, input);
  t.emit({ type: "tool-result", id: call.id, ok: !out.isError, summary: summarize(out) });
  return out;
}

/** Turn any failure into the chat's error event. Works for ProviderError and the Anthropic SDK's APIError alike. */
export function describeError(e: unknown): { message: string; code?: ChatErrorCode } {
  if (e instanceof ChatError) return { message: e.message, code: e.code };
  const err = (e ?? {}) as { status?: unknown; apiMessage?: unknown; message?: unknown };
  const status = typeof err.status === "number" ? err.status : undefined;
  const detail =
    typeof err.apiMessage === "string" && err.apiMessage ? err.apiMessage : typeof err.message === "string" ? err.message : String(e);
  const message = status && !detail.startsWith(String(status)) ? `${detail} (${status})` : detail;
  return status === 401 || status === 403 ? { message, code: "auth" } : { message };
}

/**
 * A provider's refusal of the attached images ("this model doesn't support image input"), said plainly.
 * Anything else passes through unchanged.
 */
export function imageError(e: unknown, model: string): unknown {
  const err = (e ?? {}) as { status?: unknown; message?: unknown; apiMessage?: unknown };
  const status = typeof err.status === "number" ? err.status : 0;
  const text = `${typeof err.apiMessage === "string" ? err.apiMessage : ""} ${typeof err.message === "string" ? err.message : ""}`;
  if (status < 400 || status >= 500 || status === 401 || status === 403) return e;
  if (!/image|vision|multi-?modal|modalit/i.test(text)) return e;
  return new ChatError(
    `${model || "This model"} can't read the attached images (${text.trim().slice(0, 160)}). Choose a model that can, or send the message without them.`,
    "images",
  );
}

/** The conversation doesn't fit the model anymore, in the words (or the status, for too many pictures) of any provider. */
export function tooLong(e: unknown): boolean {
  const { status, message } = (e ?? {}) as { status?: unknown; message?: unknown };
  if (status === 429) return false;
  return (
    status === 413 ||
    /prompt is too long|context[ _-]?(length|window|size|limit)|maximum context|exceeds? the (available )?context/i.test(String(message))
  );
}

/** A message the person sent while a reply was running, to steer it. */
export type SteerMessage = { id: string; text: string };

/**
 * Messages sent while a reply runs ("steering"): the model reads them at its next step, between tool
 * calls, in the same turn. Adapters take what's waiting at each step (or, for Claude Code, pass each one
 * on as it comes); what's still here when the turn ends goes back to the person's queue.
 */
export class Steering {
  private waiting: SteerMessage[] = [];
  private listeners = new Set<(m: SteerMessage) => void>();

  add(m: SteerMessage) {
    this.waiting.push(m);
    for (const fn of this.listeners) fn(m);
  }

  /** Everything waiting, now read. */
  take(): SteerMessage[] {
    const all = this.waiting;
    this.waiting = [];
    return all;
  }

  /** Read one that was passed on (Claude Code confirmed it). */
  read(id: string): boolean {
    const i = this.waiting.findIndex((m) => m.id === id);
    if (i < 0) return false;
    this.waiting.splice(i, 1);
    return true;
  }

  get pending(): readonly SteerMessage[] {
    return this.waiting;
  }

  /** Each message as it comes (Claude Code takes them right away). */
  listen(fn: (m: SteerMessage) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}

/** How a steering message reads to the model. */
export const steerText = (msgs: readonly SteerMessage[]) =>
  `[The person sent this while you were working. Take it into account from here on; it may change what you're doing.]\n${msgs.map((m) => m.text).join("\n\n")}`;
