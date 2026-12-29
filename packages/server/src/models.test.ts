/** The providers' lists of models (chat/models.ts, chat/claudeModels.ts) and updating Claude Code (chat/claudeUpdate.ts). */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Effort } from "@forma/core";

const dir = mkdtempSync(join(tmpdir(), "forma-models-"));
const state = join(dir, "claude.json");
const setState = (s: object) => writeFileSync(state, JSON.stringify(s));

/** Stands in for the providers, and for where Claude Code's versions are. */
let answer: (req: IncomingMessage, res: ServerResponse) => void = (_req, res) => void res.writeHead(500).end();
const asked: string[] = [];
const web = createServer((req, res) => {
  asked.push(req.url!);
  answer(req, res);
});
await new Promise<void>((resolve) => web.listen(0, "127.0.0.1", resolve));
after(() => web.close());
const base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
const json = (res: ServerResponse, body: unknown, status = 200) =>
  void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));

process.env.FORMA_CONFIG_DIR = join(dir, "config");
process.env.CLAUDE_CONFIG_DIR = join(dir, "claude");
process.env.FORMA_CLAUDE_BIN = join(import.meta.dirname, "../../../e2e/fixtures/fake-claude.mjs");
process.env.FAKE_CLAUDE_STATE = state;
process.env.FORMA_CLAUDE_RELEASES = `${base}/claude`;
process.env.FORMA_OPENAI_URL = `${base}/openai`;
process.env.FORMA_OPENROUTER_URL = `${base}/openrouter`;
process.env.ANTHROPIC_BASE_URL = `${base}/anthropic`;
const { SettingsStore } = await import("./settings");
const { anthropicModels, ModelLists, openaiModels } = await import("./chat/models");
const { claudeModels } = await import("./chat/claudeModels");
const { modelParams } = await import("./chat/anthropic");
const { claudeUpdate, newer, reason, startClaudeUpdate, updateCommand } = await import("./chat/claudeUpdate");
const { claudeCodeStatus, claudeCodeTurn } = await import("./chat/claudeCode");
const { Steering } = await import("./chat/shared");
type Turn = Parameters<typeof claudeCodeTurn>[0];

let n = 0;
const settings = () => new SettingsStore(join(dir, `person-${++n}`, "settings.json"));
const ids = (list: { models: { id: string }[] }) => list.models.map((m) => m.id);

test("Claude Code's models: its own names first, older ones apart, what's too new for it marked", async () => {
  setState({});
  const { models, error } = await new ModelLists(settings()).get("claude-code");
  assert.equal(error, undefined);
  const efforts = ["low", "medium", "high", "xhigh", "max"];
  assert.deepEqual(models, [
    { id: "", name: "Default", exact: "claude-opus-9-1", efforts },
    { id: "opus", name: "Opus 9.1", about: "For complex work", exact: "claude-opus-9-1", efforts },
    { id: "sonnet", name: "Sonnet 9.1", about: "For simpler tasks", exact: "claude-sonnet-9-1", efforts: efforts.slice(0, 3) },
    { id: "haiku", name: "Haiku 9", about: "For quick answers", exact: "claude-haiku-9" },
    { id: "claude-opus-9", name: "Opus 9", about: "For complex work", older: true, efforts },
    { id: "claude-opus-9-5", name: "Opus 9.5", needsUpdate: true },
  ]);
  // What isn't a model, or isn't for this plan, isn't offered.
  assert.deepEqual(claudeModels([null, { value: 3 }, { value: "x", disabled: true, description: "Not in your plan" }, { value: "y" }]), [
    { id: "y", name: "y" },
  ]);
  assert.deepEqual(claudeModels({ no: "list" }), []);
});

test("Anthropic's models: the newest of each family, then the others, with what a request may have", () => {
  const model = (
    id: string,
    line: string | null,
    more: { lifecycle?: string; adaptive?: boolean; efforts?: string[]; fallbacks?: string[]; max?: number } = {},
  ) =>
    ({
      id,
      display_name: `Claude ${id}`,
      line,
      lifecycle: more.lifecycle ?? "active",
      max_tokens: more.max ?? 128_000,
      capabilities: {
        thinking: { types: { adaptive: { supported: more.adaptive ?? true } } },
        effort: Object.fromEntries(
          ["low", "medium", "high", "xhigh", "max"].map((e) => [e, { supported: more.efforts?.includes(e) ?? more.adaptive ?? true }]),
        ),
      },
      allowed_fallback_models: more.fallbacks ?? null,
    }) as unknown as Parameters<typeof anthropicModels>[0][number];
  const models = anthropicModels([
    model("sonnet-9", "sonnet"),
    model("opus-9", "opus", { fallbacks: ["opus-8"] }),
    model("poem-1", "poem"),
    model("opus-8", "opus", { efforts: ["low", "medium"] }),
    model("haiku-8", "haiku", { adaptive: false, max: 32_000 }),
    model("opus-7", "opus", { lifecycle: "deprecated" }),
    model("odd-1", null),
  ]);
  assert.deepEqual(
    models.map((m) => [m.id, m.name, !!m.older]),
    [
      ["opus-9", "opus-9", false],
      ["sonnet-9", "sonnet-9", false],
      ["haiku-8", "haiku-8", false],
      ["poem-1", "poem-1", false],
      ["opus-8", "opus-8", true],
      ["odd-1", "odd-1", true],
    ],
  );
  const of = (id: string, effort?: Effort) =>
    modelParams(
      id,
      models.find((m) => m.id === id),
      effort,
    );
  assert.deepEqual([of("opus-9").thinking?.type, of("opus-9").fallbacks, of("opus-9").max_tokens], ["adaptive", "default", 64_000]);
  assert.deepEqual(of("haiku-8", "low"), { max_tokens: 32_000 });
  // How hard it thinks: as chosen, if the model can; otherwise as it does by itself.
  const thinks = (id: string, effort?: Effort) => of(id, effort).output_config?.effort;
  assert.deepEqual([thinks("opus-9"), thinks("opus-9", "low"), thinks("opus-9", "max")], ["high", "low", "max"]);
  assert.deepEqual([thinks("opus-8"), thinks("opus-8", "low"), thinks("opus-8", "max")], ["medium", "low", "medium"]);
  // Without the list, by name.
  assert.equal(modelParams("claude-opus-5-6").fallbacks, "default");
  assert.equal(modelParams("claude-opus-5-6").output_config?.effort, "high");
  assert.equal(modelParams("claude-opus-5-6", undefined, "low").output_config?.effort, "low");
  assert.deepEqual(modelParams("claude-haiku-4-5", undefined, "low"), { max_tokens: 64_000 });
});

test("OpenAI's models: the newest of each line, then the older ones, without what's for something else", () => {
  const offered = (...ids: string[]) => openaiModels(ids).map((m) => `${m.id}: ${m.name}${m.older ? " (older)" : ""}`);
  assert.deepEqual(
    offered(
      "gpt-5.4-mini",
      "gpt-6-luna",
      "text-embedding-3-large",
      "gpt-6.2-astra",
      "gpt-6.3-astra",
      "gpt-6.2-sol-2026-11-05",
      "gpt-5.4-pro",
      "gpt-5.3-codex",
      "gpt-5-chat-latest",
      "gpt-6.10-terra",
      "gpt-6.9-terra",
      "gpt-6.2-sol",
      "gpt-6.4-nova",
      "gpt-5.5",
      "gpt-4o",
      "gpt-4.1",
      "gpt-image-2",
    ),
    [
      "gpt-6.2-sol: GPT-6.2 Sol",
      "gpt-6.3-astra: GPT-6.3 Astra",
      "gpt-6.10-terra: GPT-6.10 Terra",
      "gpt-6-luna: GPT-6 Luna",
      "gpt-6.4-nova: GPT-6.4 Nova",
      "gpt-6.9-terra: GPT-6.9 Terra (older)",
      "gpt-6.2-astra: GPT-6.2 Astra (older)",
      "gpt-5.5: GPT-5.5 (older)",
      "gpt-5.4-mini: GPT-5.4 mini (older)",
    ],
  );
  // An account with nothing newer.
  assert.deepEqual(offered("gpt-5.4-mini", "gpt-5.4", "gpt-5.5"), [
    "gpt-5.5: GPT-5.5",
    "gpt-5.4-mini: GPT-5.4 mini",
    "gpt-5.4: GPT-5.4 (older)",
  ]);
  // Its list doesn't say how hard they can think.
  const levels = openaiModels(["gpt-6-luna", "gpt-5.6-sol", "gpt-5.5", "gpt-5.2", "gpt-5.1"]).map((m) => [
    m.id,
    m.efforts?.at(-1),
    m.effort,
  ]);
  assert.deepEqual(levels, [
    ["gpt-5.6-sol", "max", "medium"],
    ["gpt-6-luna", "max", "medium"],
    ["gpt-5.5", "xhigh", "medium"],
    ["gpt-5.2", "xhigh", "medium"],
    ["gpt-5.1", "high", "medium"],
  ]);
});

test("a list is kept, asked for again with another key, and stays when the provider can't be reached", async () => {
  const store = settings();
  const lists = new ModelLists(store);
  assert.deepEqual(await lists.get("openai"), { models: [] }, "no key, nothing to ask with");
  answer = (req, res) =>
    req.headers.authorization === "Bearer good"
      ? json(res, { data: [{ id: "gpt-6.2-sol" }] })
      : json(res, { error: { message: "no" } }, 401);
  await store.update({ ai: { keys: { openai: "good" } } });
  asked.length = 0;
  assert.deepEqual(ids(await lists.get("openai")), ["gpt-6.2-sol"]);
  assert.deepEqual(ids(await lists.get("openai")), ["gpt-6.2-sol"]);
  assert.deepEqual(ids(await new ModelLists(store).get("openai")), ["gpt-6.2-sol"], "also after a restart");
  assert.deepEqual(asked, ["/openai/models"], "asked once");
  assert.doesNotMatch(readFileSync(join(store.file, "../models.json"), "utf8"), /good/, "without the key");
  assert.equal((await lists.find("openai", undefined))?.id, "gpt-6.2-sol", "the first is the default");

  await store.update({ ai: { keys: { openai: "bad" } } });
  const refused = await lists.get("openai");
  assert.equal(refused.error, "OpenAI doesn't accept this API key.");
  await store.update({ ai: { keys: { openai: "good" } } });
  answer = (_req, res) => void res.destroy();
  const unreachable = await lists.get("openai", { fresh: true });
  assert.deepEqual(ids(unreachable), ["gpt-6.2-sol"]);
  assert.equal(unreachable.error, "Couldn't get the list of models from OpenAI.");
});

test("Claude Code's last list stays when it can't be asked", async () => {
  const store = settings();
  await store.update({ ai: { provider: "claude-code" } });
  const { models } = await new ModelLists(store).get("claude-code");
  process.env.FAKE_CLAUDE_SIGNED_OUT = "1";
  try {
    assert.equal((await claudeCodeStatus({}, true)).loggedIn, false);
    assert.deepEqual(await new ModelLists(store).get("claude-code"), { models });
    assert.deepEqual(
      ids(await new ModelLists(settings()).get("claude-code")),
      ["", "opus", "fable", "sonnet", "haiku"],
      "its names otherwise",
    );
  } finally {
    delete process.env.FAKE_CLAUDE_SIGNED_OUT;
    await claudeCodeStatus({}, true);
  }
});

test("a list an earlier Forma kept is asked for again", async () => {
  const store = settings();
  await store.update({ ai: { keys: { openai: "good" } } });
  const file = join(store.file, "../models.json");
  answer = (_req, res) => json(res, { data: [{ id: "gpt-6.2-sol" }] });
  await new ModelLists(store).get("openai");
  const { format, ...lists } = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(typeof format, "number");
  writeFileSync(file, JSON.stringify({ openai: { ...lists.openai, models: [{ id: "gpt-5.5", name: "GPT-5.5" }] } }));
  assert.deepEqual(ids(await new ModelLists(store).get("openai")), ["gpt-6.2-sol"]);
});

test("OpenRouter's models with tools, and the ones of a server on this machine", async () => {
  const thinks = (id: string, reasoning: object) => ({ id, name: id, supported_parameters: ["tools"], reasoning });
  answer = (req, res) =>
    json(res, {
      data: req.url!.startsWith("/openrouter")
        ? [
            { id: "a/one", name: "A: One", supported_parameters: ["tools"] },
            thinks("a/thinks", { supported_efforts: ["high", "low", "minimal"], default_effort: "high", default_enabled: true }),
            thinks("a/told", { supported_efforts: ["high", "low"], default_effort: "high", default_enabled: false }),
            thinks("a/always", { supported_efforts: null }),
            { id: "a/one:batch", name: "A: One (batch)", supported_parameters: ["tools"] },
            { id: "b/draws", name: "B: Draws", supported_parameters: [] },
          ]
        : [{ id: "qwen3:32b" }, { id: "nomic-embed-text" }],
    });
  const lists = new ModelLists(settings());
  assert.deepEqual(await lists.get("openrouter"), {
    models: [
      { id: "a/one", name: "A: One" },
      { id: "a/thinks", name: "a/thinks", efforts: ["low", "high"], effort: "high" },
      { id: "a/told", name: "a/told", efforts: ["low", "high"] },
      { id: "a/always", name: "a/always" },
    ],
  });
  assert.deepEqual(ids(await lists.get("local", { localUrl: `${base}/v1` })), ["qwen3:32b"]);
  const nothing = await lists.get("local", { localUrl: "http://127.0.0.1:9/v1" });
  assert.deepEqual(nothing, { models: [], error: "Nothing answers at http://127.0.0.1:9/v1." });
});

test("how each kind of Claude Code is updated", () => {
  const of = (path: string, has: string[] = [], writable = true) =>
    updateCommand(
      path,
      (p) => has.includes(p),
      () => writable,
    );
  assert.equal(of("/home/me/.local/share/claude/versions/2.1.0"), undefined);
  assert.equal(of("/opt/homebrew/Caskroom/claude-code/2.1.0/claude"), "brew upgrade claude-code");
  assert.equal(of("/opt/homebrew/Caskroom/claude-code@latest/2.1.0/claude"), "brew upgrade claude-code@latest");
  assert.equal(
    of("C:\\Users\\me\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Anthropic.ClaudeCode_x\\claude.exe"),
    "winget upgrade Anthropic.ClaudeCode",
  );
  assert.equal(of("/home/me/.npm/lib/node_modules/@anthropic-ai/claude-code/cli.js"), undefined);
  assert.equal(
    of("/usr/lib/node_modules/@anthropic-ai/claude-code/cli.js", [], false),
    "sudo npm install -g @anthropic-ai/claude-code@latest",
  );
  assert.equal(of("/usr/bin/claude", ["/usr/bin/apt"]), "sudo apt update && sudo apt upgrade claude-code");
  assert.equal(of("/usr/bin/claude", ["/usr/bin/dnf"]), "sudo dnf upgrade claude-code");
  assert.equal(of("/usr/local/bin/claude", ["/usr/bin/apt"]), undefined);
  assert.deepEqual(
    [newer("2.1.358", "2.1.346"), newer("2.1.9", "2.1.10"), newer("3.0.0", "2.9.9"), newer("2.1.0", "2.1.0")],
    [true, false, true, false],
  );
});

test("an update waits for replies, new ones wait for it, and the models are the new version's", async () => {
  setState({ newest: "9.9.10", slow: 400 });
  answer = (_req, res) => void res.end("9.9.10\n");
  await claudeCodeStatus({}, true);
  assert.deepEqual(await claudeUpdate({}, true), { version: "9.9.9", latest: "9.9.10" });

  const said: string[] = [];
  const turn = (userText: string, steering = new Steering()) => ({
    steering,
    done: claudeCodeTurn({
      model: "",
      access: "design",
      vars: {},
      designDir: join(dir, "a.forma"),
      onSession: () => {},
      system: "",
      userText,
      mcpUrl: "http://127.0.0.1:9/mcp",
      ctx: {} as Turn["ctx"],
      emit: (e) => "text" in e && said.push(e.text),
      signal: new AbortController().signal,
      steering,
    }),
  });
  // It answers once it's told something.
  const first = turn("STEER");
  await startClaudeUpdate({});
  assert.equal((await claudeUpdate({})).state, "waiting");
  assert.equal((await claudeCodeStatus({}, true)).version, "9.9.9");
  first.steering.add({ id: "s1", text: "go on" });
  await first.done;
  while ((await claudeUpdate({})).state !== "updating") await new Promise((r) => setTimeout(r, 10));
  await turn("SHOW-ARGS").done;
  assert.deepEqual(said, ["Claude Code is updating. The reply starts when it's done."]);
  while ((await claudeUpdate({})).state) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(await claudeUpdate({}), { version: "9.9.10" });
  const { models } = await new ModelLists(settings()).get("claude-code");
  assert.equal(models[1].name, "Opus 9.5");
});

test("an update that doesn't work says why", async () => {
  setState({ version: "9.9.10", newest: "9.9.11", fail: "EACCES: permission denied" });
  answer = (_req, res) => void res.end("9.9.11");
  const settle = async () => {
    await startClaudeUpdate({});
    while ((await claudeUpdate({})).state) await new Promise((r) => setTimeout(r, 10));
    return claudeUpdate({});
  };
  assert.equal((await claudeUpdate({}, true)).latest, "9.9.11");
  assert.deepEqual(await settle(), {
    version: "9.9.10",
    latest: "9.9.11",
    error: "Claude Code couldn't update: EACCES: permission denied",
  });
  // It says it's up to date (its own settings hold it back): not offered again.
  setState({ version: "9.9.10" });
  assert.deepEqual(await settle(), { version: "9.9.10", error: "Claude Code found nothing newer to install." });
});

test("the reason is in Claude Code's own words", () => {
  const tried = "Current version: 9.9.9\nChecking for updates...";
  const says = (stderr: string) => reason({ stdout: tried, stderr });
  assert.equal(says("Error: Failed to install native update\nError: No space left\nTry running claude doctor"), "No space left");
  assert.equal(says("Error: Insufficient permissions\nTry updating with:\n  sudo npm i"), "Insufficient permissions");
  assert.equal(says(""), "Checking for updates...");
  assert.equal(reason({ message: "spawn ENOENT" }), "spawn ENOENT");
  assert.equal(reason({ killed: true, stdout: tried }), "It took too long.");
});
