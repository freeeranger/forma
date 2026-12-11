/** Helpers shared by the chat provider adapters. */
import { findTool, type ToolOutput } from "../tools";

/** Model calls per turn before the assistant pauses and asks to continue. */
export const MAX_STEPS = 40;

/** Short, readable summary of a tool result for the chat transcript. */
export function summarize(out: ToolOutput): string {
  const t = out.content.find((c) => c.type === "text");
  const text = t && t.type === "text" ? t.text : out.content.some((c) => c.type === "image") ? "Rendered" : "";
  const first = text.split("\n")[0];
  return first.length > 160 ? first.slice(0, 159) + "…" : first;
}

/** "Create frame: Home / Desktop", "Set styles (3 layers)"… for the transcript. */
export function toolTitle(name: string, input: unknown): string {
  const title = findTool(name)?.title ?? name;
  const a = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  if (typeof a.name === "string") return `${title}: ${a.name}`;
  if (Array.isArray(a.ids)) return `${title} (${a.ids.length} layer${a.ids.length === 1 ? "" : "s"})`;
  if (typeof a.query === "string") return `${title}: ${a.query}`;
  if (typeof a.url === "string") return `${title}: ${a.url}`;
  return title;
}

/** An error the editor can act on: "auth" (key rejected) offers a key fix, "setup" (no key or model) the setup card. */
export class ChatError extends Error {
  constructor(message: string, readonly code: "auth" | "setup") {
    super(message);
  }
}

/** A provider HTTP error; the status tells a rejected key apart from other failures. */
export class ProviderError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** Turn any failure into the chat's error event. Works for ProviderError and the Anthropic SDK's APIError alike. */
export function describeError(e: unknown): { message: string; code?: "auth" | "setup" } {
  if (e instanceof ChatError) return { message: e.message, code: e.code };
  const err = (e ?? {}) as { status?: unknown; apiMessage?: unknown; message?: unknown };
  const status = typeof err.status === "number" ? err.status : undefined;
  const detail = typeof err.apiMessage === "string" && err.apiMessage ? err.apiMessage : typeof err.message === "string" ? err.message : String(e);
  const message = status && !detail.startsWith(String(status)) ? `${detail} (${status})` : detail;
  return status === 401 || status === 403 ? { message, code: "auth" } : { message };
}
