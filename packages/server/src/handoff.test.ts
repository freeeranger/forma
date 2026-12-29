/** A conversation goes on when the person switches models, whoever has it in memory (chat/agent.ts, chat/handoff.ts). */
import { after, afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ChatItem, type ChatMessage, takeovers } from "@forma/core";

const tmp = () => mkdtempSync(join(tmpdir(), "forma-handoff-"));
/** What a provider says next: words, a drawing, or an error. */
type Answer = string | { draw: string } | { status: number; message: string };
let answers: Answer[] = [];
/** Every request, as the text of its messages. */
let asked: { path: string; model: string; messages: string[] }[] = [];
const textOf = (m: Record<string, unknown>) => {
  const content = m.content ?? m.output ?? m.arguments ?? m.tool_calls ?? "";
  return typeof content === "string" ? content : JSON.stringify(content);
};
const api = createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += String(c);
  const sent = JSON.parse(body) as { model: string; messages?: object[]; input?: object[] };
  asked.push({ path: req.url!, model: sent.model, messages: (sent.input ?? sent.messages!.slice(1)).map((m) => textOf(m as never)) });
  const answer = answers.shift() ?? "Done.";
  if (typeof answer === "object" && "status" in answer) {
    res.writeHead(answer.status, { "content-type": "application/json" });
    return void res.end(JSON.stringify({ error: { message: answer.message } }));
  }
  res.writeHead(200, { "content-type": "text/event-stream" });
  const send = (e: object) => res.write(`data: ${JSON.stringify(e)}\n\n`);
  const args = typeof answer === "object" ? JSON.stringify({ html: answer.draw, look: false }) : "";
  if (sent.input) {
    if (typeof answer === "string") {
      send({ type: "response.output_text.delta", delta: answer });
      const content = [{ type: "output_text", text: answer }];
      send({ type: "response.output_item.done", item: { type: "message", role: "assistant", content } });
    } else send({ type: "response.output_item.done", item: { type: "function_call", call_id: "c1", name: "draw", arguments: args } });
    send({ type: "response.completed" });
  } else {
    const delta =
      typeof answer === "string"
        ? { content: answer }
        : { tool_calls: [{ index: 0, id: "c1", function: { name: "draw", arguments: args } }] };
    send({ choices: [{ delta, finish_reason: "stop" }] });
  }
  res.end();
});
await new Promise<void>((done) => api.listen(0, "127.0.0.1", done));
const base = `http://127.0.0.1:${(api.address() as AddressInfo).port}/v1`;
process.env.FORMA_CONFIG_DIR = tmp();
process.env.FORMA_OPENAI_URL = base;
process.env.FORMA_CLAUDE_BIN = join(import.meta.dirname, "../../../e2e/fixtures/fake-claude.mjs");
const { Chats } = await import("./chat/chats");
const { sendBack } = await import("./chat/anthropic");
const { tooLong } = await import("./chat/shared");
const { closeRenderer } = await import("./render");
const { Workspace } = await import("./workspace");
type Send = Parameters<InstanceType<typeof Chats>["send"]>;
type Again = Send[1]["again"];

let ws: InstanceType<typeof Workspace>;
let chats: InstanceType<typeof Chats>;
let dir: string;
let ai: Record<string, unknown>;
let profile: { id: string; name: string } | undefined;
let n = 0;
const use = (provider: string, model: string, access = "design") => {
  ai = { ...ai, provider, access, models: { ...(ai.models as object), [provider]: model } };
};
beforeEach(async () => {
  answers = [];
  asked = [];
  n = 0;
  dir = tmp();
  ai = { keys: { openai: "sk-test" }, models: {}, efforts: {}, env: {}, localUrl: base };
  profile = undefined;
  use("local", "llama-4");
  ws = new Workspace(join(dir, "a.forma"), { mcpUrl: "http://localhost:1/mcp", features: { chat: true, hosted: false, figma: false } });
  await ws.open();
  chats = new Chats(ws, () => join(dir, "chats"));
});
afterEach(() => ws.close());
after(async () => {
  api.closeAllConnections();
  api.close();
  await closeRenderer();
});

/** Send a message and wait for the reply; the transcript after it. */
async function say(message: string, again?: Again): Promise<ChatItem[]> {
  n++;
  let ended = () => {};
  const end = new Promise<void>((resolve) => (ended = resolve));
  await chats.send(
    "me",
    { chatId: "chat-1", userId: `user-${n}`, replyId: `reply-${n}`, message, images: [], thumbs: [], again },
    { settings: { ai, profile } as never, ctx: { ws, allowPrivateUrls: true } as never, claudeCodeUrl: "http://127.0.0.1:9/mcp" },
    (m: ChatMessage) => m.type === "end" && ended(),
  );
  await end;
  return transcript();
}
async function transcript(): Promise<ChatItem[]> {
  let items: ChatItem[] = [];
  await chats.attach("me", "chat-1", (m) => {
    if (m.type === "chat") items = m.items;
  });
  return items;
}
const lastWords = (items: ChatItem[]) => {
  const it = items.findLast((i) => i.role === "assistant");
  return it?.role === "assistant" ? it.parts.map((p) => (p.kind === "text" ? p.text : "")).join("") : "";
};
const kinds = (items: ChatItem[]) => items.map((it) => it.role).join(" ");

test("another provider's model is told what was said and done, once; the first one what it missed", async () => {
  answers = [{ draw: '<div data-name="Landing" style="width: 300px">Hi</div>' }, "Made a landing page.", "It's bolder now."];
  await say("A landing page for a roaster");

  use("openai", "gpt-9-sol");
  let items = await say("Make it bolder");
  assert.equal(asked.at(-1)!.path, "/v1/responses");
  assert.equal(asked.at(-1)!.messages.length, 1);
  const [told] = asked.at(-1)!.messages;
  assert.match(told, /^\[Earlier in this conversation, which you take over from here/);
  assert.match(
    told,
    /Person: A landing page for a roaster\n\nAssistant: \[Did: Drew Landing\]\nMade a landing page\.\n\[Result: Made Landing \(#\w+\)\]/,
  );
  assert.match(told, /\[Context: [^\n]*\]\n\nMake it bolder$/, "the message itself comes last");
  assert.equal(kinds(items), "user assistant user assistant", "nothing says it started over");
  const { at, last } = takeovers(items);
  assert.deepEqual([[...at], last?.model], [[["user-2", "gpt-9-sol"]], "gpt-9-sol"], "the chat shows who took over, and where");

  await say("And the footer?");
  assert.equal(asked.at(-1)!.messages.length, 3, "from then on it has the conversation itself");
  assert.doesNotMatch(asked.at(-1)!.messages[2], /Earlier in this|Since your last/);

  // Back to the first one: it has its own messages, and hears about the others.
  use("local", "llama-4");
  items = await say("Now a dark version");
  const back = asked.at(-1)!;
  assert.equal(back.path, "/v1/chat/completions");
  assert.match(back.messages[0], /A landing page for a roaster$/);
  assert.match(back.messages.at(-1)!, /^\[Since your last reply, this conversation went on without you/);
  assert.match(
    back.messages.at(-1)!,
    /Person: Make it bolder\n\nAssistant: It's bolder now\.\n\nPerson: And the footer\?\n\nAssistant: Done\./,
  );
  assert.doesNotMatch(back.messages.at(-1)!, /roaster/, "not about what it was there for");
  assert.equal(takeovers(items).at.size, 2);
});

test("another model of the same provider goes on with the whole conversation", async () => {
  await say("One");
  use("local", "qwen-4");
  const items = await say("Two");
  assert.equal(asked[1].model, "qwen-4");
  assert.equal(asked[1].messages.length, 3);
  assert.doesNotMatch(asked[1].messages[2], /Earlier in this|Since your last/);
  assert.deepEqual([...takeovers(items).at], [["user-2", "qwen-4"]]);
  // One it can't read after all: told about it instead.
  use("local", "llama-4");
  answers = [{ status: 400, message: "messages.1: thinking block is not valid" }, "Three it is."];
  assert.equal(lastWords(await say("Three")), "Three it is.");
  assert.equal(asked.length, 4);
  assert.equal(asked[3].messages.length, 1);
  assert.match(asked[3].messages[0], /Person: One[\s\S]*Person: Two[\s\S]*Three$/);
});

test("a request that's refused either way fails, and nothing is forgotten", async () => {
  await say("One");
  answers = [
    { status: 400, message: "Your credit balance is too low" },
    { status: 400, message: "Your credit balance is too low" },
  ];
  const items = await say("Two");
  const error = items.at(-1)!;
  assert.ok(error.role === "error" && /credit balance/.test(error.text) && error.model === "llama-4");
  await say("", { how: "retry" });
  assert.match(asked.at(-1)!.messages[0], /One$/);
  assert.equal(asked.at(-1)!.messages[1], "Done.", "it still has its own messages");
  answers = [{ status: 401, message: "Bad key" }];
  const before = asked.length;
  await say("Three");
  assert.equal(asked.length, before + 1, "a key that's refused isn't tried twice");
});

test("a message that failed with one model can be tried with another", async () => {
  await say("One");
  answers = [{ draw: '<div data-name="Half" style="width: 300px">Hi</div>' }, { status: 429, message: "You're out of quota" }];
  let items = await say("Two frames");
  assert.equal(kinds(items), "user assistant user assistant error");
  use("openai", "gpt-9-sol");
  items = await say("", { how: "retry" });
  const [told] = asked.at(-1)!.messages;
  assert.match(told, /Person: One\n\nAssistant: Done\.\n\n\[End of what came before/);
  assert.match(
    told,
    /already being worked on[^\n]*\nAssistant: \[Did: Drew Half\]\n\[Result: Made Half \(#\w+\)\]\n\[End of what was done so far\.\]/,
  );
  assert.equal(told.split("Two frames").length, 2, "the message is in there once");
  assert.equal(kinds(items), "user assistant user assistant assistant");
});

test("a message nobody could answer is known to whoever comes next", async () => {
  await say("One");
  const keys = ai.keys;
  ai.keys = {};
  use("openai", "gpt-9-sol");
  assert.equal((await say("Blue, please")).at(-1)!.role, "error");
  ai.keys = keys;
  use("local", "llama-4");
  await say("Go on");
  assert.match(asked.at(-1)!.messages.at(-1)!, /went on without you[^\n]*\n\nPerson: Blue, please/);
});

test("a chat that got too long goes on with a shorter version, also in the middle of a reply", async () => {
  await say("One");
  answers = [
    { draw: '<div data-name="First" style="width: 300px">Hi</div>' },
    { status: 400, message: "prompt is too long: 1000123 tokens > 1000000 maximum" },
    "Both are there.",
  ];
  const items = await say("Two frames");
  const { messages } = asked.at(-1)!;
  assert.equal(messages.length, 1);
  assert.match(messages[0], /Person: One/);
  assert.match(messages[0], /so far[^\n]*\nAssistant: \[Did: Drew First\]/);
  assert.equal(lastWords(items), "Both are there.");
  const note = items.at(-1)!;
  assert.ok(note.role === "notice" && /got long/.test(note.text));
  // One that's too long all by itself says so.
  answers = [
    { status: 400, message: "prompt is too long" },
    { status: 400, message: "prompt is too long" },
  ];
  assert.equal((await say("Three")).at(-1)!.role, "error");
  // One that fills up again whatever it's left with doesn't go on forever.
  answers = Array.from({ length: 40 }, (_, i): Answer => (i % 2 ? { status: 400, message: "prompt is too long" } : { draw: "<p>Hi</p>" }));
  const before = asked.length;
  assert.equal((await say("Four")).at(-1)!.role, "error");
  assert.equal(asked.length - before, 12);
  answers = [];
});

test("what's told of a long conversation is how it started and how it went lately", async () => {
  for (let i = 1; i <= 6; i++) {
    answers = [`Reply ${i}: ${"word ".repeat(700)}`];
    await say(`Message ${i}`);
  }
  use("claude-code", "opus");
  const told = lastWords(await say("WHAT-BEFORE"));
  assert.match(told, /Message 1 .*Message 6/);
  use("openai", "gpt-9-sol");
  await say("Hi");
  assert.ok(asked.at(-1)!.messages[0].length < 50_000);
  // A model on this machine has less room.
  const items = await transcript();
  const { handoff, LOCAL_HANDOFF_CHARS } = await import("./chat/handoff");
  const short = handoff(ws.doc, items, "user-8", -1, LOCAL_HANDOFF_CHARS);
  assert.ok(short.length < LOCAL_HANDOFF_CHARS + 600, `${short.length}`);
  assert.match(short, /Person: Message 1\n\n\[… \d+ more left out …\]/);
  assert.match(short, /Person: WHAT-BEFORE/);
});

test("Claude Code goes on in its session with another model, and is told when it has none", async () => {
  use("claude-code", "opus");
  await say("SHOW-ARGS");
  use("claude-code", "sonnet");
  assert.match(lastWords(await say("WHAT-BEFORE")), /resumed=true told: nothing/);
  // Full access is another session: other instructions, another folder.
  use("claude-code", "sonnet", "ask");
  assert.match(lastWords(await say("WHAT-BEFORE")), /resumed=false told: \[Earlier in this conversation.*Person: SHOW-ARGS/);
  use("claude-code", "sonnet", "all");
  assert.match(lastWords(await say("WHAT-BEFORE")), /resumed=true told: nothing/, "how much it asks doesn't matter");
  use("claude-code", "sonnet");
  assert.match(lastWords(await say("WHAT-BEFORE")), /resumed=true told: \[Since your last reply/);
  // A turn that fails is still part of its session.
  await say("LIMIT");
  assert.match(lastWords(await say("WHAT-BEFORE")), /resumed=true told: nothing/);
});

test("a session Claude Code cleaned up, and chats from before models could be switched", async () => {
  use("claude-code", "opus");
  await say("SHOW-ARGS");
  await ws.close();
  const file = join(dir, "chats", "chat-1.model.json");
  assert.equal(JSON.parse(readFileSync(file, "utf8")).memories.length, 1);
  const reopen = async (model: object) => {
    writeFileSync(file, JSON.stringify(model));
    ws = new Workspace(join(dir, "a.forma"), { mcpUrl: "http://localhost:1/mcp", features: { chat: true, hosted: false, figma: false } });
    await ws.open();
    chats = new Chats(ws, () => join(dir, "chats"));
  };
  await reopen({ provider: "claude-code", model: "opus|design", history: ["gone"] });
  let items = await say("WHAT-BEFORE");
  assert.match(lastWords(items), /resumed=false told: \[Earlier in this conversation.*Person: SHOW-ARGS/);
  assert.equal(kinds(items), "user assistant user assistant");
  await ws.close();
  // OpenAI's older format isn't read anymore.
  await reopen({ provider: "openai", model: "gpt-9-sol", history: [{ role: "user", content: "old" }] });
  use("openai", "gpt-9-sol");
  items = await say("Hi");
  assert.equal(asked.at(-1)!.messages.length, 1);
  assert.match(asked.at(-1)!.messages[0], /Earlier in this conversation[\s\S]*SHOW-ARGS/);
  await ws.close();
  await reopen({
    provider: "local",
    model: "llama-4",
    history: [
      { role: "user", content: "mine" },
      { role: "assistant", content: "Yes" },
    ],
  });
  use("local", "llama-4");
  await say("Hi");
  assert.equal(asked.at(-1)!.messages[0], "mine", "one that is, goes on");
  assert.equal(asked.at(-1)!.messages.length, 3);
});

test("another profile is another account: it has none of the first one's messages or sessions, and is told", async () => {
  answers = ["Hello from home.", "Hello from work.", "Home again."];
  use("openai", "gpt-9-sol");
  await say("Hi");
  profile = { id: "w1", name: "Work" };
  await say("Go on");
  assert.equal(asked.at(-1)!.messages.length, 1);
  assert.match(asked.at(-1)!.messages[0], /Hello from home\./);
  profile = { id: "default", name: "Personal" };
  const items = await say("And on");
  assert.equal(asked.at(-1)!.messages.length, 3, "the first goes on with its own");
  assert.match(asked.at(-1)!.messages[2], /Hello from work\./);
  assert.deepEqual([...takeovers(items).at.values()], ["Work · gpt-9-sol", "Personal · gpt-9-sol"]);
  // The very first reply can be from before the models were known. Whose it was is known.
  const early = items.map((it) => (it === items[1] ? { ...it, model: undefined } : it));
  assert.deepEqual([...takeovers(early).at.values()], ["Work · gpt-9-sol", "Personal · gpt-9-sol"]);

  use("claude-code", "opus");
  await say("SHOW-ARGS");
  profile = { id: "w1", name: "Work" };
  assert.match(lastWords(await say("WHAT-BEFORE")), /resumed=false told: \[Earlier in this conversation/);
});

test("an answer another model finished goes back without the first one's thoughts and calls", () => {
  const blocks = [
    { type: "thinking" },
    { type: "text", text: "I" },
    { type: "tool_use", id: "a" },
    { type: "fallback" },
    { type: "thinking" },
    { type: "tool_use", id: "b" },
  ] as unknown as Parameters<typeof sendBack>[0];
  assert.deepEqual(
    sendBack(blocks).map((b) => b.type),
    ["text", "fallback", "thinking", "tool_use"],
  );
  assert.equal(sendBack(blocks.slice(0, 3)).length, 3);
});

test("a conversation that's too long, in each provider's words", () => {
  for (const message of [
    "prompt is too long: 208310 tokens > 200000 maximum",
    "input length and `max_tokens` exceed context limit: 188240 + 21333 > 200000",
    "Your input exceeds the context window of this model. Please adjust your input and try again.",
    "This endpoint's maximum context length is 131072 tokens. However, you requested about 140000 tokens",
    "the request exceeds the available context size, try increasing it",
  ])
    assert.ok(tooLong(new Error(message)), message);
  assert.ok(tooLong({ status: 413, message: "Request too large" }));
  assert.ok(!tooLong({ status: 429, message: "This request would exceed your context window rate limit" }));
  assert.ok(!tooLong(new Error("Bad key")));
});
