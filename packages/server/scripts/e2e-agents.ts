/**
 * How agents and people work together, end to end, in local mode on a fresh design:
 *   npx tsx packages/server/scripts/e2e-agents.ts <port> <design-dir> <out-dir>
 * (Run the server with DESIGN_CONFIG_DIR set: report_gap writes there.)
 * An MCP agent's task shows in the editor while it works and ends with done;
 * a task's edits are one "Undo AI" step; show brings layers into view; the
 * brief round-trips between agent, editor and design.md; token modes and
 * themes; search, inspect and duplicate; prompts; gap reports.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const [port = "7777", dir = "", out = "."] = process.argv.slice(2);
const base = `http://localhost:${port}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? "✔" : "✘"} ${what}`);
  if (!ok) failures++;
};
async function eventually(pred: () => boolean | Promise<boolean>, what: string, ms = 6000) {
  for (let t = 0; t < ms; t += 120) {
    if (await pred()) return check(true, what);
    await sleep(120);
  }
  check(false, what);
}
const read = (rel: string) => (existsSync(join(dir, rel)) ? readFileSync(join(dir, rel), "utf8") : "");

const mcp = new Client({ name: "claude-code", version: "1" }); // named like Claude Code: the editor shows "Claude Code"
await mcp.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { "user-agent": "claude-code/9 (e2e)" } } }));
type Out = { text: string; images: number; isError: boolean };
const call = async (name: string, args: Record<string, unknown> = {}): Promise<Out> => {
  const r = (await mcp.callTool({ name, arguments: args })) as { content: { type: string; text?: string }[]; isError?: boolean };
  return { text: r.content.map((c) => c.text ?? "").join("\n"), images: r.content.filter((c) => c.type === "image").length, isError: !!r.isError };
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto(base);
await page.waitForSelector(".status.is-on");
await sleep(500);
process.on("uncaughtException", async (e) => {
  console.error(e);
  await page.screenshot({ path: join(out, "agents-failure.png") }).catch(() => {});
  process.exit(1);
});

// ---------- a task: status while working, one undo step, done ----------
const TASK = "Design a pricing page for a note-taking app";
const drawn = await call("draw", {
  context: TASK,
  html: `<div data-name="Pricing" style="width: 1200px; padding: 64px; display: flex; flex-direction: column; gap: 32px; font-family: 'DM Sans', sans-serif">
    <h1 data-name="Title" style="font-size: 48px">Simple pricing</h1>
    <div data-name="Plans" style="display: flex; gap: 24px">
      <div data-name="Plan" style="flex: 1; padding: 32px; border: 1px solid #e5e7eb; border-radius: 16px"><h2 style="font-size: 24px">Free</h2><p>For trying it out</p><span data-icon="lucide:check" style="width: 20px; color: #16a34a"></span></div>
    </div>
  </div>`,
});
check(!drawn.isError && drawn.images >= 1, "draw answers with a picture");
check(/Drew 1 frame: "Pricing" #\w+/.test(drawn.text) && /Plan #\w+/.test(drawn.text), "…and the ids of named layers");
check(/Imported the font "DM Sans"/.test(drawn.text), "a Google font used by name is imported automatically");
const frame = /"Pricing" #(\w+)/.exec(drawn.text)![1];
const plan = /Plan #(\w+)/.exec(drawn.text)![1];
const title = /Title #(\w+)/.exec(drawn.text)![1];
const status = page.locator(".agent-status");
await eventually(async () => (await status.textContent())?.includes(TASK) ?? false, "the editor shows what the agent is working on");
await page.screenshot({ path: join(out, "agents-status.png") });

const edited = await call("edit", {
  context: TASK,
  changes: [
    { id: plan, style: { background: "#f5f3ff", "border-color": "#7c3aed" } },
    { id: title, text: "Pricing that grows with you" },
  ],
});
check(/Changed 2 layers/.test(edited.text) && edited.images >= 1, "edit changes several layers in one call and answers with a picture");
await call("duplicate", { context: TASK, ids: [plan], count: 2 });
await call("edit", { context: TASK, changes: [{ id: title, style: { "letter-spacing": "-0.02em" } }], done: true, look: false });
await eventually(async () => (await status.count()) === 0, "done: the status goes away");
await eventually(async () => /^Undo Claude Code: Design a pricing page/.test((await page.locator(".agent-undo button").first().evaluate((el) => el.getAttribute("title") ?? el.getAttribute("data-tip"))) ?? ""),
  "the task is one undo step, labeled with its context");
await page.locator(".agent-undo button").first().click();
await eventually(() => !/Pricing that grows/.test(JSON.stringify(read("design.json")) + readFramesText()), "one Undo AI undoes the whole task (edits and duplicates)");
await page.getByRole("button", { name: "Redo AI change" }).click();
await eventually(() => /Pricing that grows/.test(readFramesText()), "…and Redo brings it back");

function readFramesText() {
  const meta = JSON.parse(read("design.json") || "{\"frames\":[]}") as { frames: { file: string }[] };
  return meta.frames.map((f) => read(f.file)).join("\n");
}
check(/<svg[^>]*data-name="check"/.test(readFramesText()), "data-icon became an inline SVG icon");
check((readFramesText().match(/data-name="Plan"/g) ?? []).length === 3, "duplicate count: 2 made two copies");

// ---------- reading tools ----------
const outline = await call("outline");
check(/frame "Pricing" #\w+ 1200×\d+ \(grows\)/.test(outline.text) && /h1 "Title" #\w+ \d+×\d+/.test(outline.text), "outline shows real sizes");
check(/The person is viewing page "Page 1"/.test(outline.text), "outline says what the person is viewing");
const found = await call("search", { query: "free" });
check(/text "h2" #\w+ <h2>.*“Free”/.test(found.text), "search finds layers by their text");
const byColor = await call("search", { style: { property: "border", value: "#7C3AED" } });
check(/3 matches/.test(byColor.text), "search by style value matches colors in any spelling");
await call("draw", { parent: plan, context: "Check the review", html: `<p data-name="Tiny" style="font-size: 9px; color: #ddd">Fine print</p>`, look: false });
const insp = await call("inspect", { id: frame });
check(/contrast/.test(insp.text) && /text is 9px/.test(insp.text), "inspect finds contrast and tiny text problems");
check(/Fonts: DM Sans/.test(insp.text), "inspect lists the fonts in use");
const tiny = /"Tiny" #(\w+)/.exec((await call("search", { query: "fine print" })).text)![1];
const fixed = await call("edit", { context: "Check the review", changes: [{ id: tiny, style: { "font-size": "13px", color: "#6b7280" } }], done: true });
check(!/text is 9px/.test(fixed.text) && !fixed.isError, "after the fix the review no longer reports it");

// ---------- show ----------
const p2 = /Created "Archive" #(\w+)/.exec((await call("edit_pages", { create: ["Archive"] })).text)![1];
const other = /Drew 1 frame: "Old" #(\w+)/.exec((await call("draw", { page: p2, html: `<div data-name="Old" style="width: 400px"><p data-name="Note">old</p></div>`, look: false })).text)![1];
await call("show", { ids: [other], note: "Here's the old version" });
await eventually(async () => (await page.locator(".page-row.is-current").textContent())?.includes("Archive") ?? false, "show switches the editor to the layer's page");
await eventually(async () => (await page.locator(".layer-row.is-selected").first().textContent())?.includes("Old") ?? false, "…and selects it");
await eventually(async () => /Here's the old version/.test((await page.locator(".toast").textContent().catch(() => "")) ?? ""), "…with the agent's note");
await page.locator(".page-btn", { hasText: "Page 1" }).click();

// ---------- brief ----------
await call("set_brief", { text: "# Notes app\nCalm, focused, lots of whitespace." });
await eventually(() => read("design.md").includes("Calm, focused"), "set_brief writes design.md");
await page.getByRole("button", { name: /main menu/i }).click();
await page.getByRole("menuitem", { name: "Design brief…" }).click();
const brief = page.getByRole("dialog", { name: "Design brief" });
await eventually(async () => (await brief.getByRole("textbox").inputValue()).includes("Calm, focused"), "the editor's brief dialog shows it");
await brief.getByRole("textbox").fill("# Notes app\nCalm, focused. Accent: violet.");
await brief.getByRole("button", { name: "Save" }).click();
await eventually(async () => (await call("brief")).text.includes("Accent: violet"), "a brief edited in the editor is what agents read");
check(/Design brief: 2 lines/.test((await call("outline")).text), "outline mentions the brief");

// ---------- token modes and themes ----------
await call("set_tokens", { set: [{ name: "--surface", value: "#ffffff" }, { name: "--surface", value: "#0b0b0f", mode: "dark" }], look: false });
await call("edit", { changes: [{ id: frame, style: { background: "var(--surface)" }, theme: "dark" }], look: false, done: true });
check(/--surface: #ffffff · dark: #0b0b0f/.test((await call("tokens")).text), "tokens lists values per mode");
await eventually(async () => (await page.evaluate((id) => {
  const host = [...document.querySelectorAll<HTMLElement>(".frame-host")].find((h) => h.shadowRoot?.querySelector(`[data-id="${id}"]`));
  const el = host?.shadowRoot?.querySelector<HTMLElement>(`[data-id="${id}"]`);
  return el ? getComputedStyle(el).backgroundColor : "";
}, frame)) === "rgb(11, 11, 15)", "a frame with theme dark uses the dark values on the canvas");
await page.getByRole("tab", { name: "Variables" }).click();
await eventually(async () => (await page.getByLabel("Mode", { exact: true }).count()) === 1, "the Variables panel offers the modes");
await page.getByLabel("Mode", { exact: true }).selectOption("dark");
await page.screenshot({ path: join(out, "agents-modes.png") });
await page.getByRole("tab", { name: "Layers" }).click();

// ---------- prompts, guide, gaps, finish ----------
const prompts = await mcp.listPrompts();
check(["design_screen", "review", "responsive"].every((n) => prompts.prompts.some((p) => p.name === n)), "MCP prompts are offered (design_screen, review, responsive)");
check(/Typography/.test((await call("guide", { topic: "typography" })).text), "guide topics are readable");
await call("report_gap", { need: "e2e: I needed a blur filter tool" });
const gaps = join(process.env.DESIGN_CONFIG_DIR ?? "", "agent-gaps.log");
await eventually(() => existsSync(gaps) && readFileSync(gaps, "utf8").includes("blur filter"), "report_gap records the gap in agent-gaps.log");
await call("edit", { context: "Last touch", changes: [{ id: title, style: { color: "#111827" } }], look: false });
await eventually(async () => (await status.textContent())?.includes("Last touch") ?? false, "a new task shows again");
await call("finish", { summary: "Polished the pricing page" });
await eventually(async () => (await status.count()) === 0 && /Polished the pricing page/.test((await page.locator(".toast").textContent().catch(() => "")) ?? ""), "finish ends it and tells the person");

check(errors.length === 0, `no page errors${errors.length ? `: ${errors[0]}` : ""}`);
await browser.close();
await mcp.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
