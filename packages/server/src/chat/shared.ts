/** Helpers shared by the chat provider adapters. */
import type { ToolOutput } from "../tools";

/** Model calls per turn before the assistant pauses and asks to continue. */
export const MAX_STEPS = 40;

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
