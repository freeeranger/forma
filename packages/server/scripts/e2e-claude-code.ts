/**
 * The "Claude Code" chat provider end to end. Starts its own local servers on
 * fresh designs, with a fake `claude` CLI (fixtures/fake-claude.mjs) unless REAL=1:
 *   npx tsx packages/server/scripts/e2e-claude-code.ts <port> <scratch-dir> <out-dir>
 * REAL=1 uses the `claude` on PATH with its own sign-in (and your Claude plan's
 * usage, on the small model) for one real turn.
 * Checks: detection and the one-click setup card, a streamed turn whose MCP edits
 * count as the chat turn (one "Undo AI" step), steps and changes in plain words,
 * follow-up suggestions, "Try again" (undoes the turn first), --resume across
 * turns, attached images (stream-json input), past chats, and the signed-out and
 * usage-limit errors.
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
await eventually(async () => /signed in with your Claude plan/.test((await setup.textContent()) ?? ""), "the card says Claude Code was found and is signed in");
check((await setup.getByRole("button", { name: "Use Claude Code" }).count()) === 1 && (await setup.getByLabel("Provider").count()) === 0 && (await setup.getByLabel(/API key/).count()) === 0, "Claude Code ready: one button, no form");
await eventually(() => page.evaluate(() => document.activeElement?.textContent?.includes("Use Claude Code") === true), "…which has the focus");
await setup.screenshot({ path: join(out, "claude-code-setup.png") });
await setup.getByRole("button", { name: "Other providers…" }).click();
check((await setup.getByLabel("Provider").inputValue()) === "anthropic" && (await setup.getByLabel(/API key/).count()) === 1, "“Other providers…” shows the provider, key and model form");
await page.reload();
await page.waitForSelector(".status.is-on");
await page.getByRole("button", { name: "AI chat" }).click();
await eventually(async () => (await setup.getByRole("button", { name: "Use Claude Code" }).count()) === 1, "after a reload the one-click card is back");
if (real) {
  await setup.getByRole("button", { name: "Other providers…" }).click();
  await setup.getByLabel("Provider").selectOption("claude-code");
  await setup.getByLabel(/^Model/).fill("haiku"); // small model: light on the plan's usage
  await setup.getByRole("button", { name: "Save" }).click();
} else await setup.getByRole("button", { name: "Use Claude Code" }).click();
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
  check((await chat.locator(".chat-tool-title", { hasText: "Drew Claude Code frame" }).count()) > 0, "the step says what it drew, in plain words");
  await eventually(async () => (await chat.locator(".chat-changes-text").last().textContent()) === "Made Claude Code frame", "under the reply: what the turn made, by name");
  check((await chat.locator(".chat-changes").last().getByRole("button", { name: "Show" }).count()) === 1 && (await chat.locator(".chat-changes").last().getByRole("button", { name: "Undo" }).count()) === 1, "…with Show and Undo");
  const chips = await chat.locator(".chat-followups .chat-suggestion").allTextContents();
  check(chips.length === 3 && chips.includes("Try 3 variations") && chips.includes("Make a desktop version") && chips.includes("Make a dark version"), `follow-ups suit a new 400px frame (${chips.join(", ")})`);
  check((await chat.getByRole("button", { name: "Try again" }).count()) === 1, "the latest reply can be tried again");
}
const undo = page.locator(".agent-undo button").first();
await eventually(async () => /^Undo Chat: /.test((await undo.evaluate((el) => el.getAttribute("title") ?? el.getAttribute("data-tip"))) ?? ""), "the edits count as the chat turn (“Undo Chat: …”), not as a separate agent");
await page.screenshot({ path: join(out, "claude-code-chat.png") });
const named = () => frames(a.dir).split('data-name="Claude Code frame"').length - 1;
const idle = () => eventually(async () => (await chat.getByRole("button", { name: "Stop" }).count()) === 0 && (await chat.getByLabel("Message").isEnabled()), "the turn finishes");
const lastReply = () => chat.locator(".chat-msg.is-assistant").last();
if (!real) {
  // Try again: the turn's frame is undone first, then the same message goes again.
  await chat.getByRole("button", { name: "Try again" }).click();
  await eventually(async () => /Trying again/.test((await lastReply().textContent()) ?? ""), "“Try again” sends the same message again, saying it's a retry");
  await idle();
  await eventually(() => named() === 1 && /Resumed: yes/.test(frames(a.dir)), "…after undoing the first attempt's frame (one frame, not two), in the same session (--resume)");
  check((await chat.locator(".chat-msg.is-user").count()) === 1 && (await chat.locator(".chat-msg.is-assistant").count()) === 1, "…replacing the reply rather than adding a turn");

  // A follow-up chip sends its full prompt.
  await chat.locator(".chat-followups").getByRole("button", { name: "Try 3 variations" }).click();
  await eventually(async () => (await chat.locator(".chat-msg.is-user").last().textContent())?.includes("Make 3 distinct variations of Claude Code frame side by side so I can pick one") === true, "the variations chip sends “Make 3 distinct variations of <name> side by side…”");
  await idle();
  await eventually(() => named() === 2, "…and the turn runs");

  // Images: picked with the button, checked, shown as removable thumbnails, sent to Claude Code.
  const png = (w: number, h: number) => page.evaluate(async ([w, h]) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d")!;
    g.fillStyle = "#7c3aed";
    g.fillRect(0, 0, w, h);
    g.fillStyle = "#fbbf24";
    g.fillRect(w / 4, h / 4, w / 2, h / 2);
    return c.toDataURL("image/png").split(",")[1];
  }, [w, h] as const).then((b64) => Buffer.from(b64, "base64"));
  const picker = chat.locator(".chat-input input[type=file]");
  await picker.setInputFiles([
    { name: "big.png", mimeType: "image/png", buffer: await png(3200, 2000) },
    { name: "small.png", mimeType: "image/png", buffer: await png(300, 200) },
    { name: "anim.gif", mimeType: "image/gif", buffer: Buffer.from("GIF89a") },
  ]);
  await eventually(async () => (await chat.locator(".chat-attachment").count()) === 2, "two images attach as thumbnails");
  check(/anim\.gif.*PNG, JPEG or WebP/.test((await chat.locator(".chat-attach-error").textContent()) ?? ""), "a GIF is refused with a clear message");
  await chat.getByRole("button", { name: "Remove image 2" }).click();
  check((await chat.locator(".chat-attachment").count()) === 1, "a thumbnail can be removed");
  await picker.setInputFiles([{ name: "small.png", mimeType: "image/png", buffer: await png(300, 200) }]);
  await eventually(async () => (await chat.locator(".chat-attachment").count()) === 2, "…and added again");
  await chat.locator(".chat-input").screenshot({ path: join(out, "claude-code-composer-images.png") });
  // Paste works too (up to four per message).
  await chat.getByLabel("Message").focus();
  await page.evaluate(async () => {
    const c = Object.assign(document.createElement("canvas"), { width: 40, height: 30 });
    c.getContext("2d")!.fillRect(0, 0, 20, 15);
    const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), "image/png"));
    const data = new DataTransfer();
    for (let i = 0; i < 3; i++) data.items.add(new File([blob], `pasted-${i}.png`, { type: "image/png" }));
    document.querySelector<HTMLTextAreaElement>(".chat-input textarea")!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await eventually(async () => (await chat.locator(".chat-attachment").count()) === 4, "pasting images attaches them, up to four");
  check(/Up to 4 images/.test((await chat.locator(".chat-attach-error").textContent()) ?? ""), "…and says so past four");
  await chat.getByRole("button", { name: "Remove image 4" }).click();
  await chat.getByRole("button", { name: "Remove image 3" }).click();
  await chat.getByLabel("Message").fill("Use these as reference");
  await chat.getByLabel("Message").press("Enter");
  await eventually(async () => /Got 2 images/.test((await lastReply().textContent()) ?? ""), "Claude Code gets both images (stream-json image blocks)");
  check((await chat.locator(".chat-msg.is-user").last().locator("img").count()) === 2 && (await chat.locator(".chat-attachment").count()) === 0, "the message shows its images as thumbnails; the composer is empty again");
  await idle();
  const stored = await page.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith("design-chats:"))?.[1] ?? "");
  check(stored.includes("data:image/webp") && stored.length < 60_000, `only small thumbnails are kept in the transcript (${stored.length} characters stored)`);
  check(!frames(a.dir).includes("data:image") && !existsSync(join(a.dir, "assets")), "attached images never go into the design folder");
  await chat.getByRole("button", { name: "Try again" }).click();
  await eventually(async () => /Got 2 images\. Trying again/.test((await lastReply().textContent()) ?? ""), "“Try again” resends the images too");
  await idle();

  // Past chats: "New chat" keeps this one; History lists, opens and deletes them.
  // An image and some text waiting in the message box don't carry over into the new chat.
  await picker.setInputFiles([{ name: "small.png", mimeType: "image/png", buffer: await png(300, 200) }]);
  await eventually(async () => (await chat.locator(".chat-attachment").count()) === 1, "(an image waiting to be sent)");
  await chat.getByLabel("Message").fill("half-written");
  await chat.getByRole("button", { name: "New chat" }).click();
  check((await chat.locator(".chat-msg").count()) === 0, "New chat starts an empty conversation");
  check((await chat.locator(".chat-attachment").count()) === 0 && (await chat.getByLabel("Message").inputValue()) === "", "…with an empty message box (no leftover images or text)");
  await chat.getByLabel("Message").fill("Second chat");
  await chat.getByLabel("Message").press("Enter");
  await idle();
  await chat.getByRole("button", { name: "Chat history" }).click();
  const rows = page.locator(".chat-history-row");
  await eventually(async () => (await rows.count()) === 2, "History lists both conversations");
  check(/^Second chat/.test((await rows.first().textContent()) ?? "") && /Current/.test((await rows.first().textContent()) ?? ""), "…newest first, named by the first message, the current one marked");
  check(/^Make a frame.*just now/.test((await rows.nth(1).textContent()) ?? ""), "…with when it was last used");
  await page.locator(".chat-history").screenshot({ path: join(out, "claude-code-history.png") });
  await rows.nth(1).getByRole("button", { name: /^Make a frame/ }).click();
  await eventually(async () => (await chat.locator(".chat-msg.is-user").first().textContent())?.includes("Make a frame") === true && (await chat.locator(".chat-msg.is-user").count()) === 3, "opening a past chat brings its transcript back");
  await chat.getByRole("button", { name: "Chat history" }).click();
  await rows.filter({ hasText: "Second chat" }).getByRole("button", { name: "Delete “Second chat”" }).click();
  await eventually(async () => (await rows.count()) === 1, "a past chat can be deleted");
  await page.keyboard.press("Escape");
  await page.reload();
  await page.waitForSelector(".status.is-on");
  await page.getByRole("button", { name: "AI chat" }).click();
  await eventually(async () => (await chat.locator(".chat-msg.is-user").count()) === 3, "the open conversation survives a reload");
  check((await chat.getByRole("button", { name: "Try again" }).count()) === 0, "after a reload, a reply whose images are gone isn't offered again (only thumbnails were kept)");

  await chat.getByLabel("Message").fill("LIMIT please");
  await chat.getByLabel("Message").press("Enter");
  await eventually(async () => /usage limit/i.test((await chat.locator(".chat-msg.is-error").last().textContent()) ?? ""), "hitting the plan's usage limit says so");
}
const before = named();
await undo.click();
await eventually(() => (real ? !/Claude Code frame/.test(frames(a.dir)) : named() === before - 1), "Undo AI removes the last turn's edits");

// ---------- signed out ----------
if (!real) {
  const b = await start("signed-out", String(Number(port) + 1), { FAKE_CLAUDE_SIGNED_OUT: "1" });
  const p2 = await open(b.url);
  const card = p2.locator(".chat-setup");
  check((await card.getByRole("button", { name: "Use Claude Code" }).count()) === 0, "signed out: no one-click button, the form instead");
  await card.getByLabel("Provider").selectOption("claude-code");
  await eventually(async () => /claude auth login/.test((await card.locator(".chat-setup-status").textContent()) ?? ""), "signed out: the card says to run claude auth login");
  check(await card.getByRole("button", { name: "Save" }).isDisabled(), "…and can't be saved until it's signed in");
  await p2.screenshot({ path: join(out, "claude-code-signed-out.png") });
}

check(errors.length === 0, `no page errors${errors.length ? `: ${errors[0]}` : ""}`);
console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
await finish(failures ? 1 : 0);
