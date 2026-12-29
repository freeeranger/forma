import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import { createFrame, framesOf, listPages, setStyles, setTokensCss, tokensCss } from "@forma/core";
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

const tmp = () => mkdtempSync(join(tmpdir(), "forma-test-"));

test("store: saves pages, frames, tokens; reloads them; migrates v1 forma.json", async () => {
  const dir = tmp();
  const store = new DesignStore(dir);
  await store.open({ watch: false });
  createFrame(store.doc, { name: "Home", html: "<p>Hi</p>" }, "t");
  setTokensCss(store.doc, ":root { --x: 1px; }\n", "t");
  await store.save();
  const json = JSON.parse(readFileSync(join(dir, "forma.json"), "utf8"));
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
  writeFileSync(join(old, "forma.json"), JSON.stringify({ version: 1, frames: [{ id: "fold1", file: "frames/a.html", x: 5, y: 6 }] }));
  const migrated = new DesignStore(old);
  await migrated.open({ watch: false });
  assert.deepEqual(
    listPages(migrated.doc).map((p) => p.name),
    ["Page 1"],
  );
  assert.deepEqual(framesOf(migrated.doc).toArray(), ["fold1"]);
  await migrated.save();
  assert.equal(JSON.parse(readFileSync(join(old, "forma.json"), "utf8")).frames[0].page, listPages(migrated.doc)[0].id);
});

test("store: a save writes only the frames that changed; others keep their files", async () => {
  const dir = tmp();
  const store = new DesignStore(dir);
  await store.open({ watch: false });
  const {
    ids: [a],
  } = createFrame(store.doc, { name: "A", html: "<p>a</p>" }, "t");
  const {
    ids: [b],
  } = createFrame(store.doc, { name: "B", html: "<p>b</p>" }, "t");
  await store.save();
  const fileA = join(dir, "frames", "a.html");
  const fileB = join(dir, "frames", "b.html");
  // An outside edit the watcher hasn't reported yet (watch is off here): a save of other changes must leave it alone.
  const { writeFileSync } = await import("node:fs");
  const outside = readFileSync(fileB, "utf8").replace(">b<", ">edited outside<");
  writeFileSync(fileB, outside);
  setStyles(store.doc, [a], { color: "red" }, "t");
  await store.save();
  assert.match(readFileSync(fileA, "utf8"), /color: red/);
  assert.equal(readFileSync(fileB, "utf8"), outside);
  // Changing B merges the outside edit first, as before.
  setStyles(store.doc, [b], { color: "blue" }, "t");
  await store.save();
  assert.match(readFileSync(fileB, "utf8"), /edited outside/);
  assert.match(readFileSync(fileB, "utf8"), /color: blue/);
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
  const view = await s.update({
    ai: { provider: "openai", keys: { openai: "sk-secret" }, models: { openai: "gpt-x" } },
    figmaToken: "figd_x",
  });
  assert.deepEqual(view.ai.keys.openai, true);
  assert.equal(JSON.stringify(view).includes("sk-secret"), false);
  assert.equal(view.figmaToken, true);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(new SettingsStore(file).get().ai.keys.openai, "sk-secret");
  await s.update({ ai: { keys: { openai: "" } } });
  assert.equal(s.view().ai.keys.openai, false);
  await assert.rejects(s.update({ ai: { localUrl: "file:///x" } }), /http/);
});

test("settings: how hard a model thinks, per provider, also in a file from before there was a choice", async () => {
  const file = join(tmp(), "settings.json");
  writeFileSync(file, JSON.stringify({ ai: { provider: "openai", models: { openai: "gpt-x" } } }));
  const s = new SettingsStore(file);
  assert.deepEqual(s.view().ai.efforts, {});
  await s.update({ ai: { efforts: { openai: "low", anthropic: "max" } } });
  assert.deepEqual(new SettingsStore(file).get().ai.efforts, { openai: "low", anthropic: "max" });
  assert.deepEqual((await s.update({ ai: { efforts: { openai: "" } } })).ai.efforts, { anthropic: "max" });
  await assert.rejects(s.update({ ai: { efforts: { openai: "lots" as "low" } } }), /Unknown level of thinking "lots"/);
});

test("net: private ranges, including IPv4-mapped IPv6 in hex", async () => {
  for (const ip of [
    "127.0.0.1",
    "10.1.2.3",
    "172.20.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "::1",
    "fd00::1",
    "fe80::1",
    "::ffff:7f00:1",
    "::ffff:127.0.0.1",
  ]) {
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
  const ws = {
    doc,
    agents,
    tasks: new AgentTasks(agents),
    sync: { currentPage: () => null, selection: () => [], editorCount: 0 },
  } as unknown as Workspace;
  const bad = await callTool("edit", { changes: [{ style: { color: "red" } }] }, { ws, agent: "t", allowPrivateUrls: false });
  assert.equal(bad.isError, true);
  assert.match((bad.content[0] as { text: string }).text, /changes\.0\.id/);
  const viewOnly = await callTool(
    "draw",
    { html: `<div data-name="x"></div>` },
    { ws, agent: "t", allowPrivateUrls: false, readOnly: true },
  );
  assert.match((viewOnly.content[0] as { text: string }).text, /view-only/);
  const ok = await callTool(
    "draw",
    { html: `<div data-name="x"><p>a</p></div>`, look: false },
    { ws, agent: "t", allowPrivateUrls: false },
  );
  assert.equal(ok.isError, undefined, JSON.stringify(ok));
  assert.equal(framesOf(doc).length, 1);
  assert.ok(
    allTools().every((t) => t.description.length > 20),
    "every tool explains itself",
  );
});

test("agent history: one step per action, undo only touches agent edits", async () => {
  const doc = new Y.Doc();
  const h = new AgentHistory(doc);
  const {
    ids: [f],
  } = createFrame(doc, { name: "A", html: "" }, "person");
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
  const code2 = new URL(await oauth.decide(new URL(res.url, "https://x").searchParams.get("request")!, "user1", true)).searchParams.get(
    "code",
  )!;
  const tokens = await oauth.exchangeAuthorizationCode(client, code2, undefined, "https://app.example/cb");
  assert.equal((await oauth.verifyAccessToken(tokens.access_token)).extra?.userId, "user1");
  const next = await oauth.exchangeRefreshToken(client, tokens.refresh_token!);
  await assert.rejects(oauth.exchangeRefreshToken(client, tokens.refresh_token!), /Invalid/, "old refresh token is gone");
  assert.ok(next.access_token);
  const denied = new URL(
    await (async () => {
      await oauth.authorize(client, { codeChallenge: "c", redirectUri: "https://app.example/cb" }, res as never);
      return oauth.decide(new URL(res.url, "https://x").searchParams.get("request")!, "user1", false);
    })(),
  );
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
  const dir = join(tmp(), "d.forma");
  const opts = { mcpUrl: "http://localhost:7001/mcp", features: { chat: false, hosted: false, figma: false } };
  const a = new Workspace(dir, opts);
  await a.open();
  // Another process holds it (pid 1 is always alive).
  await a.close();
  writeFileSync(
    join(dir, LOCK_FILE),
    JSON.stringify({ pid: 1, host: (await import("node:os")).hostname(), url: "http://localhost:7001", at: "" }),
  );
  await assert.rejects(new Workspace(dir, opts).open(), /already open in another Forma server: http:\/\/localhost:7001 \(process 1\)/);
  // A lock whose process is gone is stale.
  writeFileSync(
    join(dir, LOCK_FILE),
    JSON.stringify({ pid: 2 ** 22 + 12345, host: (await import("node:os")).hostname(), url: "x", at: "" }),
  );
  const b = new Workspace(dir, opts);
  await b.open();
  assert.equal(JSON.parse(readFileSync(join(dir, LOCK_FILE), "utf8")).pid, process.pid);
  await b.close();
  assert.throws(() => readFileSync(join(dir, LOCK_FILE)), /ENOENT/, "closing releases the lock");
});

test("store: a frame file edited outside the app is merged in place; edits to other layers survive", async () => {
  const { writeFileSync } = await import("node:fs");
  const { childrenOf, getNode, setText, textContent } = await import("@forma/core");
  const dir = tmp();
  const store = new DesignStore(dir);
  await store.open();
  const {
    ids: [f],
  } = createFrame(store.doc, { name: "Docs", html: "<h1>Docs</h1><p>Body</p>" }, "t");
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
  const { childrenOf, getNode, frameInfo } = await import("@forma/core");
  const doc = new Y.Doc();
  const {
    ids: [f],
  } = createFrame(doc, { name: "Docs", width: 400, html: "<h1>A</h1><p>B</p>" }, "t");
  const agents = new AgentHistory(doc);
  const ws = {
    doc,
    agents,
    tasks: new AgentTasks(agents),
    sync: { currentPage: () => undefined, selection: () => [] },
  } as unknown as Workspace;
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

test("variations: options side by side as a set; keep one in the original's place; discard; layer options", async () => {
  const { childrenOf, getNode, frameInfo, layerName, attrsOf, styleOf, variationSets, pageOf, textContent } = await import("@forma/core");
  const doc = new Y.Doc();
  const {
    ids: [f],
  } = createFrame(doc, { name: "Hero", width: 400, height: 300, x: 0, y: 0, html: '<h1 data-name="Title">Old</h1><p>B</p>' }, "t");
  setStyles(doc, [f], { "font-family": '"DM Sans", sans-serif' }, "t");
  const {
    ids: [g],
  } = createFrame(doc, { name: "Other", width: 400, height: 300, x: 0, y: 1000, html: "<p>x</p>" }, "t");
  const agents = new AgentHistory(doc);
  const ws = {
    doc,
    agents,
    tasks: new AgentTasks(agents),
    sync: { currentPage: () => undefined, selection: () => [] },
  } as unknown as Workspace;
  const ctx = { ws, agent: "Test", allowPrivateUrls: false };
  const out = (r: Awaited<ReturnType<typeof callTool>>) => (r.content[0] as { text: string }).text;

  const r = await callTool("variations", { id: f, look: false }, ctx);
  assert.ok(!r.isError, out(r));
  const page = pageOf(doc, f)!;
  const [set] = variationSets(doc, page);
  assert.equal(set.original, f);
  assert.deepEqual(
    set.options.map((o) => o.letter),
    ["A", "B", "C"],
  );
  const [a, b] = set.options.map((o) => o.id);
  assert.equal(layerName(doc, b), "Hero — Option B");
  assert.equal(attrsOf(getNode(doc, b)!)!.get("data-variation-of"), f);
  assert.ok(frameInfo(doc, a).x >= 400 + 100 && frameInfo(doc, b).x > frameInfo(doc, a).x, "side by side, right of the original");
  assert.equal(frameInfo(doc, a).y, 0);
  assert.match(out(r), new RegExp(`#${b}: Title #\\w+`), "lists each option's layer ids");
  assert.match(out(r), /genuinely different/);

  // Edit option B, keep it: it replaces the original (id, place, name); the rest go.
  const bTitle = childrenOf(getNode(doc, b)!)!.get(0);
  childrenOf(getNode(doc, bTitle)!)!
    .toArray()
    .forEach((t) => {
      getNode(doc, t)!.set("text", "New");
    });
  const k = await callTool("variations", { keep: b }, ctx);
  assert.ok(!k.isError, out(k));
  assert.match(out(k), /Kept option B/);
  assert.deepEqual(framesOf(doc).toArray(), [f, g]);
  assert.equal(layerName(doc, f), "Hero");
  assert.equal(frameInfo(doc, f).x, 0);
  assert.equal(textContent(doc, f), "NewB");
  assert.equal(attrsOf(getNode(doc, f)!)!.get("data-variation-of"), undefined);
  assert.equal(variationSets(doc, page).length, 0);

  // Discard keeps the original as it is.
  await callTool("variations", { id: f, count: 2 }, ctx);
  assert.equal(framesOf(doc).length, 4);
  const d = await callTool("variations", { discard: f }, ctx);
  assert.ok(!d.isError, out(d));
  assert.deepEqual(framesOf(doc).toArray(), [f, g]);

  // A layer's options: each in its own frame; keeping one puts it back where the layer was, with its placement.
  const title = childrenOf(getNode(doc, f)!)!.get(0);
  styleOf(getNode(doc, title)!)!.set("margin-top", "12px");
  const lr = await callTool("variations", { id: title, count: 2 }, ctx);
  assert.ok(!lr.isError, out(lr));
  const [ls] = variationSets(doc, page);
  assert.equal(ls.layer, true);
  const opt = ls.options[1].id;
  const copy = childrenOf(getNode(doc, opt)!)!.get(0);
  assert.equal(styleOf(getNode(doc, copy)!)!.get("margin-top"), undefined, "the copy stands on its own in its option frame");
  assert.match(
    styleOf(getNode(doc, opt)!)!.get("font-family") ?? "",
    /^["']DM Sans["'], sans-serif$/,
    "the option frame looks like the layer's frame",
  );
  styleOf(getNode(doc, copy)!)!.set("color", "red");
  await callTool("variations", { keep: opt }, ctx);
  assert.deepEqual(framesOf(doc).toArray(), [f, g]);
  assert.equal(childrenOf(getNode(doc, f)!)!.get(0), title, "same id, same place");
  assert.equal(styleOf(getNode(doc, title)!)!.get("color"), "red");
  assert.equal(styleOf(getNode(doc, title)!)!.get("margin-top"), "12px", "keeps the original's placement");
  assert.equal(layerName(doc, title), "Title");

  const bad = await callTool("variations", { keep: f }, ctx);
  assert.ok(bad.isError);
});

test("components: sets, variants and properties through the tools; saved as plain attributes", async () => {
  const { childrenOf, getNode, ComponentSync, instanceMain, componentProps } = await import("@forma/core");
  const dir = tmp();
  const store = new DesignStore(dir);
  await store.open();
  const doc = store.doc;
  const stop = new ComponentSync(doc, "components").track((fn) => fn());
  try {
    const agents = new AgentHistory(doc);
    const ws = {
      doc,
      agents,
      tasks: new AgentTasks(agents),
      sync: { currentPage: () => undefined, selection: () => [], editorCount: 0 },
    } as unknown as Workspace;
    const ctx = { ws, agent: "Test", allowPrivateUrls: false };
    const out = (r: Awaited<ReturnType<typeof callTool>>) => (r.content[0] as { text: string }).text;
    const {
      ids: [f],
    } = createFrame(
      doc,
      {
        name: "Kit",
        width: 600,
        html: `<button data-name="Small" style="padding: 4px"><span data-name="Label">Buy</span></button><button data-name="Large" style="padding: 12px"><span data-name="Label">Buy</span></button><div data-name="Row"></div>`,
      },
      "t",
    );
    const [small, large, row] = childrenOf(getNode(doc, f)!)!.toArray();
    const made = await callTool("make_component", { name: "Button", variants: { [small]: "Size=Small", [large]: "Size=Large" } }, ctx);
    assert.ok(!made.isError, out(made));
    const set = /Component set "Button" #(\w+) \(Size: Small\|Large\)/.exec(out(made))?.[1];
    assert.ok(set, out(made));
    const hover = await callTool("make_component", { id: small, add_variants: ["State=Hover"] }, ctx);
    assert.match(out(hover), /variant "Size=Small, State=Hover" #\w+/);
    const label = childrenOf(getNode(doc, small)!)!.get(0);
    const bound = await callTool("edit", { changes: [{ id: label, bind: { text: "Label" } }], look: false }, ctx);
    assert.ok(!bound.isError, out(bound));
    assert.deepEqual(
      componentProps(doc, large).map((p) => p.name),
      ["Label"],
      "bound in every variant",
    );
    const drawn = await callTool("draw", { html: `<div data-instance="${set}"></div>`, parent: row, look: false }, ctx);
    assert.ok(!drawn.isError, out(drawn));
    const inst = childrenOf(getNode(doc, row)!)!.get(0);
    assert.equal(instanceMain(doc, inst), small, "the set's default variant");
    const switched = await callTool("edit", { changes: [{ id: inst, props: { Size: "Large", Label: "Go" } }], look: false }, ctx);
    assert.doesNotMatch(out(switched), /Note/, out(switched));
    assert.equal(instanceMain(doc, inst), large);
    const list = out(await callTool("components", {}, ctx));
    assert.match(list, /set "Button" #\w+ \(Size: Small\|Large; State: Hover\): 1 instance, in frame "Kit"; props: Label \(text\)/);
    assert.match(list, /variant "Size=Large" #\w+: 1 instance/);
    const outl = out(await callTool("outline", { id: row }, ctx));
    assert.match(outl, /instance of "Button" #\w+ Size=Large; Label=“Go”/);
    const bad = await callTool("edit", { changes: [{ id: inst, props: { Size: "Huge" } }], look: false }, ctx);
    assert.match(out(bad), /No variant has Size=Huge/);
    await store.save();
    const html = readFileSync(join(dir, "frames", "kit.html"), "utf8");
    assert.match(html, /data-component-set/);
    assert.match(html, /data-variant="Size=Large"/);
    assert.match(html, /data-prop-text="Label"/);
  } finally {
    stop();
    await store.close();
  }
});
