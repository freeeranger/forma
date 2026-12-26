/** Conversations on the server: replies that outlive the connection, several devices, restarts (chat/chats.ts). */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { applyChatEvent, type ChatItem, type ChatMessage } from "@forma/core";
import { plainText } from "./chat/chats";
import { LOCAL_FEATURES, localChatsDir, localDesignRouter, moveLocalChats } from "./local";
import { closeRenderer } from "./render";
import { SettingsStore } from "./settings";
import { Workspace } from "./workspace";

const tmp = () => mkdtempSync(join(tmpdir(), "forma-chats-"));
process.env.FORMA_CONFIG_DIR = tmp();

/** A model the test plays: each request waits in `asked` until it's answered. */
type Asked = { messages: { role: string; content: unknown }[]; say: (text: string) => void; draw: (html: string) => void; end: () => void };
const asked: Asked[] = [];
let model: Server;
const settings = new SettingsStore(join(process.env.FORMA_CONFIG_DIR, "settings.json"));

before(async () => {
  model = createServer(async (req, res: ServerResponse) => {
    let body = "";
    for await (const c of req) body += String(c);
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (delta: object, finish_reason: string | null = null) =>
      res.write(`data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\n\n`);
    asked.push({
      messages: JSON.parse(body).messages,
      say: (content) => void send({ content }),
      draw: (html) => {
        const args = JSON.stringify({ html, look: false });
        send({ tool_calls: [{ index: 0, id: "call_1", function: { name: "draw", arguments: args } }] }, "tool_calls");
        res.end("data: [DONE]\n\n");
      },
      end: () => {
        send({}, "stop");
        res.end("data: [DONE]\n\n");
      },
    });
  });
  await new Promise<void>((done) => model.listen(0, "127.0.0.1", done));
  await settings.update({
    ai: { provider: "local", models: { local: "test" }, localUrl: `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1` },
  });
});
after(async () => {
  model.closeAllConnections();
  model.close();
  await closeRenderer();
});

const until = async (ok: () => unknown, what: string) => {
  for (const end = Date.now() + 5000; Date.now() < end; await new Promise((r) => setTimeout(r, 10))) if (await ok()) return;
  assert.fail(`timed out: ${what}`);
};
/** The next question to the model. */
const next = async () => {
  await until(() => asked.length, "the model is asked");
  return asked.shift()!;
};

async function serve(dir: string) {
  const ws = new Workspace(dir, { mcpUrl: "http://localhost:1/mcp", features: LOCAL_FEATURES });
  await ws.open();
  const app = express();
  app.use(localDesignRouter(ws, settings, () => []));
  const server = createServer(app);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const request = (path: string, body?: object, method = body ? "POST" : "GET") =>
    fetch(url + path, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
  return {
    ws,
    request,
    json: async (path: string, body?: object, method?: string) => (await request(path, body, method)).json() as Promise<never>,
    stop: async () => {
      await ws.close();
      server.closeAllConnections();
      server.close();
    },
  };
}

/** A device: follows a stream the way the editor does, until it ends or the device goes away. */
function device(res: Promise<Response>) {
  const state = { items: [] as ChatItem[], running: false, ended: false, status: 0, leave: () => {} };
  void res.then(async (r) => {
    state.status = r.status;
    if (!r.ok) return;
    const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
    state.leave = () => void reader.cancel();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      for (let i = buf.indexOf("\n\n"); i >= 0; i = buf.indexOf("\n\n")) {
        const m = JSON.parse(buf.slice(5, i)) as ChatMessage;
        buf = buf.slice(i + 2);
        if (m.type === "chat") Object.assign(state, { items: m.items, running: m.running });
        else {
          state.items = applyChatEvent(state.items, m);
          if (m.type === "end") state.running = false;
        }
      }
    }
    state.ended = true;
  });
  return state;
}

const send = (chatId: string, n: number, message: string) => ({ chatId, userId: `user-${n}`, replyId: `reply-${n}`, message });
const words = (items: ChatItem[]) =>
  items.map((it) =>
    it.role === "assistant"
      ? `ai: ${it.parts.map((p) => (p.kind === "text" ? p.text : `[${p.kind}]`)).join("")}`
      : `${it.role}: ${it.text}`,
  );

test("a reply goes on without the device that asked, and another one joins it", async () => {
  const s = await serve(join(tmp(), "a.forma"));
  try {
    const phone = device(s.request("/api/chat", send("chat-1", 1, "Make a landing page")));
    const first = await next();
    first.say("On it");
    await until(() => words(phone.items).includes("ai: On it"), "the phone sees the reply start");
    phone.leave();

    // Nobody listens: the model draws, and is asked again with the result.
    first.draw(`<div data-name="Landing" style="width: 800px; height: 600px"></div>`);
    const second = await next();
    assert.match(JSON.stringify(second.messages.at(-1)), /Landing/);

    const laptop = device(s.request("/api/chats/chat-1/live"));
    await until(() => laptop.running, "the laptop joins");
    assert.deepEqual(words(laptop.items), ["user: Make a landing page", "ai: On it[tool]"]);
    assert.deepEqual(
      await s.json("/api/chats").then((r: { chats: { title: string; running: boolean }[] }) => r.chats.map((c) => [c.title, c.running])),
      [["Make a landing page", true]],
    );
    const waiting = s.json("/api/chats/chat-1/status?unlike=running");
    second.say("Done.");
    second.end();
    await until(() => laptop.ended, "the reply ends");
    assert.equal(laptop.running, false);
    const reply = laptop.items.at(-1) as Extract<ChatItem, { role: "assistant" }>;
    assert.equal(reply.summary, "Made Landing");
    assert.equal(reply.changed?.length, 1);
    assert.deepEqual(await waiting, { title: "Make a landing page", state: "done", text: "Done." });

    // What the laptop put together from the events is what the server has.
    const again = device(s.request("/api/chats/chat-1/live"));
    await until(() => again.ended, "a conversation nothing runs in ends at once");
    assert.deepEqual(again.items, JSON.parse(JSON.stringify(laptop.items)));
  } finally {
    await s.stop();
  }
});

test("a notification gets a reply's words, without the Markdown", () => {
  assert.equal(plainText("Made a **frame** for *you*, see [the docs](https://example.com)."), "Made a frame for you, see the docs.");
  assert.equal(
    plainText("## Done\n\n- `Card`: 2 * 3 * 4 snake_case\n\n```css\ncolor: red;\n```"),
    "Done\n\n- Card: 2 * 3 * 4 snake_case\n\ncolor: red;",
  );
});

test("a message sent twice is answered once; another one waits its turn", async () => {
  const s = await serve(join(tmp(), "b.forma"));
  try {
    const a = device(s.request("/api/chat", send("chat-1", 1, "Hello")));
    const q = await next();
    const b = device(s.request("/api/chat", send("chat-1", 1, "Hello")));
    await until(() => b.running, "the second try gets the same reply");
    assert.equal((await s.request("/api/chat", send("chat-1", 2, "And this"))).status, 409);
    q.say("Hi");
    q.end();
    await until(() => a.ended && b.ended, "both hear it");
    assert.deepEqual(words(a.items), ["user: Hello", "ai: Hi"]);
    assert.deepEqual(words(b.items), words(a.items));
    const c = device(s.request("/api/chat", send("chat-1", 1, "Hello")));
    await until(() => c.ended, "asked once more after it ended");
    assert.deepEqual(words(c.items), words(a.items));
    assert.equal(asked.length, 0);
  } finally {
    await s.stop();
  }
});

test("steering, stopping, and trying again", async () => {
  const s = await serve(join(tmp(), "c.forma"));
  try {
    const thumb = "data:image/webp;base64,AAAA";
    const a = device(
      s.request("/api/chat", { ...send("chat-1", 1, "Hello"), images: [{ mediaType: "image/png", data: "iVBORw0K", thumb }] }),
    );
    const q = await next();
    q.say("Working");
    await until(() => words(a.items).includes("ai: Working"), "it starts");
    assert.equal((await s.request("/api/chat/steer", { chatId: "chat-1", id: "steer-1", message: "Only the header" })).status, 200);
    await until(() => words(a.items).includes("ai: Working[steer]"), "every device sees the steer");
    assert.equal((await s.request("/api/chats/chat-1/stop", {})).status, 200);
    await until(() => a.ended, "it stops");
    assert.deepEqual(words(a.items), ["user: Hello", "ai: Working", "notice: Stopped."], "the unread steer goes back to the sender");
    assert.equal((await s.request("/api/chat/steer", { chatId: "chat-1", id: "steer-2", message: "Too late" })).status, 409);

    // The same message again, with its image, in place of the reply.
    const b = device(s.request("/api/chat", { chatId: "chat-1", userId: "user-2", replyId: "reply-2", again: { how: "fresh" } }));
    const retry = await next();
    assert.match(JSON.stringify(retry.messages.at(-1)), /Hello.*image_url|image_url.*Hello/);
    retry.end();
    await until(() => b.ended, "tried again");
    assert.deepEqual(b.items[0], { id: "user-1", role: "user", text: "Hello", images: [thumb] });
    assert.equal(b.items.length, 1);
  } finally {
    await s.stop();
  }
});

test("chats outlast the server, a crash included, and follow a renamed design", async () => {
  const dir = join(tmp(), "d.forma");
  let s = await serve(dir);
  const a = device(s.request("/api/chat", send("chat-1", 1, "Remember this")));
  const q = await next();
  q.say("Sure");
  q.end();
  await until(() => a.ended, "a reply");
  const b = device(s.request("/api/chat", send("chat-2", 2, "Cut off")));
  (await next()).say("Half");
  await until(() => words(b.items).includes("ai: Half"), "another reply starts");
  await s.stop();
  const files = localChatsDir(dir);
  assert.deepEqual(readdirSync(files).sort(), ["chat-1.json", "chat-1.model.json", "chat-2.json", "chat-2.model.json"]);
  assert.equal(
    readdirSync(dir).some((f) => /chat/.test(f)),
    false,
    "nothing in the design's folder",
  );
  // As a crash leaves it.
  const cut = JSON.parse(readFileSync(join(files, "chat-2.json"), "utf8"));
  writeFileSync(join(files, "chat-2.json"), JSON.stringify({ ...cut, running: true, items: cut.items.slice(0, 2) }));

  const moved = join(tmp(), "e.forma");
  await moveLocalChats(dir, moved);
  s = await serve(moved);
  try {
    const crashed = device(s.request("/api/chats/chat-2/live"));
    await until(() => crashed.ended, "the one that was cut off");
    assert.deepEqual(words(crashed.items), ["user: Cut off", "ai: Half", "notice: The server stopped before this reply was finished."]);
    // The model still has the conversation.
    const more = device(s.request("/api/chat", send("chat-1", 3, "What was it?")));
    const question = await next();
    assert.deepEqual(
      question.messages.map((m) => m.role),
      ["system", "user", "assistant", "user"],
    );
    question.end();
    await until(() => more.ended, "it goes on");
    assert.equal(
      more.items.some((it) => it.role === "notice"),
      false,
    );
  } finally {
    await s.stop();
  }
});

test("deleting a chat can be undone, and a browser's old chats move in once", async () => {
  const s = await serve(join(tmp(), "f.forma"));
  try {
    const titles = () => s.json("/api/chats").then((r: { chats: { title: string }[] }) => r.chats.map((c) => c.title));
    const old = {
      id: "abcd1234",
      at: 1000,
      items: [
        { id: "u", role: "user", text: "From the browser", images: ["data:image/webp;base64,AAAA"] },
        {
          id: "r",
          role: "assistant",
          parts: [
            { kind: "thinking", text: "hm", start: 5 },
            { kind: "text", text: "Hi" },
          ],
          changed: ["x"],
          extra: 1,
        },
      ],
    };
    assert.equal((await s.request("/api/chats/import", { chats: [old] })).status, 200);
    assert.equal((await s.request("/api/chats/import", { chats: [{ ...old, items: old.items.slice(0, 1) }] })).status, 200);
    assert.deepEqual(await titles(), ["From the browser"]);
    const chat = device(s.request("/api/chats/abcd1234/live"));
    await until(() => chat.ended, "it reads");
    assert.equal(chat.items.length, 2, "the second import changed nothing");
    assert.equal((await s.request("/api/chats/import", { chats: [{ ...old, id: "../../x" }] })).status, 400);

    assert.equal((await s.request("/api/chats/abcd1234", undefined, "DELETE")).status, 200);
    assert.deepEqual(await titles(), []);
    assert.equal((await s.request("/api/chats/abcd1234/live")).status, 404);
    assert.equal((await s.request("/api/chats/abcd1234/restore", {})).status, 200);
    assert.deepEqual(await titles(), ["From the browser"]);
  } finally {
    await s.stop();
  }
});
