/**
 * The "Claude Code" chat provider end to end. Starts its own local servers on
 * fresh designs, with a fake `claude` CLI (fixtures/fake-claude.mjs) unless REAL=1:
 *   npx tsx packages/server/scripts/e2e-claude-code.ts <port> <scratch-dir> <out-dir>
 * REAL=1 uses the `claude` on PATH with its own sign-in (and your Claude plan's
 * usage, on the small model) for one real turn.
 * Checks: detection and the setup card, a streamed turn whose MCP edits count as
 * the chat turn (one "Undo AI" step), --resume across turns, and the signed-out
 * and usage-limit errors.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { chromium, type Page } from "playwright";

const [port = "7790", scratch = "/tmp/e2e-claude-code", out = "."] = process.argv.slice(2);
const real = process.env.REAL === "1";
const fake = join(import.meta.dirname, "fixtures/fake-claude.mjs");
chmodSync(fake, 0o755);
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

const servers: ChildProcess[] = [];
async function start(name: string, p: string, env: Record<string, string> = {}) {
  const dir = join(scratch, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "cfg"), { recursive: true });
  const tsx = createRequire(import.meta.url).resolve("tsx/cli");
  const child = spawn(process.execPath, [tsx, join(import.meta.dirname, "../src/cli.ts"), join(dir, "d.design"), "--port", p], {
    env: { ...process.env, DESIGN_CONFIG_DIR: join(dir, "cfg"), ...(real ? {} : { DESIGN_CLAUDE_BIN: fake }), ...env },
    stdio: ["ignore", "ignore", "inherit"],
  });
  servers.push(child);
  for (let i = 0; i < 80; i++) {
    if (await fetch(`http://localhost:${p}/api/info`).then((r) => r.ok, () => false)) break;
    await sleep(250);
  }
  return { dir: join(dir, "d.design"), url: `http://localhost:${p}` };
}
const frames = (dir: string) => (existsSync(join(dir, "frames")) ? readdirSync(join(dir, "frames")).map((f) => readFileSync(join(dir, "frames", f), "utf8")).join("\n") : "");

const browser = await chromium.launch();
const errors: string[] = [];
async function open(url: string): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url);
  await page.waitForSelector(".status.is-on");
  await page.getByRole("button", { name: "AI chat" }).click();
  return page;
}
const finish = async (code: number) => {
  await browser.close();
  for (const s of servers) s.kill();
  process.exit(code);
};
process.on("uncaughtException", async (e) => {
  console.error(e);
  await finish(1);
});

// ---------- signed in: setup, a turn, undo, resume ----------
const a = await start("signed-in", port);
const page = await open(a.url);
const chat = page.locator(".chat-panel");
const setup = chat.locator(".chat-setup");
await eventually(async () => (await setup.count()) === 1, "with nothing set up, the chat shows the setup card");
check((await setup.getByLabel("Provider").inputValue()) === "claude-code", "Claude Code is preselected when it's installed and signed in");
await eventually(async () => /signed in with your Claude plan/.test((await setup.locator(".chat-setup-status").textContent()) ?? ""), "the card says Claude Code was found and is signed in");
check((await setup.getByLabel(/API key/).count()) === 0, "no API key field for Claude Code");
await page.screenshot({ path: join(out, "claude-code-setup.png") });
if (real) await setup.getByLabel(/^Model/).fill("haiku"); // small model: light on the plan's usage
await setup.getByRole("button", { name: "Save" }).click();
await eventually(async () => (await chat.getByLabel("Message").count()) === 1, "saving switches to the chat");
check(/Claude Code/.test((await chat.locator(".chat-model-name").textContent()) ?? ""), "the header shows Claude Code");
check(JSON.parse(readFileSync(join(scratch, "signed-in/cfg/settings.json"), "utf8")).ai.keys["claude-code"] === undefined, "no key is stored for Claude Code");

const prompt = real
  ? "Create one frame named “Claude Code frame”, 400px wide, with a paragraph saying hello. Don't render it. Then say done in a few words."
  : "Make a frame";
if (real) {
  await chat.getByLabel("Message").fill(prompt);
  await chat.getByLabel("Message").press("Enter");
} else {
  // Start from the empty canvas: its prompt goes to the chat.
  await chat.getByRole("button", { name: "Close chat" }).click();
  await page.getByLabel("Describe a design").fill(prompt);
  await page.getByLabel("Describe a design").press("Enter");
  await eventually(async () => (await chat.locator(".chat-msg.is-user", { hasText: prompt }).count()) === 1, "the empty canvas prompt opens the chat and sends it");
}
await eventually(() => /data-name="Claude Code frame"/.test(frames(a.dir)), "Claude Code's MCP call created the frame", real ? 120_000 : 8000);
await eventually(async () => (await chat.locator(".chat-msg.is-assistant").last().textContent())?.trim().length! > 0 && (await chat.getByRole("button", { name: "Stop" }).count()) === 0, "the reply streams in and the turn ends", real ? 120_000 : 8000);
if (!real) {
  check((await chat.locator(".chat-msg.is-assistant strong", { hasText: "frame" }).count()) === 1, "reply text renders as Markdown");
  // draw has no name argument, so its title is the tool's title alone.
  check((await chat.getByText("Draw: Claude Code frame").count()) > 0, "the tool call shows in the transcript with what it drew");
  await eventually(async () => /Changed \d+ layers?/.test((await chat.locator(".chat-changes").last().textContent()) ?? ""), "under the reply: what the turn changed");
  check((await chat.locator(".chat-changes").last().getByRole("button", { name: "Show" }).count()) === 1 && (await chat.locator(".chat-changes").last().getByRole("button", { name: "Undo" }).count()) === 1, "…with Show and Undo");
}
const undo = page.locator(".agent-undo button").first();
await eventually(async () => /^Undo Chat: /.test((await undo.evaluate((el) => el.getAttribute("title") ?? el.getAttribute("data-tip"))) ?? ""), "the edits count as the chat turn (“Undo Chat: …”), not as a separate agent");
await page.screenshot({ path: join(out, "claude-code-chat.png") });
if (!real) {
  await chat.getByLabel("Message").fill("Another");
  await chat.getByLabel("Message").press("Enter");
  await eventually(() => /Resumed: yes/.test(frames(a.dir)), "the next turn continues the same Claude Code session (--resume)");
  // The turn ends a moment after its edit lands (the review runs first): send the next message after it.
  await eventually(async () => (await chat.getByRole("button", { name: "Stop" }).count()) === 0, "the turn finishes");
  await chat.getByLabel("Message").fill("LIMIT please");
  await chat.getByLabel("Message").press("Enter");
  await eventually(async () => /usage limit/i.test((await chat.locator(".chat-msg.is-error").last().textContent()) ?? ""), "hitting the plan's usage limit says so");
}
await undo.click();
await eventually(() => !(real ? /Claude Code frame/ : /Resumed: yes/).test(frames(a.dir)), "Undo AI removes the last turn's edits");

// ---------- signed out ----------
if (!real) {
  const b = await start("signed-out", String(Number(port) + 1), { FAKE_CLAUDE_SIGNED_OUT: "1" });
  const p2 = await open(b.url);
  const card = p2.locator(".chat-setup");
  await card.getByLabel("Provider").selectOption("claude-code");
  await eventually(async () => /claude auth login/.test((await card.locator(".chat-setup-status").textContent()) ?? ""), "signed out: the card says to run claude auth login");
  check(await card.getByRole("button", { name: "Save" }).isDisabled(), "…and can't be saved until it's signed in");
  await p2.screenshot({ path: join(out, "claude-code-signed-out.png") });
}

check(errors.length === 0, `no page errors${errors.length ? `: ${errors[0]}` : ""}`);
console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
await finish(failures ? 1 : 0);
