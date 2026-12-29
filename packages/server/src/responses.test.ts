/** Chat turns with OpenAI (chat/responses.ts), against a stand-in for its Responses API. */
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolOutput } from "./tools";

type Request = Record<string, unknown> & { input: Record<string, unknown>[] };
/** What each request gets: events of the stream, or an error. */
type Answer = object[] | { status: number; message: string } | ((res: ServerResponse) => void);
let answers: Answer[] = [];
const asked: Request[] = [];
const paths: string[] = [];
const event = (e: object) => `data: ${JSON.stringify(e)}\n\n`;
const api = createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += String(c);
  paths.push(`${req.method} ${req.url} ${req.headers.authorization}`);
  asked.push(JSON.parse(body));
  const answer = answers.shift() ?? { status: 500, message: "Nothing to say." };
  if (typeof answer === "function") {
    res.writeHead(200, { "content-type": "text/event-stream" });
    return answer(res);
  }
  if (!Array.isArray(answer)) {
    res.writeHead(answer.status, { "content-type": "application/json" });
    return void res.end(JSON.stringify({ error: { message: answer.message, type: "invalid_request_error" } }));
  }
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.end(answer.map(event).join(""));
});
await new Promise<void>((done) => api.listen(0, "127.0.0.1", done));
after(() => {
  api.closeAllConnections();
  api.close();
});
process.env.FORMA_CONFIG_DIR = mkdtempSync(join(tmpdir(), "forma-responses-"));
process.env.FORMA_OPENAI_URL = `http://127.0.0.1:${(api.address() as AddressInfo).port}/v1`;
const { responsesTurn } = await import("./chat/responses");
const { runTurn } = await import("./chat/agent");
const { Steering } = await import("./chat/shared");
const { AgentOrigin } = await import("./agent");
const { Workspace } = await import("./workspace");
type Turn = Parameters<typeof responsesTurn>[0];
type Emitted = Parameters<Turn["emit"]>[0];

beforeEach(() => {
  answers = [];
  asked.length = 0;
  paths.length = 0;
});

const thought = (id: string, ...parts: string[]) => {
  const item = { id, type: "reasoning", summary: [] as object[], encrypted_content: `sealed ${id}` };
  return [
    { type: "response.output_item.added", output_index: 0, item: { ...item, encrypted_content: "" } },
    ...parts.flatMap((text, i) => [
      {
        type: "response.reasoning_summary_part.added",
        item_id: id,
        output_index: 0,
        summary_index: i,
        part: { type: "summary_text", text: "" },
      },
      { type: "response.reasoning_summary_text.delta", item_id: id, output_index: 0, summary_index: i, delta: text },
    ]),
    {
      type: "response.output_item.done",
      output_index: 0,
      item: { ...item, summary: parts.map((text) => ({ type: "summary_text", text })) },
    },
  ];
};
const message = (id: string, phase: string, ...deltas: string[]) => {
  const item = { id, type: "message", role: "assistant", phase };
  const text = deltas.join("");
  return [
    { type: "response.output_item.added", output_index: 1, item: { ...item, status: "in_progress", content: [] } },
    ...deltas.map((delta) => ({ type: "response.output_text.delta", item_id: id, output_index: 1, content_index: 0, delta })),
    {
      type: "response.output_item.done",
      output_index: 1,
      item: { ...item, status: "completed", content: [{ type: "output_text", text, annotations: [] }] },
    },
  ];
};
const call = (id: string, name: string, args: string) => {
  const item = { id: `fc_${id}`, type: "function_call", call_id: id, name };
  return [
    { type: "response.output_item.added", output_index: 2, item: { ...item, status: "in_progress", arguments: "" } },
    { type: "response.function_call_arguments.delta", item_id: item.id, output_index: 2, delta: args },
    { type: "response.output_item.done", output_index: 2, item: { ...item, status: "completed", arguments: args } },
  ];
};
const completed = { type: "response.completed", response: { status: "completed" } };
const items = (events: object[]) =>
  (events as { type: string; item: object }[]).filter((e) => e.type === "response.output_item.done").map((e) => e.item);

const PNG = "iVBORw0KGgo=";
function turn(more: Partial<Turn> = {}) {
  const said: Emitted[] = [];
  const ran: unknown[] = [];
  const input: Turn = {
    apiKey: "sk-test",
    model: "gpt-9-sol",
    system: "Design things.",
    tools: [{ name: "draw", description: "Draws.", schema: { type: "object", properties: { html: { type: "string" } } } }],
    history: [],
    userText: "A card",
    images: [],
    describe: (name) => ({ title: name, doing: name, failed: name }) as ReturnType<Turn["describe"]>,
    runTool: async (name, args): Promise<ToolOutput> => {
      ran.push([name, args]);
      return {
        content: [
          { type: "text", text: "Drew it" },
          { type: "image", data: PNG, mimeType: "image/png" },
        ],
      };
    },
    emit: (e) => said.push(e),
    signal: new AbortController().signal,
    steering: new Steering(),
    ...more,
  };
  const words = (type: string) => said.map((e) => (e.type === type && "delta" in e ? e.delta : "")).join("");
  return { input, said, ran, words };
}

test("a turn: thinking, a tool that answers with a picture, and all of it sent back as it came", async () => {
  const first = [
    ...thought("rs_1", "**Planning**", "**Drawing**"),
    ...message("msg_1", "commentary", "Making ", "it."),
    ...call("c1", "draw", `{"html":"<p>Hi</p>"}`),
  ];
  const second = [...thought("rs_2", "Checking"), ...message("msg_2", "final_answer", "Done.")];
  answers = [
    [{ type: "response.created", response: {} }, ...first, completed],
    [...second, completed],
  ];
  const { input, said, ran, words } = turn({ images: [{ mediaType: "image/jpeg", data: "AAAA" }] });
  assert.equal(await responsesTurn(input), "stop");

  assert.equal(paths[0], "POST /v1/responses Bearer sk-test");
  const { input: sent, ...rest } = asked[0];
  assert.deepEqual(rest, {
    model: "gpt-9-sol",
    stream: true,
    store: false,
    instructions: "Design things.",
    tools: [{ type: "function", name: "draw", description: "Draws.", parameters: input.tools[0].schema, strict: false }],
    reasoning: { summary: "auto" },
  });
  const user = {
    role: "user",
    content: [
      { type: "input_text", text: "A card" },
      { type: "input_image", image_url: "data:image/jpeg;base64,AAAA", detail: "auto" },
    ],
  };
  assert.deepEqual(sent, [user]);
  const result = {
    type: "function_call_output",
    call_id: "c1",
    output: [
      { type: "input_text", text: "Drew it" },
      { type: "input_image", image_url: `data:image/png;base64,${PNG}`, detail: "auto" },
    ],
  };
  assert.deepEqual(asked[1].input, [user, ...items(first), result]);
  assert.deepEqual(input.history, [user, ...items(first), result, ...items(second)]);

  assert.deepEqual(ran, [["draw", { html: "<p>Hi</p>" }]]);
  assert.equal(words("thinking"), "**Planning**\n\n**Drawing**Checking");
  assert.equal(words("text"), "Making it.Done.");
  const kinds = said.map((e) => e.type);
  assert.deepEqual(kinds.slice(-5), ["text", "tool", "tool-result", "thinking", "text"]);
});

test("two messages in one answer are two paragraphs", async () => {
  answers = [[...message("a", "commentary", "One", "."), ...message("b", "final_answer", "Two."), completed]];
  const { input, words } = turn();
  await responsesTurn(input);
  assert.equal(words("text"), "One.\n\nTwo.");
});

test("arguments that aren't JSON go back to the model", async () => {
  answers = [
    [...call("c1", "draw", `{"html":`), completed],
    [...message("m", "final_answer", "Sorry."), completed],
  ];
  const { input, ran, said } = turn();
  await responsesTurn(input);
  assert.deepEqual(ran, []);
  assert.equal(said.find((e) => e.type === "tool-result")?.ok, false);
  assert.match(JSON.stringify(asked[1].input.at(-1)), /Invalid JSON arguments/);
});

test("what the person sends meanwhile is read after the tools, or keeps a finished model going", async () => {
  const steering = new Steering();
  answers = [
    [...call("c1", "draw", "{}"), completed],
    (res) => {
      steering.add({ id: "s2", text: "And blue" });
      res.end([...message("m1", "final_answer", "Done."), completed].map(event).join(""));
    },
    [...message("m2", "final_answer", "Blue now."), completed],
  ];
  const { input, said } = turn({ steering });
  const run = input.runTool;
  input.runTool = async (...args) => {
    steering.add({ id: "s1", text: "Larger" });
    return run(...args);
  };
  assert.equal(await responsesTurn(input), "stop");
  assert.deepEqual(
    asked[1].input.slice(-2).map((i) => i.type ?? i.role),
    ["function_call_output", "user"],
  );
  assert.match(String(asked[1].input.at(-1)!.content), /Larger/);
  assert.match(String(asked[2].input.at(-1)!.content), /And blue/);
  assert.deepEqual(
    said.flatMap((e) => (e.type === "steered" ? e.ids : [])),
    ["s1", "s2"],
  );
});

test("an account without summaries gets its reply without them", async () => {
  const refused = { status: 400, message: "Your organization must be verified to generate reasoning summaries." };
  answers = [refused, [...call("c1", "draw", "{}"), completed], [...message("m", "final_answer", "Done."), completed]];
  const { input, words } = turn();
  await responsesTurn(input);
  assert.equal(words("text"), "Done.");
  assert.deepEqual(
    asked.map((r) => "reasoning" in r),
    [true, false, false],
  );
});

test("it thinks as hard as chosen, if the model can, and as it does by itself otherwise", async () => {
  const known: Turn["known"] = { id: "gpt-9-sol", name: "GPT-9 Sol", efforts: ["low", "medium", "high"], effort: "medium" };
  const reasoning = async (more: Partial<Turn>, ...first: Answer[]) => {
    asked.length = 0;
    answers = [...first, [...message("m", "final_answer", "Done."), completed]];
    await responsesTurn(turn(more).input);
    return asked.map((r) => r.reasoning);
  };
  assert.deepEqual(await reasoning({ known, effort: "low" }), [{ summary: "auto", effort: "low" }]);
  assert.deepEqual(await reasoning({ known }), [{ summary: "auto", effort: "medium" }]);
  assert.deepEqual(await reasoning({ known, effort: "max" }), [{ summary: "auto", effort: "medium" }]);
  assert.deepEqual(await reasoning({ effort: "max" }), [{ summary: "auto", effort: "max" }], "a model it knows nothing about");

  const noSummaries = { status: 400, message: "Your organization must be verified to generate reasoning summaries." };
  const noThinking = { status: 400, message: "Unsupported parameter: 'reasoning.effort' is not supported with this model." };
  assert.deepEqual(await reasoning({ known, effort: "low" }, noSummaries), [{ summary: "auto", effort: "low" }, { effort: "low" }]);
  assert.deepEqual(await reasoning({ known }, noThinking, noThinking), [
    { summary: "auto", effort: "medium" },
    { effort: "medium" },
    undefined,
  ]);
});

test("a refused request, a failure on the way and a lost connection say why", async () => {
  const fails = async (answer: Answer, expected: object) => {
    answers = [answer];
    const { input } = turn();
    await assert.rejects(responsesTurn(input), expected);
    assert.equal(answers.length, 0);
    assert.equal(input.history.length, 1, "only the message");
  };
  await fails({ status: 401, message: "Incorrect API key provided." }, { status: 401, message: "Incorrect API key provided." });
  await fails([{ type: "response.failed", response: { error: { code: "server_error", message: "We broke." } } }], {
    message: "We broke.",
  });
  await fails([{ type: "error", code: "rate_limit_exceeded", message: "Too fast.", param: null }], { message: "Too fast." });
  await fails([{ type: "response.failed", response: { error: { code: "image_too_large", message: "Too big." } } }], {
    status: 400,
    message: "Too big.",
  });
  await fails(message("m", "final_answer", "Half of"), /broke off before the reply was done/);
});

test("an answer that's cut off keeps its words, and runs nothing", async () => {
  const cut = (reason: string) => ({ type: "response.incomplete", response: { incomplete_details: { reason } } });
  answers = [
    [...thought("rs", "Hm"), ...message("m", "commentary", "Here it"), ...call("c1", "draw", "{}"), cut("max_output_tokens")],
    [{ type: "response.refusal.delta", item_id: "m", output_index: 0, content_index: 0, delta: "I can't." }, cut("content_filter")],
  ];
  const { input, ran, said } = turn();
  assert.equal(await responsesTurn(input), "max_output_tokens");
  assert.equal(await responsesTurn(input), "content_filter");
  assert.deepEqual(ran, []);
  assert.deepEqual(input.history, [
    { role: "user", content: "A card" },
    { role: "assistant", content: "Here it" },
    { role: "user", content: "A card" },
    { role: "assistant", content: "I can't." },
  ]);
  assert.deepEqual(
    said.flatMap((e) => (e.type === "notice" ? e.text : [])),
    ["The response hit the length limit.", "The model declined to continue."],
  );
});

test("stopping: a tool that's running ends the turn, with every call answered", async () => {
  const stop = new AbortController();
  answers = [[...call("c1", "draw", "{}"), ...call("c2", "draw", "{}"), completed]];
  const { input, ran } = turn({ signal: stop.signal });
  const run = input.runTool;
  input.runTool = (...args) => {
    stop.abort("Stopped.");
    return run(...args);
  };
  assert.equal(await responsesTurn(input), "stopped");
  assert.equal(ran.length, 1);
  assert.deepEqual(
    input.history.slice(-2).map((i) => (i as { call_id: string }).call_id),
    ["c1", "c2"],
  );
});

test("a conversation from before the Responses API starts over, and says so", async () => {
  const ws = new Workspace(join(mkdtempSync(join(tmpdir(), "forma-responses-")), "a.forma"), {
    mcpUrl: "http://localhost:1/mcp",
    features: { chat: true, hosted: false, figma: false },
  });
  await ws.open();
  try {
    answers = [
      [...message("m1", "final_answer", "Hello."), completed],
      [...message("m2", "final_answer", "Again."), completed],
    ];
    const said: Emitted[] = [];
    const old = [
      { role: "user", content: "A card" },
      { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "draw", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "c1", content: "Drew it" },
    ];
    const model = { provider: "openai" as const, model: "gpt-5.2", history: old as unknown[] };
    const ai = {
      provider: "openai",
      keys: { openai: "sk-test" },
      models: { openai: "gpt-5.2" },
      efforts: {},
      localUrl: "",
      access: "design",
    };
    const say = () =>
      runTurn({
        model,
        continues: true,
        message: "Hi",
        images: [],
        settings: { ai } as unknown as Parameters<typeof runTurn>[0]["settings"],
        ctx: { ws, allowPrivateUrls: true } as Parameters<typeof runTurn>[0]["ctx"],
        origin: new AgentOrigin("Chat", "Hi"),
        steering: new Steering(),
        emit: (e) => said.push(e),
        signal: new AbortController().signal,
      });
    await say();
    assert.equal(asked[0].input.length, 1);
    assert.equal(said.filter((e) => e.type === "notice").length, 1);
    await say();
    assert.equal(asked[1].input.length, 3, "from then on it carries on");
    assert.equal(said.filter((e) => e.type === "notice").length, 1);
    assert.ok((asked[1].tools as object[]).length > 5);
  } finally {
    await ws.close();
  }
});
