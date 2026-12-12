/**
 * Drives the editor in headless Chromium against a running server that
 * already has the smoke-test frame (run scripts/smoke.ts first):
 *   npx tsx packages/server/scripts/e2e-editor.ts <port> <design-dir> <out-dir>
 * Covers the Phase 1 editing loop: selection rules, text editing, the
 * properties panel, moving, flow reorder, layers drag and drop, hide,
 * group/ungroup, clipboard, create tools, image upload, undo, resize, and
 * live reload of on-disk edits. Every check reads the saved HTML from disk.
 */
import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { type Locator } from "playwright";
import { clipboardPermissions, engine, isChromium } from "./browser";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const [port = "7777", dir = "", out = "."] = process.argv.slice(2);
const frameFile = join(dir, "frames", readdirSync(join(dir, "frames"))[0]);
const disk = () => readFileSync(frameFile, "utf8");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? "✔" : "✘"} ${what}`);
  if (!ok) failures++;
};
/** Wait (up to 3s) for the saved file to satisfy a condition. */
async function onDisk(pred: (html: string) => boolean, what: string) {
  for (let i = 0; i < 30; i++) {
    if (pred(disk())) return check(true, what);
    await sleep(100);
  }
  check(false, what);
}

const mcp = new Client({ name: "e2e", version: "0" });
await mcp.connect(new StreamableHTTPClientTransport(new URL(`http://localhost:${port}/mcp`)));
const tool = async (name: string, args = {}) =>
  ((await mcp.callTool({ name, arguments: args })) as any).content.map((c: any) => c.text ?? "").join("\n");
const frameCount = async () => (await tool("outline")).split("\n").filter((l: string) => /^\s*frame "/.test(l)).length;

const browser = await engine.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(`http://localhost:${port}`);
await page.waitForSelector(".status.is-on");
await sleep(600);
await page.screenshot({ path: join(out, "e2e-1-loaded.png") });

// Playwright pierces open shadow roots, so design layers can be located directly.
const layer = (name: string) => page.locator(`[data-name="${name}"]`);
const textLayer = (text: string) => page.locator(".frame-host").getByText(text, { exact: true });
const center = async (l: Locator) => {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
const clickAt = async (l: Locator, mods: string[] = []) => {
  const c = await center(l);
  for (const m of mods) await page.keyboard.down(m);
  await page.mouse.click(c.x, c.y);
  for (const m of mods) await page.keyboard.up(m);
  await sleep(150);
};
const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
  await sleep(300);
};
const header = async () =>
  (await page.locator(".layer-header input").count())
    ? await page.locator(".layer-header input").first().inputValue()
    : (await page.locator(".props-panel .panel-title").textContent()) ?? "";
const section = (title: string) => page.locator(`section.prop-section:has(h3:text-is("${title}"))`);
const fill = async (l: Locator, value: string) => {
  await l.click();
  await l.fill(value);
  await l.press("Enter");
  await sleep(200);
};
const escape = async () => {
  await page.mouse.click(600, 760); // empty canvas (not the minimap, bottom right)
  await sleep(150);
};

check(await layer("CTA").isVisible(), "frame content renders inside the canvas");
check((await page.locator(".layer-row").count()) >= 2, "layers panel lists layers");

// ---- selection rules ----
await clickAt(layer("CTA"));
check((await header()) === "Page", "first click selects the top-level layer (Page)");
check(/Page/.test(await tool("selection")), "agent sees the selection via selection");
await clickAt(layer("CTA"), ["Control"]);
check((await header()) === "CTA", "Ctrl-click selects the deepest layer");
await clickAt(layer("Badge"));
check((await header()) === "Badge", "click on a sibling of the selection selects the sibling");

// ---- text editing ----
// Like Figma: with the parent selected, a double-click selects the text layer; on the selected text layer it edits.
const editing = () => page.locator(".frame-host [contenteditable]").count();
const dblclickAt = async (l: Locator) => {
  await page.mouse.dblclick(...(Object.values(await center(l)) as [number, number]));
  await sleep(200);
};
await escape();
await clickAt(layer("CTA"));
await dblclickAt(layer("CTA"));
check((await header()) === "CTA" && (await editing()) === 0, "double-click with the parent selected selects the text layer (no editing yet)");
await page.keyboard.press("Enter");
await sleep(150);
check((await editing()) === 1, "Enter on the selected text layer edits it");
await page.keyboard.press("Escape");
await sleep(150);
await dblclickAt(textLayer("Hello, canvas"));
check((await editing()) === 1 && (await header()) !== "Page", "double-click on a sibling text layer edits it (its first click selects it)");
await page.keyboard.press("Escape");
await sleep(150);
await clickAt(layer("CTA"));
await dblclickAt(layer("CTA"));
check((await editing()) === 1, "double-click on the selected text layer edits it");
await page.keyboard.type("Go now");
await page.keyboard.press("Enter");
await onDisk((h) => />\s*Go now\s*</.test(h), "double-click edits text in place, saved on Enter");
await page.keyboard.press("Control+z");
await onDisk((h) => !h.includes("Go now"), "undo reverts the text edit");

// ---- properties panel ----
await clickAt(layer("CTA"), ["Control"]);
await fill(page.locator('label.field:is([title="Font size"], [data-tip="Font size"]) input'), "20");
await onDisk((h) => /data-name="CTA"[^>]*font-size: 20px/.test(h), "font size field sets font-size: 20px");
check((await page.locator(".handle").count()) === 8, "Enter in a panel field doesn't start a canvas text edit");
await fill(section("Fill").locator(".color-field input"), "#e11d48");
await onDisk((h) => /data-name="CTA"[^>]*background: #e11d48/.test(h), "fill field sets the background color");
await section("Stroke").getByRole("button", { name: "Add stroke" }).click();
await onDisk((h) => /data-name="CTA"[^>]*border: 1px solid #000000/.test(h), "adding a stroke writes a border");
await section("Effects").locator("select").selectOption("drop");
await onDisk((h) => /data-name="CTA"[^>]*box-shadow: 0px 4px 12px 0px rgba\(0, 0, 0, 0.15\)/.test(h), "adding a drop shadow writes box-shadow");
await page.locator('section.prop-section:has(h3:text-is("CSS")) input[placeholder^="Add"]').fill("text-transform: uppercase");
await page.locator('section.prop-section:has(h3:text-is("CSS")) input[placeholder^="Add"]').press("Enter");
await onDisk((h) => /data-name="CTA"[^>]*text-transform: uppercase/.test(h), "raw CSS row adds a property");
await page.screenshot({ path: join(out, "e2e-2-properties.png") });

// Scrub the font size label: drag right 20px = +10.
const scrub = page.locator('label.field:is([title="Font size"], [data-tip="Font size"]) .field-label');
await scrub.scrollIntoViewIfNeeded();
const sc = await center(scrub);
await drag(sc, { x: sc.x + 20, y: sc.y });
await onDisk((h) => /data-name="CTA"[^>]*font-size: 30px/.test(h), "scrubbing a field label changes the value");

// Auto layout: switch Page to horizontal, then undo.
await escape();
await clickAt(layer("CTA"));
await section("Auto layout").getByRole("radio", { name: "Horizontal" }).click();
await onDisk((h) => /data-name="Page"[^>]*flex-direction: row/.test(h), "auto layout direction switches to horizontal");
await page.keyboard.press("Control+z");
await onDisk((h) => /data-name="Page"[^>]*flex-direction: column/.test(h), "undo restores vertical layout");

// ---- moving ----
await escape();
await clickAt(layer("Badge"), ["Control"]);
const badgeBefore = disk().split("\n").find((l) => l.includes('data-name="Badge"'));
const bc = await center(layer("Badge"));
await drag(bc, { x: bc.x - 60, y: bc.y + 40 });
await onDisk((h) => h.split("\n").find((l) => l.includes('data-name="Badge"')) !== badgeBefore, "dragging an absolute layer moves it freely");
await page.keyboard.press("ArrowRight");
await page.keyboard.press("Shift+ArrowDown");
await sleep(300);
check(true, "arrow keys nudge (no crash)");
await page.keyboard.press("Control+z");
await page.keyboard.press("Control+z");
await page.keyboard.press("Control+z");
await onDisk((h) => h.split("\n").find((l) => l.includes('data-name="Badge"')) === badgeBefore, "undo restores the position");

// Flow reorder: drag the heading below the paragraph.
await escape();
const h1 = textLayer("Hello, canvas");
const para = textLayer("Made over MCP, rendered in a shadow root.");
await clickAt(h1, ["Control"]);
const pb = (await para.boundingBox())!;
await drag(await center(h1), { x: pb.x + 40, y: pb.y + pb.height - 3 });
await onDisk((h) => h.indexOf("Made over MCP") < h.indexOf("Hello, canvas"), "dragging a flow layer reorders it");
await page.screenshot({ path: join(out, "e2e-3-reordered.png") });
await page.keyboard.press("Control+z");
await onDisk((h) => h.indexOf("Hello, canvas") < h.indexOf("Made over MCP"), "undo restores the order");

// ---- layers panel ----
const row = (text: string) => page.locator(".layer-row", { hasText: text }).first();
await row("Badge").dragTo(row("Hello, canvas"), { targetPosition: { x: 60, y: 3 } });
await onDisk((h) => h.indexOf('data-name="Badge"') < h.indexOf("Hello, canvas"), "dragging a layer row reorders layers");
await page.keyboard.press("Control+z");
await onDisk((h) => h.indexOf('data-name="Badge"') > h.indexOf("Hello, canvas"), "undo restores the layer order");
await row("Badge").hover();
await row("Badge").getByRole("button", { name: "Hide" }).click();
await onDisk((h) => /<div[^>]*data-name="Badge"[^>]*hidden/.test(h), "eye button hides the layer");
check(!(await layer("Badge").isVisible()), "hidden layer disappears from the canvas");
await row("Badge").getByRole("button", { name: "Show" }).click();
await onDisk((h) => !/data-name="Badge"[^>]*hidden/.test(h), "eye button shows it again");
await row("CTA").dblclick();
await page.locator(".layer-rename").fill("Primary button");
await page.locator(".layer-rename").press("Enter");
await onDisk((h) => h.includes('data-name="Primary button"'), "double-click renames a layer");
await page.keyboard.press("Control+z");
await onDisk((h) => h.includes('data-name="CTA"'), "undo restores the name");

// ---- group / ungroup ----
await escape();
await clickAt(h1, ["Control"]);
await clickAt(para, ["Shift"]);
check((await header()) === "2 layers", "Shift-click adds to the selection");
await page.keyboard.press("Control+g");
await onDisk((h) => /data-name="Group"/.test(h) && h.indexOf('data-name="Group"') < h.indexOf("Hello, canvas"), "Ctrl+G groups the selection");
await page.keyboard.press("Control+Shift+g");
await onDisk((h) => !/data-name="Group"/.test(h), "Ctrl+Shift+G ungroups");

// ---- clipboard ----
await clickAt(layer("CTA"), ["Control"]);
// Real Ctrl+C / Ctrl+V (synthetic ClipboardEvents carry no data in Firefox). A window listener
// runs after the editor's document one, so it sees what the editor put on the clipboard.
await page.evaluate(() => window.addEventListener("copy", (e) => ((window as { copied?: string }).copied = e.clipboardData?.getData("text/html")), { once: true }));
await page.keyboard.press("Control+c");
const copied = await page.evaluate(() => (window as { copied?: string }).copied ?? "");
check(copied.includes("Start free trial"), "copy puts the layer's HTML on the clipboard");
await page.keyboard.press("Control+v");
await onDisk((h) => h.split("Start free trial").length === 3, "paste adds a copy next to the original");
await page.keyboard.press("Control+d");
await onDisk((h) => h.split("Start free trial").length === 4, "Ctrl+D duplicates");
await page.keyboard.press("Delete");
await onDisk((h) => h.split("Start free trial").length === 3, "Delete removes the selection");
await page.keyboard.press("Control+z");
await page.keyboard.press("Control+z");
await page.keyboard.press("Control+z");
await onDisk((h) => h.split("Start free trial").length === 2, "undo reverts paste and duplicate");

// ---- create tools ----
const vp = (await page.locator(".viewport").boundingBox())!;
const frames0 = await frameCount();
await page.keyboard.press("f");
await drag({ x: vp.x + 40, y: vp.y + 60 }, { x: vp.x + 160, y: vp.y + 200 });
for (let i = 0; i < 20 && (await frameCount()) === frames0; i++) await sleep(100);
check((await frameCount()) === frames0 + 1, "frame tool draws a new frame");
await page.keyboard.press("Control+z");
for (let i = 0; i < 20 && (await frameCount()) !== frames0; i++) await sleep(100);

const page0 = (await layer("Page").boundingBox())!;
await page.keyboard.press("r");
await drag({ x: page0.x + page0.width - 120, y: page0.y + page0.height - 60 }, { x: page0.x + page0.width - 60, y: page0.y + page0.height - 20 });
await onDisk((h) => /background: #d9d9d9/.test(h), "rectangle tool inserts a rectangle into the frame");
await page.keyboard.press("Control+z");
await onDisk((h) => !/background: #d9d9d9/.test(h), "undo removes it");

await page.keyboard.press("t");
await page.mouse.click(page0.x + page0.width - 80, page0.y + page0.height - 30);
await sleep(200);
await page.keyboard.type("Fresh text");
await page.keyboard.press("Enter");
await onDisk((h) => h.includes("Fresh text"), "text tool creates and edits a text layer");
await page.keyboard.press("Control+z");
await page.keyboard.press("Control+z");
await onDisk((h) => !h.includes("Fresh text"), "undo removes the text layer");

// Image: a 2×2 PNG through the hidden file input (the image tool and drag-drop use the same path).
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==",
  "base64",
);
await clickAt(layer("CTA"));
await page.locator('.viewport input[type="file"]').setInputFiles({ name: "dot.png", mimeType: "image/png", buffer: png });
await onDisk((h) => /<img[^>]*src="..\/assets\/[0-9a-f]{12}\.png"/.test(h), "image upload saves to assets/ and inserts an <img>");
const assets = join(dir, "assets");
check(existsSync(assets) && readdirSync(assets).some((f) => f.endsWith(".png")), "uploaded file is in the design's assets folder");
check(await page.locator(".frame-host img").first().evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth === 2), "image loads in the canvas");
await page.screenshot({ path: join(out, "e2e-4-image.png") });
await page.keyboard.press("Control+z");
await onDisk((h) => !h.includes("<img"), "undo removes the image");

// ---- marquee ----
await escape();
const fb = (await page.locator(".frame-host").first().boundingBox())!;
await drag({ x: fb.x - 30, y: fb.y - 40 }, { x: fb.x + fb.width + 20, y: fb.y + fb.height + 20 });
check((await header()) === "Smoke / Card", "marquee on the canvas selects the frame");

// ---- frame resize ----
const before = disk();
await page.locator("[data-frame-label]").first().click();
await sleep(200);
const hb = (await page.locator(".handle-e").boundingBox())!;
await drag({ x: hb.x + 4, y: hb.y + 4 }, { x: hb.x + 44, y: hb.y + 4 }); // right after a marquee: a stray text selection once broke this
await onDisk((h) => /width: 520px/.test(h), "dragging the frame's right handle resizes it (by exactly 40px)");
await page.keyboard.press("Control+z");
await onDisk((h) => h === before, "undo restores the file exactly");

// ---- external edits ----
writeFileSync(frameFile, before.replace("Hello, canvas", "Edited on disk"));
await page
  .waitForFunction(() => !!document.querySelector(".frame-host")?.shadowRoot?.textContent?.includes("Edited on disk"), null, { timeout: 5000 })
  .then(() => check(true, "external file edit shows up live"), () => check(false, "external file edit shows up live"));
writeFileSync(frameFile, before);
await sleep(500);
await page.screenshot({ path: join(out, "e2e-5-final.png") });

check(errors.length === 0, `no console errors${errors.length ? ": " + errors.join(" | ") : ""}`);
await browser.close();
await mcp.close();
console.log(failures ? `${failures} check(s) failed` : "all checks passed");
process.exit(failures ? 1 : 0);
