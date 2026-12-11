import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import { createFrame, framesOf, listPages, setStyles, setTokensCss, tokensCss } from "@design/core";
import { AgentHistory, AgentOrigin, AgentTasks } from "./agent";
import { createServer } from "node:http";
import { isPrivateAddress, assertPublicUrl, fetchPublic } from "./net";
import { SettingsStore } from "./settings";
import { DesignStore } from "./store";
import { callTool, allTools } from "./tools";
import { closeRenderer } from "./render";

// Tools that render (draw, edit) start headless Chromium; let the test process exit.
after(() => closeRenderer());
import { applySnapshot, snapshotDoc, VersionStore } from "./versions";
import { DesignOAuth } from "./hosted/oauth";
import type { Workspace } from "./workspace";

const tmp = () => mkdtempSync(join(tmpdir(), "design-test-"));

test("store: saves pages, frames, tokens; reloads them; migrates v1 design.json", async () => {
  const dir = tmp();
  const store = new DesignStore(dir);
  await store.open({ watch: false });
  createFrame(store.doc, { name: "Home", html: "<p>Hi</p>" }, "t");
  setTokensCss(store.doc, ":root { --x: 1px; }\n", "t");
  await store.save();
  const json = JSON.parse(readFileSync(join(dir, "design.json"), "utf8"));
  assert.equal(json.version, 2);
  assert.equal(json.pages.length, 1);
  assert.equal(json.frames[0].page, json.pages[0].id);
  assert.equal(readFileSync(join(dir, "tokens.css"), "utf8"), ":root { --x: 1px; }\n");

  const again = new DesignStore(dir);
  await again.open({ watch: false });
  assert.equal(framesOf(again.doc).length, 1);
  assert.equal(tokensCss(again.doc), ":root { --x: 1px; }\n");
  assert.deepEqual(listPages(again.doc), json.pages);

  // A design saved before pages existed opens with everything on "Page 1".
  const old = tmp();
  const { mkdirSync, writeFileSync } = await import("node:fs");
  mkdirSync(join(old, "frames"));
  writeFileSync(join(old, "frames", "a.html"), `<div data-id="fold1" data-frame data-name="Old" style="width: 100px"><p>x</p></div>`);
  writeFileSync(join(old, "design.json"), JSON.stringify({ version: 1, frames: [{ id: "fold1", file: "frames/a.html", x: 5, y: 6 }] }));
  const migrated = new DesignStore(old);
  await migrated.open({ watch: false });
  assert.deepEqual(listPages(migrated.doc).map((p) => p.name), ["Page 1"]);
  assert.deepEqual(framesOf(migrated.doc).toArray(), ["fold1"]);
  await migrated.save();
  assert.equal(JSON.parse(readFileSync(join(old, "design.json"), "utf8")).frames[0].page, listPages(migrated.doc)[0].id);
});

test("versions: snapshot, restore saves the current state first", async () => {
  const dir = tmp();
  const doc = new Y.Doc();
  createFrame(doc, { name: "One", html: "<p>1</p>" }, "t");
  const versions = new VersionStore(dir, doc);
  const v1 = await versions.create({ name: "First", author: "me" });
  assert.equal(await versions.create({ author: "auto", auto: true }), null, "unchanged autosave is skipped");
  createFrame(doc, { name: "Two", html: "<p>2</p>" }, "t");
  await versions.restore(v1!.id, "me");
  assert.equal(framesOf(doc).length, 1);
  const list = await versions.list();
  assert.deepEqual(list.map((v) => v.name).sort(), ["Before restoring “First”", "First"]);
  const doc2 = new Y.Doc();
  applySnapshot(doc2, snapshotDoc(doc));
  assert.equal(framesOf(doc2).length, 1);
});

test("settings: keys are stored privately and never returned", async () => {
  const file = join(tmp(), "settings.json");
  const s = new SettingsStore(file);
  const view = await s.update({ ai: { provider: "openai", keys: { openai: "sk-secret" }, models: { openai: "gpt-x" } }, figmaToken: "figd_x" });
  assert.deepEqual(view.ai.keys.openai, true);
  assert.equal(JSON.stringify(view).includes("sk-secret"), false);
  assert.equal(view.figmaToken, true);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(new SettingsStore(file).get().ai.keys.openai, "sk-secret");
  await s.update({ ai: { keys: { openai: "" } } });
  assert.equal(s.view().ai.keys.openai, false);
  await assert.rejects(s.update({ ai: { localUrl: "file:///x" } }), /http/);
});

test("net: private ranges, including IPv4-mapped IPv6 in hex", async () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:7f00:1", "::ffff:127.0.0.1"]) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  for (const ip of ["8.8.8.8", "1.1.1.1", "2606:4700::1111", "::ffff:808:808"]) assert.equal(isPrivateAddress(ip), false, ip);
  await assert.rejects(assertPublicUrl("http://[::ffff:127.0.0.1]/"), /private/);
  await assert.rejects(assertPublicUrl("file:///etc/passwd"), /http/);
  assert.equal((await assertPublicUrl("http://127.0.0.1:1/", true)).port, "1");
});

test("tools: validation errors are readable; view-only contexts can only read", async () => {
  const doc = new Y.Doc();
  const agents = new AgentHistory(doc);
  const ws = { doc, agents, tasks: new AgentTasks(agents), sync: { currentPage: () => null, selection: () => [], editorCount: 0 } } as unknown as Workspace;
  const bad = await callTool("edit", { changes: [{ style: { color: "red" } }] }, { ws, agent: "t", allowPrivateUrls: false });
  assert.equal(bad.isError, true);
  assert.match((bad.content[0] as { text: string }).text, /changes\.0\.id/);
  const viewOnly = await callTool("draw", { html: `<div data-name="x"></div>` }, { ws, agent: "t", allowPrivateUrls: false, readOnly: true });
  assert.match((viewOnly.content[0] as { text: string }).text, /view-only/);
  const ok = await callTool("draw", { html: `<div data-name="x"><p>a</p></div>`, look: false }, { ws, agent: "t", allowPrivateUrls: false });
  assert.equal(ok.isError, undefined, JSON.stringify(ok));
  assert.equal(framesOf(doc).length, 1);
  assert.ok(allTools().every((t) => t.description.length > 20), "every tool explains itself");
});

test("agent history: one step per action, undo only touches agent edits", async () => {
  const doc = new Y.Doc();
  const h = new AgentHistory(doc);
  const { ids: [f] } = createFrame(doc, { name: "A", html: "" }, "person");
  await h.step(() => setStyles(doc, [f], { color: "red" }, new AgentOrigin("Claude", "set_styles")));
  setStyles(doc, [f], { padding: "4px" }, "person");
  assert.equal(h.state.undo, "Claude: set_styles");
  h.undo();
  const style = (doc.getMap("nodes").get(f) as Y.Map<unknown>).get("style") as Y.Map<string>;
  assert.equal(style.get("color"), undefined);
  assert.equal(style.get("padding"), "4px", "the person's edit survives");
  assert.equal(h.state.redo, "Claude: set_styles");
});

test("oauth: codes are single-use and bound to their client; refresh rotates", async () => {
  const oauth = new DesignOAuth(tmp());
  const client = await oauth.clientsStore.registerClient!({ redirect_uris: ["https://app.example/cb"], client_name: "App" });
  const res = { redirect: (_s: number, url: string) => (res.url = url), url: "" } as unknown as { redirect: () => void; url: string };
  await oauth.authorize(client, { codeChallenge: "c", redirectUri: "https://app.example/cb", state: "s" }, res as never);
  const request = new URL(res.url, "https://x").searchParams.get("request")!;
  const back = new URL(await oauth.decide(request, "user1", true));
  const code = back.searchParams.get("code")!;
  assert.equal(back.searchParams.get("state"), "s");
  assert.equal(await oauth.challengeForAuthorizationCode(client, code), "c");
  const other = await oauth.clientsStore.registerClient!({ redirect_uris: ["https://evil.example/cb"] });
  await assert.rejects(oauth.exchangeAuthorizationCode(other, code), /Invalid/);
  await assert.rejects(oauth.exchangeAuthorizationCode(client, code), /Invalid/, "a failed exchange burns the code");

  await oauth.authorize(client, { codeChallenge: "c", redirectUri: "https://app.example/cb" }, res as never);
  const code2 = new URL(await oauth.decide(new URL(res.url, "https://x").searchParams.get("request")!, "user1", true)).searchParams.get("code")!;
  const tokens = await oauth.exchangeAuthorizationCode(client, code2, undefined, "https://app.example/cb");
  assert.equal((await oauth.verifyAccessToken(tokens.access_token)).extra?.userId, "user1");
  const next = await oauth.exchangeRefreshToken(client, tokens.refresh_token!);
  await assert.rejects(oauth.exchangeRefreshToken(client, tokens.refresh_token!), /Invalid/, "old refresh token is gone");
  assert.ok(next.access_token);
  const denied = new URL(await (async () => {
    await oauth.authorize(client, { codeChallenge: "c", redirectUri: "https://app.example/cb" }, res as never);
    return oauth.decide(new URL(res.url, "https://x").searchParams.get("request")!, "user1", false);
  })());
  assert.equal(denied.searchParams.get("error"), "access_denied");
});

test("net: fetchPublic checks the address it connects to", async () => {
  const srv = createServer((_req, res) => res.writeHead(200, { "content-type": "image/png" }).end("png"));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const port = (srv.address() as { port: number }).port;
  try {
    const ok = await fetchPublic(`http://localhost:${port}/a.png`, { allowPrivate: true });
    assert.equal(ok.data.toString(), "png");
    await assert.rejects(fetchPublic(`http://localhost:${port}/a.png`), /private/);
    await assert.rejects(fetchPublic(`http://127.0.0.1:${port}/a.png`), /private/);
  } finally {
    srv.close();
  }
});

test("lock: a second server can't open a design that's already open; a crashed one's lock is taken over", async () => {
  const { Workspace } = await import("./workspace");
  const { LOCK_FILE } = await import("./lock");
  const { writeFileSync } = await import("node:fs");
  const dir = join(tmp(), "d.design");
  const opts = { mcpUrl: "http://localhost:7001/mcp", features: { chat: false, hosted: false, figma: false } };
  const a = new Workspace(dir, opts);
  await a.open();
  // Another process holds it (pid 1 is always alive).
  await a.close();
  writeFileSync(join(dir, LOCK_FILE), JSON.stringify({ pid: 1, host: (await import("node:os")).hostname(), url: "http://localhost:7001", at: "" }));
  await assert.rejects(new Workspace(dir, opts).open(), /already open in another design server: http:\/\/localhost:7001 \(process 1\)/);
  // A lock whose process is gone is stale.
  writeFileSync(join(dir, LOCK_FILE), JSON.stringify({ pid: 2 ** 22 + 12345, host: (await import("node:os")).hostname(), url: "x", at: "" }));
  const b = new Workspace(dir, opts);
  await b.open();
  assert.equal(JSON.parse(readFileSync(join(dir, LOCK_FILE), "utf8")).pid, process.pid);
  await b.close();
  assert.throws(() => readFileSync(join(dir, LOCK_FILE)), /ENOENT/, "closing releases the lock");
});

test("store: a frame file edited outside the app is merged in place; edits to other layers survive", async () => {
  const { writeFileSync } = await import("node:fs");
  const { childrenOf, getNode, setText, textContent } = await import("@design/core");
  const dir = tmp();
  const store = new DesignStore(dir);
  await store.open();
  const { ids: [f] } = createFrame(store.doc, { name: "Docs", html: "<h1>Docs</h1><p>Body</p>" }, "t");
  await store.save();
  const [h1, p] = childrenOf(getNode(store.doc, f)!)!.toArray();
  const file = join(dir, "frames", "docs.html");
  const onDisk = readFileSync(file, "utf8");
  // Someone edits the title in the editor while a coding agent edits the paragraph in the file.
  try {
    // The file changes on disk just as an editor edit schedules a save (the save must not erase it).
    writeFileSync(file, onDisk.replace(">Body<", ">Edited on disk<"));
    setText(store.doc, h1, "Arrival Documents", "editor");
    for (let i = 0; i < 40 && textContent(store.doc, p) !== "Edited on disk"; i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(textContent(store.doc, p), "Edited on disk");
    assert.equal(textContent(store.doc, h1), "Arrival Documents", "the editor's edit to another layer survives the reload");
    await new Promise((r) => setTimeout(r, 600));
    const saved = readFileSync(file, "utf8");
    assert.match(saved, /Arrival Documents/);
    assert.match(saved, /Edited on disk/, "both edits end up on disk");
  } finally {
    await store.close();
  }
});

test("duplicate copies layers next to the original and frames beside the page's frames", async () => {
  const { childrenOf, getNode, frameInfo } = await import("@design/core");
  const doc = new Y.Doc();
  const { ids: [f] } = createFrame(doc, { name: "Docs", width: 400, html: "<h1>A</h1><p>B</p>" }, "t");
  const agents = new AgentHistory(doc);
  const ws = { doc, agents, tasks: new AgentTasks(agents), sync: { currentPage: () => undefined, selection: () => [] } } as unknown as Workspace;
  const ctx = { ws, agent: "Test", allowPrivateUrls: false };
  const [h1] = childrenOf(getNode(doc, f)!)!.toArray();
  const r1 = await callTool("duplicate", { ids: [h1] }, ctx);
  assert.ok(!r1.isError, JSON.stringify(r1));
  assert.equal(childrenOf(getNode(doc, f)!)!.length, 3);
  assert.equal(getNode(doc, childrenOf(getNode(doc, f)!)!.get(1))!.get("tag"), "h1", "the copy sits right after the original");
  const r2 = await callTool("duplicate", { ids: [f] }, ctx);
  const copy = /Duplicated: "[^"]*" #(\w+)/.exec((r2.content[0] as { text: string }).text)![1];
  assert.equal(framesOf(doc).length, 2);
  assert.equal(frameInfo(doc, copy).width, 400);
  assert.ok(frameInfo(doc, copy).x > frameInfo(doc, f).x, "the frame copy goes beside the original");
  assert.equal(childrenOf(getNode(doc, copy)!)!.length, 3);
});
