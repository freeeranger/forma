/**
 * Accessibility audit of the editor chrome with axe-core, in light and dark,
 * across its panels, menus and dialogs (design content on the canvas is the
 * user's and is left out). Fresh design, running server:
 *   npx tsx packages/server/scripts/a11y.ts <port> <design-dir> <out-dir>
 * Fails on serious or critical violations; lists everything it finds.
 */
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { chromium, type Page } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const [port = "7777"] = process.argv.slice(2);
const base = `http://localhost:${port}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

const mcp = new Client({ name: "a11y", version: "0" });
await mcp.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
const tool = (name: string, args = {}) => mcp.callTool({ name, arguments: args });
const drawn = await tool("draw", {
  html: `<div data-name="Home" style="width: 600px"><section data-name="Hero" style="display: flex; flex-direction: column; gap: 12px; padding: 32px">
    <h1 data-name="Title" style="margin: 0">Hello</h1><a data-name="Link" href="https://example.com/">Link</a>
    <img data-name="Photo" alt="" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" style="width: 80px; height: 60px"></section></div>`,
  look: false,
});
if (drawn.isError) throw new Error(`draw failed: ${JSON.stringify(drawn.content)}`);
// A component set with properties and an instance of it, for the component panels.
const text = (r: Awaited<ReturnType<typeof tool>>) => (r.content as { text?: string }[]).map((c) => c.text ?? "").join("\n");
const kit = text(await tool("draw", {
  html: `<div data-name="Kit" style="width: 400px; display: flex; gap: 8px; padding: 16px"><button data-name="Small"><span data-name="Label">Go</span></button>` +
    `<button data-name="Large" style="padding: 12px"><span data-name="Label">Go</span></button><div data-name="Slot"></div></div>`,
  x: 0, y: 700, look: false,
}));
const kitIds = Object.fromEntries([...text(await tool("outline", { id: /"Kit" #(\w+)/.exec(kit)![1] })).matchAll(/"(\w+)" #(\w+)/g)].map((m) => [m[1], m[2]]));
const set = /Component set "Button" #(\w+)/.exec(text(await tool("make_component", { name: "Button", variants: { [kitIds.Small]: "Size=Small", [kitIds.Large]: "Size=Large" } })))![1];
await tool("edit", { changes: [{ id: kitIds.Label, bind: { text: "Label" } }], look: false });
await tool("draw", { html: `<div data-instance="${set}"></div>`, parent: kitIds.Slot, look: false, done: true });

type Violation = { id: string; impact: string | null; help: string; nodes: { target: string[] }[] };
const found = new Map<string, { v: Violation; states: Set<string> }>();

async function audit(page: Page, state: string) {
  await sleep(250);
  const result = await page.evaluate(async (src) => {
    if (!(window as unknown as { axe?: unknown }).axe) new Function(src)();
    const axe = (window as unknown as { axe: { run: (ctx: unknown, opts: unknown) => Promise<{ violations: Violation[] }> } }).axe;
    // Base UI's focus guards (invisible spans beside a menu's trigger that keep the tab order around portaled popups) are
    // focusable and aria-hidden by design; axe's aria-hidden-focus flags them.
    return axe.run({ exclude: [[".frame-host"], [".world"], ["[data-base-ui-focus-guard]"]] }, { resultTypes: ["violations"] });
  }, axeSource);
  for (const v of result.violations) {
    const key = `${v.id}|${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")}`;
    const entry = found.get(key) ?? { v, states: new Set<string>() };
    entry.states.add(state);
    found.set(key, entry);
  }
}

const browser = await chromium.launch();
for (const scheme of ["light", "dark"] as const) {
  // bypassCSP: axe is injected with new Function, which the editor's CSP rightly forbids.
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 }, colorScheme: scheme, bypassCSP: true });
  const page = await ctx.newPage();
  await page.goto(base);
  await page.waitForSelector(".status.is-on");
  await sleep(500);
  const s = (name: string) => `${scheme}: ${name}`;
  const esc = () => page.keyboard.press("Escape");

  await audit(page, s("nothing selected"));
  await page.locator(".layer-row", { hasText: "Title" }).first().click().catch(async () => {
    await page.locator(".layer-row", { hasText: "Home" }).first().click();
  });
  await audit(page, s("layer selected"));
  await page.locator(".layer-row", { hasText: "Home" }).first().click();
  await audit(page, s("frame selected"));
  for (const tab of ["Prototype", "Code", "Design"]) {
    await page.getByRole("tab", { name: tab }).click();
    await audit(page, s(`${tab} tab`));
  }
  for (const tab of ["Assets", "Variables", "Layers"]) {
    await page.getByRole("tab", { name: tab }).click();
    await audit(page, s(`${tab} tab`));
  }
  // Components: a set, one of its variants, an instance with variant and property fields; Assets with the set open.
  await page.getByRole("tab", { name: "Assets" }).click();
  await page.getByRole("button", { name: "Show Button variants" }).click();
  await audit(page, s("assets with a component set"));
  await page.locator(".asset-row", { hasText: /^Button/ }).locator("xpath=..").getByRole("button", { name: "Main" }).click();
  await audit(page, s("component set selected"));
  await page.locator(".prop-section li").getByRole("button", { name: /Size=Small/ }).click();
  await audit(page, s("variant selected"));
  await page.getByRole("button", { name: "Select instances" }).click();
  await audit(page, s("instance selected"));
  await page.getByRole("tab", { name: "Layers" }).click();
  await page.getByRole("button", { name: "Main menu" }).click();
  await audit(page, s("main menu"));
  await esc();
  await page.getByRole("button", { name: /^Zoom/ }).click();
  await audit(page, s("zoom menu"));
  await esc();
  const vp = (await page.locator(".viewport").boundingBox())!;
  await page.mouse.click(vp.x + vp.width - 30, vp.y + vp.height - 30, { button: "right" });
  await audit(page, s("canvas menu"));
  await esc();
  for (const [key, name] of [["?", "shortcuts"], ["Control+k", "quick actions"]] as const) {
    await page.locator(".viewport").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press(key);
    await audit(page, s(name));
    await esc();
  }
  for (const item of ["Version history…", "Settings…", "Import web page or Figma…"]) {
    await page.getByRole("button", { name: "Main menu" }).click();
    await page.getByRole("menuitem", { name: item }).click();
    await audit(page, s(item));
    await esc();
  }
  await page.getByRole("button", { name: /^Comments/ }).click();
  await audit(page, s("comments"));
  await page.getByRole("button", { name: /^Comments/ }).click();
  if (await page.getByRole("button", { name: "AI chat" }).count()) {
    await page.getByRole("button", { name: "AI chat" }).click();
    const chat = page.locator(".chat-panel");
    await chat.locator(".chat-setup, .chat-input").first().waitFor();
    await sleep(400); // the empty state fades in
    await audit(page, s("chat"));
    // With the (fake) Claude Code set up: images in the message box, a reply with its steps and follow-ups, past chats.
    if (await chat.getByRole("button", { name: "Use Claude Code" }).count()) await chat.getByRole("button", { name: "Use Claude Code" }).click();
    if (await chat.getByLabel("Message").count()) {
      const dot = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
      await chat.locator(".chat-input input[type=file]").setInputFiles([{ name: "a.png", mimeType: "image/png", buffer: dot }, { name: "b.gif", mimeType: "image/gif", buffer: dot }]);
      await chat.locator(".chat-attachment").first().waitFor();
      await audit(page, s("chat with an image attached"));
      await chat.getByLabel("Message").fill("Make a frame");
      await chat.getByLabel("Message").press("Enter");
      await chat.locator(".chat-followups").waitFor({ timeout: 15_000 });
      await sleep(5000); // the canvas highlight of the AI's edit fades out (axe reads a half-faded tag as low contrast)
      await audit(page, s("chat reply with follow-ups"));
      await chat.getByRole("button", { name: "Chat history" }).click();
      await page.locator(".chat-history").waitFor();
      await audit(page, s("chat history"));
      await esc();
    }
    await page.getByRole("button", { name: "AI chat" }).click();
  }
  await page.getByRole("button", { name: "Preview" }).click();
  await audit(page, s("preview"));
  await esc();
  await ctx.close();
}
await browser.close();
await mcp.close();

let serious = 0;
for (const { v, states } of found.values()) {
  const bad = v.impact === "serious" || v.impact === "critical";
  if (bad) serious++;
  console.log(`${bad ? "✘" : "·"} [${v.impact}] ${v.id}: ${v.help}`);
  console.log(`    ${v.nodes.slice(0, 4).map((n) => n.target.join(" ")).join("\n    ")}`);
  console.log(`    in: ${[...states].slice(0, 4).join("; ")}${states.size > 4 ? ` (+${states.size - 4})` : ""}`);
}
console.log(found.size ? `\n${found.size} issue(s), ${serious} serious or critical` : "no accessibility violations found");
process.exit(serious ? 1 : 0);
