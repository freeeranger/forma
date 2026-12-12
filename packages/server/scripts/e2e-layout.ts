/**
 * Workspace layout and Follow AI, in local mode on a fresh design:
 *   npx tsx packages/server/scripts/e2e-layout.ts <port> <design-dir> <out-dir>
 * The properties panel and the AI chat stay open together; when the canvas gets
 * tight the left panel collapses to a rail (whose tabs open as flyouts) and comes
 * back when there's room; Mod+L opens the chat at its message box. Follow AI (on by
 * default) moves the view to what agents change (other pages too), pauses while you
 * move the view, never touches the selection, and is remembered. Right-click offers
 * "Ask AI", and the Design tab shows the design brief when nothing is selected.
 */
import { join } from "node:path";
import { clipboardPermissions, engine, isChromium } from "./browser";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const [port = "7777", , out = "."] = process.argv.slice(2);
const base = `http://localhost:${port}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? "✔" : "✘"} ${what}`);
  if (!ok) failures++;
};
async function eventually(pred: () => boolean | Promise<boolean>, what: string, ms = 5000) {
  for (let t = 0; t < ms; t += 100) {
    if (await pred()) return check(true, what);
    await sleep(100);
  }
  check(false, what);
}

const mcp = new Client({ name: "claude-code", version: "1" });
await mcp.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
const call = async (name: string, args: Record<string, unknown>) =>
  ((await mcp.callTool({ name, arguments: args })) as { content: { text?: string }[] }).content.map((c) => c.text ?? "").join("\n");
await call("draw", { look: false, done: true, x: 0, y: 0, html: `<div data-name="Home" style="width: 800px; height: 600px; background: #fef3c7"><p data-name="Hello">Hello</p></div>` });

const browser = await engine.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto(base);
await page.waitForSelector(".status.is-on");
await sleep(600);
process.on("uncaughtException", async (e) => {
  console.error(e);
  await page.screenshot({ path: join(out, "layout-failure.png") }).catch(() => {});
  process.exit(1);
});

const rail = page.getByRole("navigation", { name: "Pages and layers" });
const props = page.getByRole("tab", { name: "Design" });
const canvasWidth = async () => (await page.locator(".viewport").boundingBox())!.width;

// ---------- chat and properties together; the left panel makes room ----------
check(await page.locator(".layer-row").first().isVisible() && (await rail.count()) === 0, "at 1280px the full left panel shows");
await page.keyboard.press("Control+l");
// A fresh design: the chat asks to be set up first, so focus goes to its setup card.
await eventually(() => page.evaluate(() => !!document.activeElement?.closest(".chat-setup")), "Mod+L opens the chat and focuses it (here: its setup card)");
await eventually(async () => (await rail.count()) === 1, "opening the chat collapses the left panel to a rail");
check(await props.isVisible(), "…and the properties panel stays open next to the chat");
check((await canvasWidth()) >= 540, `…and the canvas keeps room (${Math.round(await canvasWidth())}px)`);
await page.screenshot({ path: join(out, "layout-chat-and-properties.png") });

// ---------- the rail's flyouts ----------
await rail.getByRole("button", { name: "Layers" }).click();
const flyout = page.getByRole("region", { name: "Layers" });
await eventually(async () => (await flyout.locator(".layer-row", { hasText: "Hello" }).count()) === 1, "a rail button opens its tab as a flyout");
await flyout.locator(".layer-row", { hasText: "Hello" }).click();
await eventually(async () => (await page.locator(".layer-row.is-selected", { hasText: "Hello" }).count()) === 1, "layers can be selected from the flyout");
await page.screenshot({ path: join(out, "layout-rail-flyout.png") });
await page.keyboard.press("Escape");
await eventually(async () => (await flyout.count()) === 0, "Escape closes the flyout");
check(await rail.getByRole("button", { name: "Layers" }).evaluate((el) => el === document.activeElement), "…and focus goes back to the rail button");

// ---------- room comes back ----------
await page.getByRole("button", { name: "Close chat" }).click();
await eventually(async () => (await rail.count()) === 0 && (await page.locator(".layer-row").first().isVisible()), "closing the chat brings the full left panel back");
await page.setViewportSize({ width: 1600, height: 900 });
await page.keyboard.press("Control+l");
await sleep(400);
check((await rail.count()) === 0, "on a wide window, left panel, canvas, properties and chat all fit");
await page.setViewportSize({ width: 1280, height: 800 });
await eventually(async () => (await rail.count()) === 1, "narrowing the window collapses it again");

// ---------- Follow AI ----------
const camera = () => page.evaluate(() => (document.querySelector(".world") as HTMLElement).style.transform);
// A frame is in view when its name label is inside the canvas viewport.
const inView = (name: string) =>
  page.evaluate((n) => {
    const label = [...document.querySelectorAll<HTMLElement>(".frame-label")].find((l) => l.textContent?.trim() === n);
    const vp = document.querySelector(".viewport")!.getBoundingClientRect();
    const r = label?.getBoundingClientRect();
    return !!r && r.left >= vp.left && r.right <= vp.right && r.top >= vp.top && r.bottom <= vp.bottom;
  }, name);
const follow = page.getByRole("button", { name: "Follow AI" });
check((await follow.getAttribute("aria-pressed")) === "true", "Follow AI is on by default");
await follow.click();
check((await follow.getAttribute("aria-pressed")) === "false", "the chat header toggles it");
let before = await camera();
await call("draw", { look: false, x: 9000, y: 6000, context: "Off-screen work", html: `<div data-name="Far away" style="width: 400px; height: 300px; background: #dbeafe"></div>` });
await sleep(900);
check((await camera()) === before && !(await inView("Far away")), "with Follow AI off, agent edits elsewhere don't move the view");

await follow.click();
check((await follow.getAttribute("aria-pressed")) === "true", "…and back on");
await call("draw", { look: false, x: 14000, y: -3000, context: "Off-screen work", html: `<div data-name="Further" style="width: 400px; height: 300px; background: #dcfce7"></div>` });
await eventually(() => inView("Further"), "with Follow AI on, the view glides to what the agent drew");
check((await page.locator(".layer-header input").first().inputValue()) === "Hello", "…without changing the selection");
await eventually(async () => (await page.locator(".follow-indicator").count()) === 1, "the canvas shows it's following the AI");
await page.screenshot({ path: join(out, "layout-following.png") });

// Moving the view yourself pauses following for a few seconds.
await page.mouse.move(500, 400);
await page.mouse.wheel(0, 400);
await sleep(900); // the wheel glide settles
await eventually(async () => /paused/.test((await page.locator(".follow-indicator").textContent()) ?? ""), "moving the view yourself pauses following");
before = await camera();
await call("draw", { look: false, x: -9000, y: 9000, context: "Off-screen work", html: `<div data-name="Paused one" style="width: 400px; height: 300px; background: #fee2e2"></div>` });
await sleep(800);
check((await camera()) === before, "…so agent edits don't pull the view away meanwhile");
await sleep(4000);
await call("edit", { context: "Off-screen work", changes: [{ id: /"Paused one" #(\w+)/.exec(await call("search", { query: "Paused one" }))?.[1] ?? "", style: { background: "#fecaca" } }], look: false });
await eventually(() => inView("Paused one"), "…and it resumes after a moment");

// Other pages: follow switches to the page the agent works on.
const created = await call("edit_pages", { create: ["Second"] });
const second = /Created "Second" #(\w+)/.exec(created)![1];
await call("draw", { look: false, page: second, context: "Off-screen work", html: `<div data-name="On page two" style="width: 300px; height: 200px; background: #ede9fe"></div>` });
await eventually(async () => (await page.locator(".frame-label", { hasText: "On page two" }).count()) === 1, "following switches to the page the agent is drawing on");

await page.getByRole("button", { name: "Stop", exact: true }).click();
check((await follow.getAttribute("aria-pressed")) === "false", "Stop on the canvas indicator turns Follow AI off");
await page.reload();
await page.waitForSelector(".status.is-on");
await page.keyboard.press("Control+l");
await eventually(async () => (await page.getByRole("button", { name: "Follow AI" }).getAttribute("aria-pressed")) === "false", "turning it off is remembered after a reload");
await call("finish", { summary: "Done" });
await eventually(async () => (await page.locator(".follow-indicator").count()) === 0, "the indicator goes away when the agent is done");

// Ask AI from the canvas, and the brief where nothing is selected.
await page.keyboard.press("Escape");
await page.mouse.click(400, 700);
await page.keyboard.press("Escape");
await eventually(async () => (await page.locator(".brief-section").count()) === 1, "with nothing selected, the Design tab shows the design brief");
const host = (await page.locator(".frame-host").first().boundingBox())!;
await page.mouse.click(host.x + host.width / 2, host.y + host.height / 2);
await eventually(async () => await page.locator(".ask-ai").isVisible(), "a selection gets an Ask AI button on the canvas");
await page.locator(".ask-ai").click();
await eventually(() => page.evaluate(() => !!document.activeElement?.closest(".chat-panel")), "…which goes to the chat's message box");
await page.mouse.click(host.x + host.width / 2, host.y + host.height / 2, { button: "right" });
await eventually(async () => (await page.getByRole("menuitem", { name: /^Ask AI about this/ }).count()) === 1, "right-clicking a layer offers Ask AI first");
await page.getByRole("menuitem", { name: /^Ask AI about this/ }).click();
await eventually(() => page.evaluate(() => !!document.activeElement?.closest(".chat-panel")), "…which takes you to the chat");

check(errors.length === 0, `no page errors${errors.length ? `: ${errors[0]}` : ""}`);
await browser.close();
await mcp.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
