/** The providers' lists of models (chat/models.ts, chat/claudeModels.ts). */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "forma-models-"));
const state = join(dir, "claude.json");
const setState = (s: object) => writeFileSync(state, JSON.stringify(s));

/** Stands in for the providers. */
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
process.env.FORMA_OPENAI_URL = `${base}/openai`;
process.env.FORMA_OPENROUTER_URL = `${base}/openrouter`;
process.env.ANTHROPIC_BASE_URL = `${base}/anthropic`;
const { SettingsStore } = await import("./settings");
const { anthropicModels, ModelLists, openaiModels } = await import("./chat/models");
const { claudeModels } = await import("./chat/claudeModels");
const { modelParams } = await import("./chat/anthropic");

let n = 0;
const settings = () => new SettingsStore(join(dir, `person-${++n}`, "settings.json"));
const ids = (list: { models: { id: string }[] }) => list.models.map((m) => m.id);

test("Claude Code's models: its own names first, older ones apart, what's too new for it marked", async () => {
  setState({});
  const { models, error } = await new ModelLists(settings()).get("claude-code");
  assert.equal(error, undefined);
  assert.deepEqual(models, [
    { id: "", name: "Default", exact: "claude-opus-9-1" },
    { id: "opus", name: "Opus 9.1", about: "For complex work", exact: "claude-opus-9-1" },
    { id: "sonnet", name: "Sonnet 9.1", about: "For simpler tasks", exact: "claude-sonnet-9-1" },
    { id: "haiku", name: "Haiku 9", about: "For quick answers", exact: "claude-haiku-9" },
    { id: "claude-opus-9", name: "Opus 9", about: "For complex work", older: true },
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
    more: { lifecycle?: string; adaptive?: boolean; fallbacks?: string[]; max?: number } = {},
  ) =>
    ({
      id,
      display_name: `Claude ${id}`,
      line,
      lifecycle: more.lifecycle ?? "active",
      max_tokens: more.max ?? 128_000,
      capabilities: {
        thinking: { types: { adaptive: { supported: more.adaptive ?? true } } },
        effort: { high: { supported: more.adaptive ?? true } },
      },
      allowed_fallback_models: more.fallbacks ?? null,
    }) as unknown as Parameters<typeof anthropicModels>[0][number];
  const models = anthropicModels([
    model("sonnet-9", "sonnet"),
    model("opus-9", "opus", { fallbacks: ["opus-8"] }),
    model("poem-1", "poem"),
    model("opus-8", "opus"),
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
  const of = (id: string) =>
    modelParams(
      id,
      models.find((m) => m.id === id),
    );
  assert.deepEqual([of("opus-9").thinking?.type, of("opus-9").fallbacks, of("opus-9").max_tokens], ["adaptive", "default", 64_000]);
  assert.deepEqual(of("haiku-8"), { max_tokens: 32_000 });
  // Without the list, by name.
  assert.equal(modelParams("claude-opus-5-6").fallbacks, "default");
  assert.equal(modelParams("claude-haiku-4-5").thinking, undefined);
});

test("OpenAI's models: the ones the chat can use, by name", () => {
  const models = openaiModels([
    "gpt-5",
    "text-embedding-3-large",
    "gpt-5.2",
    "gpt-5-mini",
    "gpt-5.2-2025-12-11",
    "gpt-5.3-codex",
    "gpt-6-sol",
    "gpt-5.4",
    "gpt-4o",
    "gpt-image-2",
  ]);
  assert.deepEqual(models, [
    { id: "gpt-5.2", name: "GPT-5.2" },
    { id: "gpt-5-mini", name: "GPT-5 mini" },
    { id: "gpt-5", name: "GPT-5", older: true },
  ]);
});

test("a list is kept, asked for again with another key, and stays when the provider can't be reached", async () => {
  const store = settings();
  const lists = new ModelLists(store);
  assert.deepEqual(await lists.get("openai"), { models: [] }, "no key, nothing to ask with");
  answer = (req, res) =>
    req.headers.authorization === "Bearer good" ? json(res, { data: [{ id: "gpt-5" }] }) : json(res, { error: { message: "no" } }, 401);
  await store.update({ ai: { keys: { openai: "good" } } });
  asked.length = 0;
  assert.deepEqual(ids(await lists.get("openai")), ["gpt-5"]);
  assert.deepEqual(ids(await lists.get("openai")), ["gpt-5"]);
  assert.deepEqual(ids(await new ModelLists(store).get("openai")), ["gpt-5"], "also after a restart");
  assert.deepEqual(asked, ["/openai/models"], "asked once");
  assert.doesNotMatch(readFileSync(join(store.file, "../models.json"), "utf8"), /good/, "without the key");
  assert.equal((await lists.find("openai", undefined))?.id, "gpt-5", "the first is the default");

  await store.update({ ai: { keys: { openai: "bad" } } });
  const refused = await lists.get("openai");
  assert.equal(refused.error, "OpenAI doesn't accept this API key.");
  await store.update({ ai: { keys: { openai: "good" } } });
  answer = (_req, res) => void res.destroy();
  assert.deepEqual(await lists.get("openai", { fresh: true }), {
    models: [{ id: "gpt-5", name: "GPT-5" }],
    error: "Couldn't get the list of models from OpenAI.",
  });
});

test("OpenRouter's models with tools, and the ones of a server on this machine", async () => {
  answer = (req, res) =>
    json(res, {
      data: req.url!.startsWith("/openrouter")
        ? [
            { id: "a/one", name: "A: One", supported_parameters: ["tools"] },
            { id: "a/one:batch", name: "A: One (batch)", supported_parameters: ["tools"] },
            { id: "b/draws", name: "B: Draws", supported_parameters: [] },
          ]
        : [{ id: "qwen3:32b" }, { id: "nomic-embed-text" }],
    });
  const lists = new ModelLists(settings());
  assert.deepEqual(await lists.get("openrouter"), { models: [{ id: "a/one", name: "A: One" }] });
  assert.deepEqual(ids(await lists.get("local", { localUrl: `${base}/v1` })), ["qwen3:32b"]);
  const nothing = await lists.get("local", { localUrl: "http://127.0.0.1:9/v1" });
  assert.deepEqual(nothing, { models: [], error: "Nothing answers at http://127.0.0.1:9/v1." });
});
