/** Profiles: a person's separate accounts, and which one a design is used with (settings.ts, settingsRoutes.ts). */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { type PublicSettings, SettingsStore } from "./settings";
import { mountSettings } from "./settingsRoutes";

process.env.FORMA_CLAUDE_BIN = join(import.meta.dirname, "../../../e2e/fixtures/fake-claude.mjs");
const tmp = () => mkdtempSync(join(tmpdir(), "forma-profiles-"));
const saved = (s: SettingsStore) => JSON.parse(readFileSync(s.file, "utf8"));
/** A person who has a key and a Figma token. */
async function person() {
  const s = new SettingsStore(join(tmp(), "settings.json"));
  await s.update({
    name: "Ada",
    figmaToken: "figd_mine",
    ai: { provider: "openai", keys: { openai: "sk-mine" }, models: { openai: "gpt-9" }, env: { openai: { OPENAI_ORG_ID: "org-mine" } } },
  });
  return s;
}

test("with one profile, everything is as it was before there were more", async () => {
  const s = await person();
  assert.deepEqual(Object.keys(saved(s)), ["ai", "figmaToken", "name"]);
  assert.equal(s.get().profile, undefined);
  assert.deepEqual([s.view().profile, s.view().profiles], ["default", [{ id: "default", name: "Default" }]]);
  const dir = join(tmp(), "a");
  s.use("default", dir);
  assert.ok(!existsSync(dir), "nothing to remember for a design");
});

test("a new one starts with the same model, and with none of the first one's keys", async () => {
  const s = await person();
  const work = s.add(" Work ", s.of());
  assert.equal(work.get().ai.provider, "openai");
  assert.deepEqual(work.get().ai.models, { openai: "gpt-9" });
  assert.deepEqual([work.get().ai.keys, work.get().ai.env, work.get().figmaToken], [{}, {}, undefined]);
  assert.equal(work.get().name, "Ada", "their name is theirs in all of them");
  assert.deepEqual(work.get().profile, { id: work.id, name: "Work" });

  await work.update({ ai: { keys: { openai: "sk-work" }, provider: "anthropic" }, figmaToken: "figd_work" });
  const first = s.profile("default")!;
  assert.deepEqual([first.get().ai.keys.openai, first.get().ai.provider, first.get().figmaToken], ["sk-mine", "openai", "figd_mine"]);
  // The first one's are where an older Forma looks for them.
  assert.deepEqual([saved(s).ai.keys.openai, saved(s).figmaToken], ["sk-mine", "figd_mine"]);
  assert.equal(statSync(s.file).mode & 0o777, 0o600);

  const again = new SettingsStore(s.file);
  assert.deepEqual(again.profile(work.id)!.get(), work.get());
  assert.ok(!JSON.stringify(again.profile(work.id)!.view()).includes("sk-"));
});

test("a design remembers its own, and a new one starts with the last one used", async () => {
  const s = await person();
  const [before, mine, office, fresh] = ["before", "mine", "office", "fresh"].map((name) => join(tmp(), name));
  mkdirSync(before);
  writeFileSync(join(before, "chat-1.json"), "{}");
  const work = s.add("Work", s.of());
  s.use("default", mine);
  s.use(work.id, office);
  const of = (dir?: string) => new SettingsStore(s.file).of(dir).get().profile!.name;
  assert.deepEqual([of(mine), of(office), of(fresh), of()], ["Default", "Work", "Work", "Work"]);
  assert.equal(of(before), "Default", "chats from before there was a choice are the first one's");
  s.use("default", mine);
  assert.deepEqual([of(office), of(fresh)], ["Work", "Default"]);
  assert.throws(() => s.use("nope", mine), /gone/);
});

test("renaming and deleting them", async () => {
  const s = await person();
  const work = s.add("Work", s.of());
  await work.update({ ai: { keys: { openai: "sk-work" } } });
  s.rename("default", "Personal");
  assert.deepEqual(s.names(), [
    { id: "default", name: "Personal" },
    { id: work.id, name: "Work" },
  ]);
  assert.throws(() => s.add("work", s.of()), /There's a profile called Work already/);
  assert.throws(() => s.rename("default", " "), /Give the profile a name/);
  assert.throws(() => s.rename("default", "x".repeat(41)), /up to 40/);
  s.rename(work.id, "WORK");

  const dir = join(tmp(), "a");
  s.use(work.id, dir);
  writeFileSync(work.modelsFile, "{}");
  s.remove(work.id);
  assert.ok(!existsSync(work.modelsFile) && !readFileSync(s.file, "utf8").includes("sk-work"), "nothing of it is left");
  assert.equal(s.of(dir).id, "default");
  assert.equal(work.get().ai.keys.openai, "sk-work", "a reply that's under way can end");
  await assert.rejects(work.update({ ai: { provider: "local" } }), /gone/);
  assert.throws(() => s.remove("default"), /There has to be one/);

  // The first can go too: the next one takes its place.
  const other = s.add("Studio", s.of());
  s.remove("default");
  const left = new SettingsStore(s.file);
  assert.deepEqual([left.names(), left.of(dir).id], [[{ id: other.id, name: "Studio" }], other.id]);
  assert.deepEqual(left.get().profile, { id: other.id, name: "Studio" });
});

test("a change that can't be made changes nothing", async () => {
  const s = await person();
  await assert.rejects(s.update({ ai: { provider: "anthropic", localUrl: "file:///x" } }), /http/);
  assert.equal(s.get().ai.provider, "openai");
});

test("what another Forma on this computer saves is seen, and kept", async () => {
  const s = await person();
  const app = new SettingsStore(s.file);
  const work = app.add("Work", app.of());
  await work.update({ ai: { keys: { openai: "sk-work" } } });
  s.use(work.id);
  await s.update({ ai: { keys: { anthropic: "sk-ant" } } });
  assert.deepEqual(app.profile(work.id)!.get().ai.keys, { openai: "sk-work", anthropic: "sk-ant" });
});

const servers: ReturnType<typeof createServer>[] = [];
after(() => {
  for (const s of servers) s.close();
});

test("over HTTP: each design's settings are its profile's, and a change says whose it is", async () => {
  const s = await person();
  const folders = tmp();
  const app = express();
  mountSettings(app, "/api", [], { person: () => s, own: true });
  for (const name of ["a", "b"]) {
    const design = express.Router();
    mountSettings(design, "/api", [], { person: () => s, own: true, dir: () => join(folders, name) });
    app.use(`/d/${name}`, design);
  }
  const server = createServer(app);
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const ask = async (path: string, method = "GET", body?: object) => {
    const res = await fetch(at + path, {
      method,
      headers: body && { "content-type": "application/json" },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as PublicSettings & { error?: string } };
  };

  const made = (await ask("/d/a/api/profiles", "POST", { name: "Work" })).body;
  const work = made.profile;
  assert.deepEqual([made.profiles.length, made.ai.provider, made.ai.keys.openai], [2, "openai", false]);
  assert.equal((await ask("/d/a/api/settings")).body.profile, work);
  assert.equal((await ask("/api/settings")).body.profile, work, "new designs start with it");

  assert.equal((await ask("/d/b/api/settings/profile", "PUT", { id: "default" })).body.ai.keys.openai, true);
  assert.equal((await ask("/d/a/api/settings")).body.profile, work);

  // The window shows Work; meanwhile another device switched the design back.
  await ask("/d/a/api/settings/profile", "PUT", { id: "default" });
  const changed = await ask(`/d/a/api/settings?profile=${work}`, "PUT", { ai: { keys: { openai: "sk-work" } } });
  assert.deepEqual(
    [changed.body.profile, s.profile(work)!.get().ai.keys.openai, s.profile("default")!.get().ai.keys.openai],
    [work, "sk-work", "sk-mine"],
  );

  await ask(`/api/settings?profile=${work}`, "PUT", { ai: { env: { "claude-code": { FAKE_CLAUDE_SIGNED_OUT: "1" } } } });
  const status = async (query: string) =>
    ((await ask(`/d/a/api/chat/claude-code${query}`)).body as unknown as { loggedIn: boolean }).loggedIn;
  assert.deepEqual([await status(""), await status(`?profile=${work}`)], [true, false], "each has its own Claude Code sign-in");

  assert.equal((await ask(`/d/a/api/profiles/${work}`, "PUT", { name: "default" })).status, 400);
  assert.equal((await ask(`/d/a/api/profiles/${work}?profile=default`, "PUT", { name: "Office" })).body.profiles[1].name, "Office");
  assert.equal((await ask(`/d/a/api/profiles/${work}`, "DELETE")).body.profiles.length, 1);
  const gone = await ask(`/d/a/api/settings?profile=${work}`, "PUT", { ai: { keys: { openai: "sk-late" } } });
  assert.deepEqual([gone.status, gone.body.error], [404, "That profile is gone."]);
  assert.equal(s.profile("default")!.get().ai.keys.openai, "sk-mine", "nothing ends up in another one");
});
