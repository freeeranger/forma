/**
 * A conversation in words, for a model that wasn't there: each provider's models remember it in a format of their
 * own (agent.ts), so one from another provider is told what was said and done. One that comes back after another
 * took over is told what it missed. The design itself needs no telling: every model sees it as it is now.
 */
import type * as Y from "yjs";
import { type ChatItem, madeRoots } from "@forma/core";

type Reply = Extract<ChatItem, { role: "assistant" }>;

/** About 12,000 tokens; a model on the person's own machine may have room for little more than that. */
export const HANDOFF_CHARS = 48_000;
export const LOCAL_HANDOFF_CHARS = 12_000;

/** The middle goes: how a message starts and how it ends say the most. */
function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const half = Math.floor((max - 20) / 2);
  return `${text.slice(0, half).trimEnd()}\n[…]\n${text.slice(-half).trimStart()}`;
}

/** What a reply said and did, in order. Looking around isn't worth a word. */
function reply(doc: Y.Doc, it: Reply): string {
  const out: string[] = [];
  let did: string[] = [];
  const flush = () => {
    if (did.length) out.push(`[Did: ${did.join("; ")}]`);
    did = [];
  };
  for (const p of it.parts) {
    if (p.kind === "tool") {
      if (!p.look && p.status !== "running") did.push(p.status === "ok" ? p.title : (p.failed ?? `${p.title} (failed)`));
      continue;
    }
    if (p.kind !== "text" && p.kind !== "steer") continue;
    flush();
    if (p.kind === "steer") out.push(`[The person, meanwhile: ${p.text.trim()}]`);
    else if (p.text.trim()) out.push(p.text.trim());
  }
  flush();
  if (it.summary) {
    const made = madeRoots(doc, it).slice(0, 8);
    out.push(
      `[Result: ${it.summary}${made.length ? ` (${made.map((id) => `#${id}`).join(", ")})` : ""}${it.undone ? "; the person undid it" : ""}]`,
    );
  }
  return out.join("\n");
}

function told(doc: Y.Doc, it: ChatItem): string {
  if (it.role === "user") {
    const n = it.images?.length ?? 0;
    return `Person: ${it.text}${n ? `\n[${n === 1 ? "An image was" : `${n} images were`} attached, which you can't see]` : ""}`;
  }
  if (it.role === "assistant") {
    const said = reply(doc, it);
    return said && `Assistant: ${said}`;
  }
  // "Stopped." is worth knowing. That it started over is how Forma did this before; errors were between it and the provider.
  return it.role === "notice" && !/^Started a new conversation/.test(it.text) ? `[${it.text}]` : "";
}

/** As much as fits: what the conversation started with, and the latest of it. */
function fit(blocks: string[], max: number): string {
  const all = blocks.map((b) => clip(b, Math.floor(max / 3)));
  const [first, ...rest] = all;
  let left = max - first.length;
  let from = rest.length;
  while (from > 0 && rest[from - 1].length + 2 <= left) left -= rest[--from].length + 2;
  return [first, ...(from ? [`[… ${from} more left out …]`] : []), ...rest.slice(from)].join("\n\n");
}

/**
 * What to tell a model about a conversation before it's asked `userId`. `since`: the last of it that it knows (its
 * place in `items`), -1 for nothing. "" when there's nothing to tell.
 */
export function handoff(doc: Y.Doc, items: ChatItem[], userId: string, since: number, max: number): string {
  const at = items.findLastIndex((it) => it.id === userId);
  const words = (some: ChatItem[]) => some.map((it) => told(doc, it)).filter(Boolean);
  const missed = items.slice(since + 1, Math.max(at, 0));
  const before = missed.some((it) => it.role === "user" || it.role === "assistant") ? words(missed) : [];
  // A reply to this very message that was cut off, by an error or because the conversation got too long.
  const begun = words(items.slice(Math.max(at, since) + 1)).join("\n\n");
  const parts: string[] = [];
  if (before.length) {
    parts.push(
      since < 0
        ? "[Earlier in this conversation, which you take over from here: what the person and the assistant said, and what the assistant did to the design.]"
        : "[Since your last reply, this conversation went on without you. What was said and done meanwhile:]",
      fit(before, begun ? Math.floor(max / 2) : max),
      "[End of what came before. The design may have changed since: look at it before you build on this.]",
    );
  }
  if (begun)
    parts.push(
      `[The message below was already being worked on when it was cut off. What was said and done for it so far (it's in the design; don't do it again, carry on from there):]\n${clip(begun, Math.floor(max / 2))}\n[End of what was done so far.]`,
    );
  return parts.length ? `${parts.join("\n\n")}\n\n` : "";
}
