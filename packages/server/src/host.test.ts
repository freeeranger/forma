import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { WebSocket } from "ws";
import { createFrame } from "@design/core";

const tmp = () => mkdtempSync(join(tmpdir(), "design-host-test-"));
process.env.DESIGN_CONFIG_DIR = tmp();
// A stand-in editor build, so these tests don't need the real one (unit tests run before the build).
const editor = tmp();
writeFileSync(join(editor, "index.html"), '<!doctype html><div id="root"></div>');
process.env.DESIGN_EDITOR_DIST = editor;
// Loaded after: the server reads where the editor is when it loads.
const { shimTarget } = await import("./chat/claudeBin");
const { DesignHost, designId } = await import("./host");
const { closeRenderer } = await import("./render");
const { DesignStore } = await import("./store");
const { Workspace } = await import("./workspace");
after(() => closeRenderer());

/** A design folder with one frame named `frame`. */
async function seed(dir: string, frame: string) {
  const store = new DesignStore(dir);
  await store.open({ watch: false });
  createFrame(store.doc, { name: frame, html: "<p>Hi</p>" }, "t");
  await store.save();
  await store.close();
}

async function outline(mcpUrl: string): Promise<string> {
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl)));
  const r = (await client.callTool({ name: "outline", arguments: {} })) as { content: { type: string; text?: string }[] };
  await client.close();
  return r.content.map((c) => c.text ?? "").join("\n");
}

/** A request with its own Host header (fetch won't send one). */
function statusWithHost(port: number, path: string, hostHeader: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, headers: { host: hostHeader } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("error", reject);
    req.end();
  });
}

/** The first message a design's socket sends (its name and MCP URL). */
function hello(url: string): Promise<{ type: string; name: string; mcpUrl: string }> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, { headers: { origin: new URL(url.replace(/^ws/, "http")).origin } });
    socket.on("message", (data, binary) => {
      if (binary) return;
      const msg = JSON.parse(String(data));
      if (msg.type === "hello") {
        socket.close();
        resolve(msg);
      }
    });
    socket.on("error", reject);
  });
}

test("desktop host: several designs on one port, each under /d/<id>, local pages only", async () => {
  const root = tmp();
  const a = join(root, "Alpha.design");
  const b = join(root, "Beta.design");
  await seed(a, "Alpha home");
  await seed(b, "Beta home");

  const host = await DesignHost.start({ ports: [] });
  try {
    const one = await host.openDesign(a);
    const two = await host.openDesign(b);
    assert.notEqual(one.id, two.id);
    assert.equal(one.id, designId(a), "the id comes from the folder: the same every launch");
    assert.equal(one.url, `${host.origin}/d/${one.id}/`);
    assert.equal((await host.openDesign(a)).id, one.id, "opening an open design returns it");
    assert.deepEqual(
      host.list().map((d) => d.name),
      [one.name, two.name],
    );

    // Global info for the editor's boot; each design's routes under its id.
    const info = await (await fetch(`${host.origin}/api/info`)).json();
    assert.equal(info.mode, "local");
    // The editor's global settings (the AI chat's setup) are at the root too, as JSON, not the editor page.
    const settings = await fetch(`${host.origin}/api/settings`);
    assert.equal(settings.status, 200);
    assert.ok((await settings.json()).ai, "global settings answer at the root");
    assert.equal((await fetch(`${host.origin}/d/${one.id}/api/settings`)).status, 200);
    assert.equal((await fetch(`${host.origin}/d/ffffffffffff/api/settings`)).status, 404);
    const page = await fetch(one.url);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<div id="root">/);

    // Only local pages: another site (Origin) or another host name (DNS rebinding) is refused.
    assert.equal((await fetch(`${host.origin}/d/${one.id}/assets`, { headers: { origin: "https://example.com" } })).status, 403);
    assert.equal(await statusWithHost(host.port, "/api/info", "evil.test"), 403);
    assert.equal(await statusWithHost(host.port, "/api/info", `localhost:${host.port}`), 200);

    // Each design's MCP endpoint and socket reach that design.
    assert.match(await outline(one.mcpUrl), /Alpha home/);
    assert.match(await outline(two.mcpUrl), /Beta home/);
    assert.doesNotMatch(await outline(two.mcpUrl), /Alpha home/);
    // Settings lists the agents that used a design's MCP endpoint.
    const seen = await (await fetch(`${host.origin}/d/${one.id}/api/agents`)).json();
    assert.equal(seen.agents.length, 1);
    assert.equal(typeof seen.agents[0].name, "string");
    const hi = await hello(`ws://localhost:${host.port}/d/${two.id}/ws`);
    assert.equal(hi.name, two.name);
    assert.equal(hi.mcpUrl, two.mcpUrl);

    // Opening a design again while it's closing waits for its folder to be free.
    const closing = host.closeDesign(two.id);
    const again = await host.openDesign(b);
    await closing;
    assert.equal(again.id, two.id);
    assert.equal((await fetch(`${host.origin}/d/${two.id}/api/settings`)).status, 200);

    // Closing one unlocks its folder and takes its routes away; the other stays.
    await host.closeDesign(one.id);
    assert.equal((await fetch(`${host.origin}/d/${one.id}/api/settings`)).status, 404);
    assert.equal((await fetch(`${host.origin}/d/${two.id}/api/settings`)).status, 200);
    const other = new Workspace(a, { mcpUrl: "http://localhost:1/mcp", features: { chat: false, hosted: false, figma: false } });
    await other.open();
    await other.close();
  } finally {
    await host.stop();
  }
});

test("desktop host: a new design's id is the same before its folder exists and after (through symlinks)", () => {
  const root = tmp();
  mkdirSync(join(root, "real"));
  symlinkSync(join(root, "real"), join(root, "link"), "dir");
  const dir = join(root, "link", "New.design");
  const before = designId(dir);
  mkdirSync(dir);
  assert.equal(designId(dir), before);
  assert.equal(designId(join(root, "real", "New.design")), before);
});

test("desktop host: the next port when the first is taken", async () => {
  const first = await DesignHost.start({ ports: [] });
  const second = await DesignHost.start({ ports: [first.port] });
  try {
    assert.notEqual(second.port, first.port);
  } finally {
    await second.stop();
    await first.stop();
  }
});

test("claude on Windows: an npm .cmd shim runs its script with node, or its .exe", () => {
  const dir = tmp();
  const pkg = join(dir, "node_modules", "@anthropic-ai", "claude-code");
  mkdirSync(join(pkg, "bin"), { recursive: true });
  writeFileSync(join(pkg, "cli.js"), "");
  writeFileSync(join(pkg, "bin", "claude.exe"), "");
  // What npm writes (abridged): node next to the shim if there is one, else node on the PATH.
  const js = join(dir, "claude.cmd");
  writeFileSync(
    js,
    '@ECHO off\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n)\r\n' +
      'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*\r\n',
  );
  assert.deepEqual(shimTarget(js), { file: "node", args: [join(pkg, "cli.js")] });
  writeFileSync(join(dir, "node.exe"), "");
  assert.deepEqual(shimTarget(js), { file: join(dir, "node.exe"), args: [join(pkg, "cli.js")] });

  const exe = join(dir, "claude-native.cmd");
  writeFileSync(exe, '@ECHO off\r\n"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*\r\n');
  assert.deepEqual(shimTarget(exe), { file: join(pkg, "bin", "claude.exe"), args: [] });

  assert.equal(shimTarget(join(dir, "missing.cmd")), null);
});

test("desktop host: start page thumbnails only for the folders the app lists", async () => {
  const root = tmp();
  const a = join(root, "Alpha.design");
  const empty = join(root, "Empty.design");
  await seed(a, "Alpha home");
  mkdirSync(join(a, "assets"), { recursive: true });
  writeFileSync(join(a, "assets", "dot.svg"), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  const host = await DesignHost.start({ ports: [] });
  const dirs: Record<string, string> = { alpha: a, empty };
  host.thumbnailDir = (key) => dirs[key];
  const get = (path: string) => fetch(`${host.origin}${path}`);
  try {
    const page = await get("/start/alpha/thumbnail?w=200&h=150");
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-security-policy") ?? "", /sandbox/);
    const html = await page.text();
    assert.match(html, /content="frame"/);
    assert.match(html, /<base href="\/start\/alpha\/frames\/">/);
    assert.match(await (await get("/start/empty/thumbnail")).text(), /content="empty"/);
    assert.equal((await get("/start/alpha/assets/dot.svg")).status, 200);
    assert.equal((await get("/start/alpha/assets/..%2Fdesign.json")).status, 404);
    assert.equal((await get("/start/other/thumbnail")).status, 404);
    // An open design's thumbnail comes from its live doc.
    await host.openDesign(a);
    assert.match(await (await get("/start/alpha/thumbnail")).text(), /Alpha home|content="frame"/);
  } finally {
    await host.stop();
  }
});
