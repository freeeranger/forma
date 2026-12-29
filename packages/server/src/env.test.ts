/** Environment variables for the chat's providers (Settings › AI chat): how they're kept, and what each provider does with them. */
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "forma-env-"));
/** Stands in for a gateway, and for where Claude Code's versions are. */
let answer: (url: string, res: ServerResponse) => void = () => {};
const asked: { url: string; headers: IncomingHttpHeaders }[] = [];
const web = createServer((req, res) => {
  asked.push({ url: req.url!, headers: req.headers });
  answer(req.url!, res);
});
await new Promise<void>((done) => web.listen(0, "127.0.0.1", done));
after(() => web.close());
const base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
const list = (...data: object[]) => {
  answer = (_url, res) =>
    void res
      .writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify({ data, has_more: false, first_id: null, last_id: null }));
};

Object.assign(process.env, {
  FORMA_CONFIG_DIR: join(dir, "config"),
  CLAUDE_CONFIG_DIR: join(dir, "claude"),
  FORMA_CLAUDE_BIN: join(import.meta.dirname, "../../../e2e/fixtures/fake-claude.mjs"),
  FORMA_CLAUDE_RELEASES: base,
  FORMA_OPENAI_URL: "http://127.0.0.1:9/v1",
  ANTHROPIC_BASE_URL: "http://127.0.0.1:9",
  FORMA_TEST_LEFTOVER: "from Forma",
});
const { SettingsStore } = await import("./settings");
const { ModelLists } = await import("./chat/models");
const { childEnv, claudeCodeStatus, signInCommand } = await import("./chat/claudeCode");
const { claudeUpdate } = await import("./chat/claudeUpdate");
const { customHeaders } = await import("./chat/shared");

let n = 0;
const store = () => new SettingsStore(join(dir, `person-${++n}`, "settings.json"));
beforeEach(() => {
  asked.length = 0;
});

test("settings: variables are kept per provider, and a key in one never comes back", async () => {
  const s = store();
  const proxy = "http://me:secret@proxy:8080";
  const { ai } = await s.update({
    ai: { env: { "claude-code": { CLAUDE_CONFIG_DIR: " ~/.claude-work ", MY_TOKEN: "sk-1", HTTPS_PROXY: proxy, ANTHROPIC_API_KEY: "" } } },
  });
  assert.deepEqual(ai.env, {
    "claude-code": [
      { name: "CLAUDE_CONFIG_DIR", value: "~/.claude-work" },
      { name: "MY_TOKEN" },
      { name: "HTTPS_PROXY" },
      { name: "ANTHROPIC_API_KEY", value: "" },
    ],
  });
  assert.equal(new SettingsStore(s.file).get().ai.env["claude-code"]?.MY_TOKEN, "sk-1");
  // One changes, the others stay; null takes one away.
  await s.update({
    ai: { env: { "claude-code": { MY_TOKEN: null, HTTPS_PROXY: "http://proxy:8080" }, openai: { OPENAI_ORG_ID: "org-1" } } },
  });
  assert.deepEqual(s.get().ai.env, {
    "claude-code": { CLAUDE_CONFIG_DIR: "~/.claude-work", HTTPS_PROXY: "http://proxy:8080", ANTHROPIC_API_KEY: "" },
    openai: { OPENAI_ORG_ID: "org-1" },
  });
  await s.update({ ai: { env: { openai: { OPENAI_ORG_ID: null } } } });
  assert.equal("openai" in JSON.parse(readFileSync(s.file, "utf8")).ai.env, false);
  // How many tokens an answer has isn't a secret.
  assert.equal(
    (await s.update({ ai: { env: { "claude-code": { MAX_THINKING_TOKENS: "9" } } } })).ai.env["claude-code"]?.at(-1)?.value,
    "9",
  );
});

test("settings: a variable that can't work is refused, and nothing of it is kept", async () => {
  const s = store();
  const set = (provider: "claude-code" | "anthropic" | "openai" | "local", name: string, value = "x") =>
    s.update({ ai: { env: { [provider]: { GOOD: null, [name]: value } } } });
  await assert.rejects(set("claude-code", "NOT A NAME"), /letters, numbers and _/);
  await assert.rejects(set("claude-code", "ANTHROPIC_BASE_URL", "gateway.example"), /http:\/\/ or https:\/\//);
  await assert.rejects(set("claude-code", "CLAUDE_CODE_OAUTH_TOKEN"), /doesn't keep Claude sign-ins/);
  await assert.rejects(set("claude-code", "A", "a\0b"), /text/);
  await assert.rejects(set("openai", "OPENAI_API_KEY"), /the API key above/);
  await assert.rejects(set("anthropic", "HTTPS_PROXY"), /doesn't use HTTPS_PROXY here/);
  await assert.rejects(set("local", "ANYTHING"), /doesn't use/);
  assert.deepEqual(s.get().ai.env, {});
});

test("Claude Code: starts with the variables, ~ is the home folder, an empty one leaves out what Forma has", () => {
  process.env.CLAUDECODE = "1";
  const env = childEnv({ CLAUDE_CONFIG_DIR: "~/.claude-work", FORMA_TEST_LEFTOVER: "", MY_OWN: "a~/b" });
  delete process.env.CLAUDECODE;
  assert.equal(env.CLAUDE_CONFIG_DIR, `${homedir()}/.claude-work`);
  assert.equal("FORMA_TEST_LEFTOVER" in env, false);
  assert.equal(env.MY_OWN, "a~/b");
  assert.equal("CLAUDECODE" in env, false);
  assert.equal(env.PATH, process.env.PATH);
  assert.equal(childEnv({}).FORMA_TEST_LEFTOVER, "from Forma");
});

test("Claude Code: signing in happens in the folder it's set to", async () => {
  assert.equal(signInCommand({}), "claude auth login");
  assert.equal(signInCommand({ CLAUDE_CONFIG_DIR: "~/.claude-work" }, "linux"), "CLAUDE_CONFIG_DIR=~/.claude-work claude auth login");
  assert.equal(
    signInCommand({ CLAUDE_CONFIG_DIR: "~/It's mine" }, "darwin"),
    `CLAUDE_CONFIG_DIR='${homedir()}/It'\\''s mine' claude auth login`,
  );
  assert.equal(signInCommand({ CLAUDE_CONFIG_DIR: "C:\\Work" }, "win32"), "$env:CLAUDE_CONFIG_DIR = 'C:\\Work'; claude auth login");
  // The status is of the variables it's asked with, however recent the last one is.
  assert.deepEqual(await claudeCodeStatus({}), { installed: true, version: "9.9.9", loggedIn: true, authMethod: "claude.ai" });
  const out = await claudeCodeStatus({ FAKE_CLAUDE_SIGNED_OUT: "1", CLAUDE_CONFIG_DIR: "/work" });
  assert.equal(out.loggedIn, false);
  assert.equal(out.signIn, "CLAUDE_CONFIG_DIR=/work claude auth login");
  assert.equal((await claudeCodeStatus({ FORMA_CLAUDE_BIN: "/nowhere/claude" })).installed, false);
  assert.equal((await claudeCodeStatus({})).loggedIn, true);
});

test("Claude Code: updates go by the settings in its folder", async () => {
  const work = join(dir, "claude-work");
  mkdirSync(work, { recursive: true });
  writeFileSync(join(work, "settings.json"), JSON.stringify({ autoUpdatesChannel: "stable" }));
  answer = (url, res) => void res.end(url === "/stable" ? "9.9.10" : "9.9.12");
  assert.equal((await claudeUpdate({})).latest, "9.9.12");
  assert.equal((await claudeUpdate({ CLAUDE_CONFIG_DIR: work })).latest, "9.9.10");
  assert.equal((await claudeUpdate({ DISABLE_UPDATES: "1" })).latest, undefined);
});

test("Claude Code: other variables ask for its models again", async () => {
  const s = store();
  const lists = new ModelLists(s.of());
  const names = async () => (await lists.get("claude-code")).models.map((m) => m.name);
  assert.ok((await names()).includes("Opus 9.1"));
  const state = join(dir, "claude.json");
  writeFileSync(state, JSON.stringify({ version: "9.9.9", newest: "9.9.10" }));
  const before = JSON.stringify(await lists.kept("claude-code"));
  await s.update({ ai: { env: { "claude-code": { FAKE_CLAUDE_STATE: state } } } });
  await names();
  const kept = JSON.parse(readFileSync(join(s.file, "../models.json"), "utf8"))["claude-code"];
  assert.match(kept.for, /^9\.9\.9 [0-9a-f]{12}$/);
  assert.equal(JSON.stringify(kept.models), before);
});

test("Anthropic: another address, a token instead of the key, and headers", async () => {
  const s = store();
  await s.update({
    ai: {
      env: {
        anthropic: {
          ANTHROPIC_BASE_URL: `${base}/claude/`,
          ANTHROPIC_AUTH_TOKEN: "gateway-token",
          ANTHROPIC_CUSTOM_HEADERS: "X-Team: Design",
        },
      },
    },
  });
  // A gateway may say only this much about its models.
  list({ id: "claude-opus-9-1", type: "model" }, { id: "work/claude" });
  const { models, error } = await new ModelLists(s.of()).get("anthropic");
  assert.equal(error, undefined);
  assert.deepEqual(models, [
    { id: "claude-opus-9-1", name: "claude-opus-9-1", fallbacks: false },
    { id: "work/claude", name: "work/claude", fallbacks: false },
  ]);
  assert.match(asked[0].url, /^\/claude\/v1\/models/);
  assert.equal(asked[0].headers.authorization, "Bearer gateway-token");
  assert.equal(asked[0].headers["x-team"], "Design");
});

test("OpenAI: another address with all it has, and whose usage it is", async () => {
  const s = store();
  await s.update({ ai: { keys: { openai: "sk-1" } } });
  const lists = new ModelLists(s.of());
  assert.equal((await lists.get("openai")).error, "Couldn't get the list of models from OpenAI.");
  const env = {
    OPENAI_BASE_URL: `${base}/v1/`,
    OPENAI_ORG_ID: "org-1",
    OPENAI_PROJECT_ID: "proj-1",
    OPENAI_CUSTOM_HEADERS: "X-Team: Design",
  };
  await s.update({ ai: { env: { openai: env } } });
  list({ id: "team-model" }, { id: "gpt-6.2-sol" }, { id: "text-embedding-3" });
  assert.deepEqual(
    (await lists.get("openai")).models.map((m) => m.id),
    ["gpt-6.2-sol", "team-model"],
  );
  assert.equal(asked[0].url, "/v1/models");
  const { authorization, "openai-organization": org, "openai-project": project, "x-team": team } = asked[0].headers;
  assert.deepEqual([authorization, org, project, team], ["Bearer sk-1", "org-1", "proj-1", "Design"]);

  // Another gateway that doesn't answer: the last one's models are no help.
  await s.update({ ai: { env: { openai: { OPENAI_BASE_URL: "http://127.0.0.1:9/v1" } } } });
  assert.deepEqual(await lists.get("openai"), { models: [], error: "Couldn't get the list of models from 127.0.0.1:9." });
});

test("headers as the SDKs read them", () => {
  assert.deepEqual(customHeaders("X-One: a: b\nnothing\n Two :c "), { "x-one": "a: b", two: "c" });
  assert.deepEqual(customHeaders(), {});
});
