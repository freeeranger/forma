/**
 * Workspace layout, in local mode on a fresh design:
 *   npx tsx packages/server/scripts/e2e-layout.ts <port> <design-dir> <out-dir>
 * The properties panel and the AI chat stay open together; when the canvas gets
 * tight the left panel collapses to a rail (whose tabs open as flyouts) and comes
 * back when there's room; Mod+L opens the chat at its message box.
 */
import { join } from "node:path";
import { chromium } from "playwright";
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

const browser = await chromium.launch();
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

check(errors.length === 0, `no page errors${errors.length ? `: ${errors[0]}` : ""}`);
await browser.close();
await mcp.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
