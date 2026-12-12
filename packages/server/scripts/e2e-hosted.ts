/**
 * End-to-end checks for hosted mode. Starts its own server on a fresh data dir:
 *   npx tsx packages/server/scripts/e2e-hosted.ts <port> <data-dir> <out-dir>
 * Accounts, files, share links (view/edit), live presence between two
 * browsers, view-only enforcement, request guards, and the remote MCP OAuth
 * flow a connector (claude.ai, ChatGPT) performs: discovery, dynamic client
 * registration, PKCE authorization with consent, tokens, refresh, MCP calls.
 */
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const [port = "7900", data = "", out = "."] = process.argv.slice(2);
const base = `http://localhost:${port}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? "✔" : "✘"} ${what}`);
  if (!ok) failures++;
};
async function eventually(pred: () => boolean | Promise<boolean>, what: string, ms = 5000) {
  for (let t = 0; t < ms; t += 100) {
    if (await Promise.resolve().then(pred).catch(() => false)) return check(true, what);
    await sleep(100);
  }
  check(false, what);
}

rmSync(data, { recursive: true, force: true });
// From source (not dist/cli.js), so the checks test the working tree. Set DESIGN_EDITOR_DIST to test another editor build.
const tsx = createRequire(import.meta.url).resolve("tsx/cli");
const server = spawn(process.execPath, [tsx, join(import.meta.dirname, "../src/cli.ts"), "serve", "--data", data, "--port", port, "--host", "127.0.0.1"], {
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
server.stdout.on("data", (d) => (serverLog += d));
server.stderr.on("data", (d) => (serverLog += d));
for (let i = 0; i < 60 && !(await fetch(`${base}/api/info`).then((r) => r.ok).catch(() => false)); i++) await sleep(250);

const browser = await chromium.launch();
const errors: string[] = [];
async function newPage() {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource|401/.test(m.text()) && errors.push(m.text()));
  return page;
}
async function signUp(page: Page, name: string, email: string, next = "/") {
  await page.goto(`${base}/signup?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("correct horse battery");
  await page.getByRole("button", { name: "Create account" }).click();
}

try {
  // ---------- accounts and files ----------
  const a = await newPage();
  await a.goto(base);
  await a.waitForURL(/\/login/, { timeout: 5000 }).catch(() => {});
  check(a.url().startsWith(`${base}/login`), "signed-out visitors are sent to sign in");
  await signUp(a, "Ada", "ada@example.com");
  await a.waitForSelector("text=Files");
  check(true, "sign-up lands on the files dashboard");
  await a.getByRole("button", { name: "New file" }).click();
  await a.getByRole("dialog", { name: "New file" }).getByLabel("Name").fill("Landing page");
  await a.getByRole("button", { name: "Create" }).click();
  await a.waitForURL(/\/d\/\w+/);
  const fileId = /\/d\/(\w+)/.exec(a.url())![1];
  await a.waitForSelector(".status.is-on");
  check(true, "a new file opens in the editor, live");
  const fileDir = join(data, "files", `${fileId}.design`);
  check(readdirSync(fileDir).includes("design.json"), "the file has its own design folder");

  // Wrong password is refused; bad origins are refused.
  const login = await fetch(`${base}/login`, { method: "POST", body: new URLSearchParams({ email: "ada@example.com", password: "nope", next: "/" }), redirect: "manual" });
  check(login.status === 401, "a wrong password is refused");
  check((await fetch(`${base}/api/files`)).status === 401, "the API needs a session");
  const cross = await a.request.post(`${base}/api/files`, { data: { name: "x" }, headers: { origin: "https://evil.example" } });
  check(cross.status() === 403, "cross-site writes are refused");

  // ---------- remote MCP with OAuth ----------
  const unauth = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  check(unauth.status === 401 && /resource_metadata=/.test(unauth.headers.get("www-authenticate") ?? ""), "MCP without a token answers 401 with resource metadata");
  const prm = await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json() as { authorization_servers: string[] };
  const asMeta = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json() as Record<string, string>;
  check(prm.authorization_servers.length === 1 && !!asMeta.registration_endpoint, "OAuth discovery documents are served");
  const redirect = "http://127.0.0.1:43219/callback";
  const client = await (await fetch(asMeta.registration_endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: "E2E Connector", redirect_uris: [redirect], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }),
  })).json() as { client_id: string };
  check(!!client.client_id, "dynamic client registration works");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const authUrl = `${asMeta.authorization_endpoint}?${new URLSearchParams({
    response_type: "code", client_id: client.client_id, redirect_uri: redirect, code_challenge: challenge,
    code_challenge_method: "S256", state: "xyz", scope: "design", resource: `${base}/mcp`,
  })}`;
  let callback = "";
  // Sign-in happens in a new tab of the same browser; it ends at the connector's callback
  // (nothing listens there; we only need the URL).
  const consent = await a.context().newPage();
  consent.on("request", (r) => {
    if (r.url().startsWith(redirect)) callback = r.url();
  });
  await consent.goto(authUrl);
  await consent.waitForSelector("text=E2E Connector");
  check(true, "authorization shows a consent page naming the app");
  await consent.getByRole("button", { name: "Allow" }).click();
  await eventually(() => callback.includes("code="), "approving redirects back with a code");
  const cb = new URL(callback);
  check(cb.searchParams.get("state") === "xyz", "state is passed back");
  const token = await (await fetch(asMeta.token_endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: cb.searchParams.get("code")!, code_verifier: verifier, client_id: client.client_id, redirect_uri: redirect }),
  })).json() as { access_token: string; refresh_token: string };
  check(!!token.access_token && !!token.refresh_token, "the code is exchanged for access and refresh tokens");
  const reuse = await fetch(asMeta.token_endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: cb.searchParams.get("code")!, code_verifier: verifier, client_id: client.client_id, redirect_uri: redirect }),
  });
  check(reuse.status === 400, "authorization codes work only once");

  await consent.close();
  const mcp = new Client({ name: "e2e", version: "0" });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token.access_token}` } } }));
  const call = async (name: string, args = {}) => ((await mcp.callTool({ name, arguments: args })) as { content: { text?: string }[] }).content.map((c) => c.text ?? "").join("\n");
  const files = await call("list_files");
  check(files.includes(`#${fileId}`) && files.includes("[active]"), "the connector sees the person's files, with the open one active");
  const drawn = await call("draw", { look: false, html: `<div data-name="From connector" style="width: 600px"><h1 data-name="Title">Hello from claude.ai</h1></div>` });
  const frameId = /#(\w+)/.exec(drawn)?.[1] ?? "";
  await eventually(async () => (await a.locator(".layer-row", { hasText: "From connector" }).count()) > 0, "connector edits show live in the open editor");
  await eventually(() => readdirSync(join(fileDir, "frames")).length === 1, "…and are saved in the file's folder");

  const refreshed = await (await fetch(asMeta.token_endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: token.refresh_token, client_id: client.client_id }),
  })).json() as { access_token?: string };
  check(!!refreshed.access_token && refreshed.access_token !== token.access_token, "refresh tokens rotate into a new access token");
  const pinned = new Client({ name: "e2e-pinned", version: "0" });
  await pinned.connect(new StreamableHTTPClientTransport(new URL(`${base}/d/${fileId}/mcp`), { requestInit: { headers: { authorization: `Bearer ${refreshed.access_token}` } } }));
  const outline = ((await pinned.callTool({ name: "outline", arguments: {} })) as { content: { text?: string }[] }).content[0].text ?? "";
  check(outline.includes("From connector"), "the per-file MCP URL works with the same token");
  check(!(await pinned.listTools()).tools.some((t) => t.name === "list_files"), "the per-file endpoint has no file-switching tools");

  // ---------- sharing and presence ----------
  const view = await a.request.post(`${base}/api/files/${fileId}/shares`, { data: { role: "view" }, headers: { origin: base } });
  const viewUrl = ((await view.json()) as { shares: { url: string; role: string }[] }).shares.find((s) => s.role === "view")!.url;
  const b = await newPage();
  await b.goto(viewUrl);
  await b.waitForURL(/\/d\/\w+/);
  await b.waitForSelector(".status.is-on");
  check(await b.getByText("View only", { exact: true }).isVisible(), "a view link opens the file read-only without an account");
  check((await b.getByRole("button", { name: "Frame", exact: true }).count()) === 0, "viewers get no drawing tools");

  // Ada moves over the canvas; the guest sees her cursor, and she sees the guest.
  const host = await a.locator(".frame-host").first().boundingBox();
  await a.mouse.move(host!.x + 40, host!.y + 40);
  await a.mouse.move(host!.x + 60, host!.y + 50);
  await eventually(async () => (await b.locator(".peer-cursor", { hasText: "Ada" }).count()) > 0, "collaborators see each other's cursors");
  await eventually(async () => (await a.locator(".avatar").count()) > 0, "people in the file show as avatars");
  await a.getByText("Hello from claude.ai").click();
  await eventually(async () => (await b.locator(".peer-box", { hasText: "Ada" }).count()) > 0, "collaborators see each other's selections");

  // The viewer can't change anything, even by pressing keys.
  const before = readdirSync(join(fileDir, "frames")).map((f) => readFileSync(join(fileDir, "frames", f), "utf8")).join();
  await b.getByText("Hello from claude.ai").click();
  await b.keyboard.press("Delete");
  await sleep(800);
  const after = readdirSync(join(fileDir, "frames")).map((f) => readFileSync(join(fileDir, "frames", f), "utf8")).join();
  check(before === after, "viewers can't edit the file");
  check((await b.request.post(`${base}/d/${fileId}/api/versions`, { data: { name: "x" }, headers: { origin: base } })).status() === 403, "viewers can't use edit APIs");
  // Export renders server-side: the same access rules as the file's other APIs.
  const exportUrl = `${base}/d/${fileId}/api/export?ids=${frameId}&format=png&scale=1`;
  const owned = await a.request.get(exportUrl);
  check(owned.ok() && (await owned.body()).subarray(1, 4).toString() === "PNG", "the owner can export a frame as PNG");
  const viewed = await b.request.get(exportUrl);
  check(viewed.ok() && (await viewed.body()).subarray(1, 4).toString() === "PNG", "viewers can export what they can see");
  await b.screenshot({ path: join(out, "hosted-viewer.png") });

  // An edit link makes a signed-in person an editor.
  const edit = await a.request.post(`${base}/api/files/${fileId}/shares`, { data: { role: "edit" }, headers: { origin: base } });
  const editUrl = ((await edit.json()) as { shares: { url: string; role: string }[] }).shares.find((s) => s.role === "edit")!.url;
  const c = await newPage();
  await c.goto(editUrl);
  check(c.url().includes("/login"), "edit links ask for sign-in");
  await signUp(c, "Grace", "grace@example.com", new URL(editUrl).pathname);
  await c.waitForSelector("text=Join and open");
  check(true, "joining through an edit link asks for confirmation");
  await c.getByRole("button", { name: "Join and open" }).click();
  await c.waitForURL(/\/d\/\w+/);
  await c.waitForSelector(".status.is-on");
  check((await c.getByText("View only", { exact: true }).count()) === 0, "after signing in, the edit link gives edit access");
  await c.goto(base);
  await c.waitForSelector("text=Shared with you");
  check(await c.getByText("Landing page").isVisible(), "the shared file is listed under Shared with you");

  // Grace's view of sharing has no link tokens; the owner's does.
  const graceSharing = await (await c.request.get(`${base}/api/files/${fileId}/sharing`)).json() as { shares: unknown[] };
  check(graceSharing.shares.length === 0, "only the owner sees share-link tokens");

  // Removing Grace closes her live connection and she can't come back in as an editor.
  await c.goto(`${base}/d/${fileId}`);
  await c.waitForSelector(".status.is-on");
  const graceId = ((await (await a.request.get(`${base}/api/files/${fileId}/sharing`)).json()) as { members: { id: string; name: string }[] }).members.find((m) => m.name === "Grace")!.id;
  await a.request.delete(`${base}/api/files/${fileId}/members/${graceId}`, { headers: { origin: base } });
  await eventually(async () => (await c.getByText("You don't have access to this file").count()) > 0, "removing a member ends their live session in the file", 8000);
  const revoked = await c.request.get(`${base}/d/${fileId}/assets`);
  check(revoked.status() === 401, "a removed member no longer has access");
  check((await c.request.get(exportUrl)).status() === 401, "…nor can export from the file");
  await a.screenshot({ path: join(out, "hosted-editor.png") });

  // Hostile input must not take the server down.
  const net = await import("node:net");
  await new Promise<void>((done) => {
    const sock = net.connect(Number(port), "127.0.0.1", () => {
      sock.write("GET http://[ HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nCookie: x=%\r\n\r\n");
      setTimeout(() => (sock.destroy(), done()), 300);
    });
    sock.on("error", () => done());
  });
  // An invalid WebSocket frame (reserved opcode) from a connected editor.
  const { WebSocket: WsClient } = await import("ws");
  const cookie = (await a.context().cookies()).map((k) => `${k.name}=${k.value}`).join("; ");
  const raw = new WsClient(`ws://localhost:${port}/d/${fileId}/ws`, { headers: { cookie, origin: base } });
  await new Promise<void>((done) => {
    raw.on("open", () => {
      (raw as unknown as { _socket: import("node:net").Socket })._socket.write(Buffer.from([0x8f, 0x80, 0, 0, 0, 0]));
      setTimeout(done, 300);
    });
    raw.on("error", () => done());
  });
  raw.terminate();
  const view2 = await a.request.post(`${base}/api/files/${fileId}/shares`, { data: { role: "view" }, headers: { origin: base } });
  check(view2.ok(), "the server survives malformed upgrade requests");

  // ---------- dashboard ----------
  const thumbUrl = `${base}/d/${fileId}/thumbnail?w=280&h=175`;
  const thumb = await a.request.get(thumbUrl);
  const thumbHtml = await thumb.text();
  const csp = thumb.headers()["content-security-policy"] ?? "";
  check(thumb.ok() && thumbHtml.includes("Hello from claude.ai") && thumbHtml.includes(`<base href="/d/${fileId}/frames/">`), "the owner gets a thumbnail page of the first frame");
  check(!/<script/i.test(thumbHtml) && /default-src 'none'/.test(csp) && !/script-src/.test(csp) && /frame-ancestors 'self'/.test(csp) && /sandbox/.test(csp), "thumbnails run no scripts (CSP, sandbox)");
  check(/private/.test(thumb.headers()["cache-control"] ?? ""), "thumbnails are cached privately");
  check((await fetch(thumbUrl)).status === 401, "thumbnails need access (signed out)");
  const eve = await newPage();
  await signUp(eve, "Eve", "eve@example.com");
  await eve.waitForSelector("text=No files yet");
  check(true, "a new account sees the empty state");
  check((await eve.request.get(thumbUrl)).status() === 401, "thumbnails need access (signed-in stranger)");
  check((await fetch(exportUrl)).status === 401, "export needs access (signed out)");
  check((await eve.request.get(exportUrl)).status() === 401, "export needs access (signed-in stranger)");
  check((await eve.request.get(`${base}/d/nope/thumbnail`)).status() === 404, "thumbnails of unknown files are 404");

  // A second file with no frames, and one to delete.
  const nativeDialogs: string[] = [];
  const dash = await a.context().newPage();
  dash.on("dialog", (d) => (nativeDialogs.push(d.type()), void d.dismiss()));
  dash.on("pageerror", (e) => errors.push(e.message));
  const made = async (name: string) => ((await (await a.request.post(`${base}/api/files`, { data: { name }, headers: { origin: base } })).json()) as { file: { id: string } }).file.id;
  const emptyId = await made("Empty sketch");
  const doomedId = await made("Old draft");
  const lostId = await made("Gone soon");
  await dash.goto(base);
  const card = (name: string) => dash.locator(".dash-card", { has: dash.getByRole("link", { name, exact: true }) });
  await dash.waitForSelector(".dash-card");
  const order = await dash.locator(".dash-open").allTextContents();
  check(order[0] === "Gone soon" && order.indexOf("Landing page") > order.indexOf("Empty sketch"), "files are sorted by last edited");
  await eventually(async () => (await card("Landing page").locator("iframe.is-ready").count()) === 1, "the dashboard shows a live thumbnail iframe", 8000);
  const frame = card("Landing page").locator("iframe");
  check(await frame.getAttribute("sandbox") === "allow-same-origin" && await frame.getAttribute("tabindex") === "-1", "the thumbnail iframe is sandboxed without scripts and out of the tab order");
  const inner = await frame.contentFrame().locator("body").innerText();
  check(inner.includes("Hello from claude.ai"), "the thumbnail renders the frame");
  check((await (await a.request.get(`${base}/d/${emptyId}/thumbnail`)).text()).includes('content="empty"'), "a file with no frames gets an empty thumbnail page");
  await eventually(async () => (await card("Empty sketch").locator(".dash-empty").count()) === 1, "…and the dashboard shows a placeholder for it");
  await card("Landing page").getByRole("link").click();
  await dash.waitForURL(new RegExp(`/d/${fileId}$`));
  check(true, "clicking a card opens the file");
  await dash.goBack();
  await dash.waitForSelector(".dash-card");

  // Rename through the in-app dialog (keyboard: the actions are reachable by Tab).
  await card("Landing page").getByRole("link").focus();
  await dash.keyboard.press("Tab");
  check(await dash.evaluate(() => document.activeElement?.getAttribute("aria-label")) === "Rename Landing page", "card actions are keyboard reachable");
  await eventually(() => card("Landing page").locator(".dash-actions").evaluate((el) => getComputedStyle(el).opacity === "1"), "card actions show on focus", 2000);
  await dash.keyboard.press("Enter");
  const renameDialog = dash.getByRole("dialog", { name: "Rename file" });
  await renameDialog.getByLabel("Name").fill("Landing page v2");
  await dash.keyboard.press("Enter");
  await eventually(async () => (await dash.getByRole("link", { name: "Landing page v2", exact: true }).count()) === 1, "rename goes through the in-app dialog");
  check(((await (await a.request.get(`${base}/api/files`)).json()) as { files: { name: string }[] }).files.some((f) => f.name === "Landing page v2"), "…and is saved");

  // Delete: cancel first, then confirm.
  await card("Old draft").hover();
  await dash.getByRole("button", { name: "Delete Old draft" }).click();
  await dash.getByRole("alertdialog", { name: "Delete “Old draft”?" }).getByRole("button", { name: "Cancel" }).click();
  check(await card("Old draft").count() === 1, "cancelling the delete dialog keeps the file");
  await card("Old draft").hover();
  await dash.getByRole("button", { name: "Delete Old draft" }).click();
  await dash.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await eventually(async () => (await card("Old draft").count()) === 0, "delete goes through the in-app confirm dialog");
  check((await a.request.get(`${base}/d/${doomedId}/thumbnail`)).status() === 404, "…and the file is gone");

  // A failed action is shown, not swallowed: rename a file someone deleted meanwhile.
  await a.request.delete(`${base}/api/files/${lostId}`, { headers: { origin: base } });
  await card("Gone soon").hover();
  await dash.getByRole("button", { name: "Rename Gone soon" }).click();
  await dash.getByRole("dialog", { name: "Rename file" }).getByLabel("Name").fill("Still here?");
  await dash.getByRole("button", { name: "Rename", exact: true }).click();
  await eventually(async () => /Couldn't rename “Gone soon”: No such file/.test(await dash.locator(".toast").innerText().catch(() => "")), "server errors from dashboard actions are shown");
  check(nativeDialogs.length === 0, `no browser prompt()/confirm() dialogs${nativeDialogs.length ? `: ${nativeDialogs.join(", ")}` : ""}`);

  // Screenshots: light and dark, desktop and phone.
  const state = await a.context().storageState();
  for (const scheme of ["light", "dark"] as const) {
    for (const [label, viewport] of [["desktop", { width: 1280, height: 860 }], ["phone", { width: 390, height: 844 }]] as const) {
      const ctx = await browser.newContext({ viewport, colorScheme: scheme, storageState: state });
      const p = await ctx.newPage();
      await p.goto(base);
      await p.waitForSelector(".dash-card iframe.is-ready", { timeout: 8000 }).catch(() => {});
      await sleep(400);
      await p.screenshot({ path: join(out, `hosted-dashboard-${label}-${scheme}.png`), fullPage: label === "phone" });
      await ctx.close();
    }
  }

  check(errors.length === 0, `no console errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
  await mcp.close();
  await pinned.close();
} catch (e) {
  console.error(e);
  failures++;
} finally {
  await browser.close();
  server.kill("SIGTERM");
}
if (failures) console.log(serverLog.slice(-2000));
console.log(failures ? `${failures} check(s) failed` : "all checks passed");
process.exit(failures ? 1 : 0);
