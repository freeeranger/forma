/**
 * Keeping the editor, the server and the files in agreement. Starts (and
 * restarts) its own local server on a fresh design:
 *   npx tsx packages/server/scripts/e2e-sync.ts <port> <scratch-dir> <out-dir>
 * - A second server on the same folder refuses to start.
 * - A frame file edited on disk while someone edits in the editor: both edits
 *   survive, and the editor says the file was reloaded.
 * - The server restarting: a tab with nothing unsent reloads quietly; a tab with
 *   edits made while it was down offers them on the clipboard, and pasting
 *   after the reload brings them back.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { chromium } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const [port = "7795", scratch = "/tmp/e2e-sync", out = "."] = process.argv.slice(2);
const base = `http://localhost:${port}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? "✔" : "✘"} ${what}`);
  if (!ok) failures++;
};
async function eventually(pred: () => boolean | Promise<boolean>, what: string, ms = 8000) {
  for (let t = 0; t < ms; t += 150) {
    if (await pred()) return check(true, what);
    await sleep(150);
  }
  check(false, what);
}

rmSync(scratch, { recursive: true, force: true });
mkdirSync(join(scratch, "cfg"), { recursive: true });
const dir = join(scratch, "d.design");
const tsx = createRequire(import.meta.url).resolve("tsx/cli");
const cli = join(import.meta.dirname, "../src/cli.ts");
const env = { ...process.env, DESIGN_CONFIG_DIR: join(scratch, "cfg") };
let server: ChildProcess;
async function start() {
  server = spawn(process.execPath, [tsx, cli, dir, "--port", port], { env, stdio: ["ignore", "ignore", "inherit"] });
  for (let i = 0; i < 80; i++) {
    if (await fetch(`${base}/api/info`).then((r) => r.ok, () => false)) return;
    await sleep(250);
  }
  throw new Error("server didn't start");
}
async function stop() {
  const exited = new Promise((r) => server.once("exit", r));
  server.kill("SIGTERM");
  await exited;
}
const frames = () => readdirSync(join(dir, "frames")).map((f) => readFileSync(join(dir, "frames", f), "utf8")).join("\n");

await start();
const mcp = new Client({ name: "e2e-sync", version: "0" });
await mcp.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
const drawn = await mcp.callTool({ name: "draw", arguments: { look: false, html: `<div data-name="Docs" style="width: 600px"><h1 data-name="Title">Docs</h1><p data-name="Body">Body</p></div>` } });
if (drawn.isError) throw new Error(`draw failed: ${JSON.stringify(drawn.content)}`);
await mcp.close();
await sleep(600);

// ---------- one server per folder ----------
const second = spawnSync(process.execPath, [tsx, cli, dir, "--port", String(Number(port) + 1)], { env, encoding: "utf8", timeout: 30_000 });
check(second.status === 1 && /already open in another design server: http:\/\/localhost:\d+/.test(second.stderr), "a second server on the same folder refuses to start and says where the first one is");

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 }, permissions: ["clipboard-read", "clipboard-write"] });
const page = await ctx.newPage();
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto(base);
await page.waitForSelector(".status.is-on");
await sleep(500);
const finish = async (code: number) => {
  await browser.close();
  server.kill();
  process.exit(code);
};
process.on("uncaughtException", async (e) => {
  console.error(e);
  await page.screenshot({ path: join(out, "sync-failure.png") }).catch(() => {});
  await finish(1);
});
const editText = async (name: string, text: string) => {
  await page.locator(`.frame-host [data-name="${name}"]`).dblclick();
  await page.keyboard.press("Control+a");
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
};

// ---------- a frame file edited on disk while someone edits in the editor ----------
const file = join(dir, "frames", readdirSync(join(dir, "frames"))[0]);
const onDisk = readFileSync(file, "utf8");
writeFileSync(file, onDisk.replace(">Body<", ">Edited on disk<"));
await editText("Title", "Arrival Documents");
await eventually(() => /Arrival Documents/.test(frames()) && /Edited on disk/.test(frames()), "an edit in the editor and an edit to the file at the same time both survive, on disk");
await eventually(async () => (await page.locator(".frame-host").getByText("Edited on disk").count()) === 1, "the editor shows the file's change");
check(await page.locator(".frame-host").getByText("Arrival Documents").count() === 1, "…and keeps its own");
await eventually(async () => /changed outside the editor and reloaded/.test((await page.locator(".toast").textContent().catch(() => "")) ?? ""), "the editor says the file was reloaded");

// ---------- restart with nothing unsent: a quiet reload ----------
await stop();
await start();
await eventually(async () => (await page.locator(".status.is-on").count()) === 1, "after a restart the tab reconnects (reloading itself)", 20_000);
check((await page.getByRole("alertdialog").count()) === 0, "with nothing unsent there's nothing to ask");
check(await page.locator(".frame-host").getByText("Arrival Documents").count() === 1, "the design is as saved");

// ---------- restart with edits made while the server was down ----------
await stop();
await eventually(async () => (await page.locator(".status.is-on").count()) === 0, "the editor notices the server is gone");
await editText("Title", "Edited while offline");
await start();
const dialog = page.getByRole("alertdialog", { name: "The design server restarted" });
await eventually(() => dialog.isVisible(), "edits made while the server was down aren't silently dropped: the editor asks", 20_000);
await page.screenshot({ path: join(out, "sync-restart-dialog.png") });
check(!/Edited while offline/.test(frames()), "(they never reached the server)");
await dialog.getByRole("button", { name: "Copy my version and reload" }).click();
await page.waitForLoadState("load");
await page.waitForSelector(".status.is-on", { timeout: 20_000 });
await sleep(800);
await page.locator(".viewport").click({ position: { x: 8, y: 8 } });
await page.keyboard.press("Control+v");
await eventually(() => /Edited while offline/.test(frames()), "pasting after the reload brings the offline edits back as a frame");

check(errors.length === 0, `no page errors${errors.length ? `: ${errors[0]}` : ""}`);
console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
await finish(failures ? 1 : 0);
