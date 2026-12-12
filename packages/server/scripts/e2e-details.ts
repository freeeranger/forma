/**
 * Editor details, in local mode on a fresh design:
 *   npx tsx packages/server/scripts/e2e-details.ts <port> <design-dir> <out-dir>
 * The minimap (shows the page's frames and the view, moves the view, zooms to
 * frames, hides and comes back), the editor's own tooltips (instead of the
 * browser's, with key caps, on hover and keyboard focus), and syntax
 * highlighting wherever code shows (Code tab, CSS fields, tokens.css, commands).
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

const browser = await engine.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto(base);
await page.waitForSelector(".status.is-on");
process.on("uncaughtException", async (e) => {
  console.error(e);
  await page.screenshot({ path: join(out, "details-failure.png") }).catch(() => {});
  process.exit(1);
});

// ---------- highlighted command before there's anything ----------
await eventually(async () => (await page.locator(".empty-state .hl-fn", { hasText: "claude" }).count()) === 1, "the connect command is highlighted");

const mcp = new Client({ name: "e2e", version: "0" });
await mcp.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
await mcp.callTool({ name: "draw", arguments: { look: false, html: `
  <div data-name="Home" style="width: 1200px; background: #fef3c7"><h1 data-name="Title" style="font-size: 48px; color: var(--color-primary); padding: 24px">Hello</h1></div>
  <div data-name="Phone" style="width: 390px; height: 844px; background: #1e293b"><p data-name="Body" style="color: #fff">Hi</p></div>` } });
await mcp.close();
await sleep(800);

// ---------- minimap ----------
const minimap = page.locator(".minimap");
// Everything fits in view after drawing: nothing to navigate, so the minimap stays out of the way.
await eventually(async () => (await minimap.locator(".minimap-frame").count()) === 2 && (await minimap.evaluate((el) => el.classList.contains("is-idle"))), "the minimap fades away while everything is in view");
check(!(await minimap.locator(".minimap-view").isVisible()) && (await minimap.getByRole("button", { name: "Go to frame Home" }).isHidden()), "…invisible, so it's out of the tab order too");
await page.mouse.move(600, 400);
await page.keyboard.press("Control+=");
await page.keyboard.press("Control+=");
await eventually(async () => await minimap.locator(".minimap-view").isVisible(), "zoomed in (part of the content off-screen), the minimap comes back");
check((await minimap.locator(".minimap-frame").count()) === 2, "it shows the page's frames");
const colors = await minimap.locator(".minimap-frame").evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundColor));
check(colors.includes("rgb(254, 243, 199)") && colors.includes("rgb(30, 41, 59)"), "frames show in their own background colors");
const camera = () => page.evaluate(() => (document.querySelector(".world") as HTMLElement).style.transform);
const before = await camera();
const map = (await minimap.locator(".minimap-map").boundingBox())!;
await page.mouse.move(map.x + map.width - 6, map.y + map.height - 6);
await page.mouse.down();
await page.mouse.move(map.x + 10, map.y + 10, { steps: 6 });
await page.mouse.up();
check((await camera()) !== before, "dragging on the minimap moves the view");
await page.screenshot({ path: join(out, "details-minimap.png") });
await minimap.getByRole("button", { name: "Go to frame Phone" }).click();
await eventually(async () => (await page.locator(".layer-row.is-selected").first().textContent())?.includes("Phone") ?? false, "clicking a frame in the minimap selects it");
const phoneBox = await page.locator(".frame-host").nth(1).boundingBox();
const vp = (await page.locator(".viewport").boundingBox())!;
check(!!phoneBox && phoneBox.x >= vp.x && phoneBox.x + phoneBox.width <= vp.x + vp.width + 1, "…and brings it into view");
await minimap.hover();
await minimap.getByRole("button", { name: "Hide minimap" }).click();
await eventually(async () => (await minimap.count()) === 0, "the minimap can be hidden");
await page.getByRole("button", { name: /^Zoom/ }).click();
await page.getByRole("menuitemcheckbox", { name: "Minimap" }).click();
await eventually(async () => (await minimap.count()) === 1, "…and brought back from the zoom menu");

// ---------- smooth scrolling ----------
const cam = () => page.evaluate(() => {
  const m = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([-\d.]+)\)/.exec((document.querySelector(".world") as HTMLElement).style.transform)!;
  return { x: +m[1], y: +m[2], zoom: +m[3] };
});
await page.mouse.move(600, 400);
const c0 = await cam();
await page.mouse.wheel(0, 100); // one mouse wheel notch
// (A string, so tsx doesn't wrap the inner function in a helper the page lacks.)
const mid: number[] = await page.evaluate(`new Promise((r) => {
  const ys = [];
  (function tick() {
    ys.push(+/translate\\([-\\d.]+px, ([-\\d.]+)px\\)/.exec(document.querySelector(".world").style.transform)[1]);
    if (ys.length < 30) requestAnimationFrame(tick);
    else r(ys);
  })();
})`);
const between = mid.filter((y) => y < c0.y - 1 && y > c0.y - 99).length;
check(between >= 3, `a wheel notch glides over several frames (${between} in between)`);
await sleep(300);
check(Math.abs((await cam()).y - (c0.y - 100)) < 0.01, "…and lands exactly one notch (100px) further");
await page.mouse.wheel(0, 100);
await page.mouse.wheel(0, 100);
await sleep(500);
check(Math.abs((await cam()).y - (c0.y - 300)) < 0.01, "notches in a row add up");
const c1 = await cam();
await page.mouse.wheel(0, 6); // trackpad-sized
check(Math.abs((await cam()).y - (c1.y - 6)) < 0.01, "small trackpad deltas apply right away");
await page.keyboard.down("Control");
await page.mouse.wheel(0, -100);
await page.keyboard.up("Control");
await sleep(500);
const c2 = await cam();
check(Math.abs(c2.zoom / c1.zoom - 1.25) < 0.01, `Ctrl+wheel zooms one 1.25× step (${(c2.zoom / c1.zoom).toFixed(3)})`);
// The world point under the pointer stays put: (600 - viewport.x - cam.x) / zoom is the same before and after.
const vpx = (await page.locator(".viewport").boundingBox())!;
const wx = (c: { x: number; zoom: number }) => (600 - vpx.x - c.x) / c.zoom;
check(Math.abs(wx(c2) - wx(c1)) < 0.5, "…around the pointer");
await page.getByRole("button", { name: /^Zoom/ }).click();
await page.getByRole("menuitem", { name: "Zoom to fit" }).click();

// ---------- tooltips ----------
const tooltip = page.locator(".tooltip");
const hand = page.getByRole("button", { name: "Hand", exact: true });
await hand.hover();
await eventually(async () => (await tooltip.isVisible()) && (await tooltip.textContent()) === "HandH", "hovering a tool shows the editor's tooltip with its key cap");
check((await tooltip.locator("kbd").textContent()) === "H", "the shortcut shows as a key cap");
check((await hand.getAttribute("title")) === null && (await hand.getAttribute("data-tip")) === "Hand (H)", "the native title is gone (no browser tooltip)");
check((await hand.getAttribute("aria-label")) === "Hand", "the button keeps its accessible name");
await page.screenshot({ path: join(out, "details-tooltip.png") });
await page.getByRole("button", { name: "Frame", exact: true }).hover();
await eventually(async () => (await tooltip.textContent())?.startsWith("Frame") ?? false, "moving to the next button shows its tooltip right away");
await page.keyboard.press("Escape");
await eventually(async () => (await tooltip.count()) === 0, "Escape hides it");
await page.mouse.move(700, 500);
await page.getByRole("button", { name: /main menu/i }).focus();
await page.keyboard.press("Tab"); // into the toolbar
await eventually(async () => (await tooltip.count()) === 1, "keyboard focus shows a tooltip too");
const tipBox = await tooltip.boundingBox();
check(!!tipBox && tipBox.x >= 0 && tipBox.x + tipBox.width <= 1400 && tipBox.y >= 0, "the tooltip stays inside the window");
await page.mouse.click(700, 500);

// ---------- syntax highlighting ----------
await page.locator(".layer-row", { hasText: "Title" }).first().click();
await page.getByRole("tab", { name: "Code" }).click();
const codePanel = page.locator(".code-panel");
await eventually(async () => (await codePanel.locator(".hl-tag").count()) > 0, "the Code tab's HTML is highlighted (tags)");
check((await codePanel.locator(".hl-attr").count()) > 0 && (await codePanel.locator(".hl-string").count()) > 0, "…attributes and values");
await page.getByRole("radio", { name: "Inline styles" }).click();
await eventually(async () => (await codePanel.locator(".hl-prop", { hasText: "font-size" }).count()) > 0, "inline styles are highlighted as CSS inside the HTML");
check((await codePanel.locator(".hl-var", { hasText: "--color-primary" }).count()) > 0, "token variables stand out");
await page.getByRole("radio", { name: "CSS classes" }).click();
check((await codePanel.locator(".hl-selector").count()) > 0, "the CSS block is highlighted (selectors)");
await page.screenshot({ path: join(out, "details-code.png") });

await page.getByRole("tab", { name: "Design" }).click();
const css = page.locator("section.prop-section", { has: page.locator("h3", { hasText: /^CSS$/ }) });
await eventually(async () => (await css.locator(".kv-key.hl-prop").count()) > 0, "CSS property names in the properties panel are highlighted");
await eventually(async () => (await css.locator(".field-hl .hl-number", { hasText: "48px" }).count()) > 0, "…and their values, while not being edited");
const field = css.locator(".kv-row", { has: page.locator(".kv-key", { hasText: "font-size" }) }).locator("input");
await field.click();
check((await css.locator(".kv-row", { has: page.locator(".kv-key", { hasText: "font-size" }) }).locator(".field-hl").isVisible()) === false, "editing shows the plain value");
await field.fill("52px");
await field.press("Enter");
await eventually(async () => (await css.locator(".field-hl .hl-number", { hasText: "52px" }).count()) > 0, "…and the new value is highlighted after");
await page.locator(".layer-row", { hasText: "Body" }).first().click();
await eventually(async () => (await css.locator(".field-hl .hl-color").count()) > 0, "colors get a swatch");
await page.screenshot({ path: join(out, "details-css.png"), clip: { x: 1132, y: 0, width: 268, height: 860 } });

await page.getByRole("tab", { name: "Variables" }).click();
await page.getByRole("button", { name: "Edit as CSS" }).click();
const editor = page.locator(".code-editor");
await eventually(async () => (await editor.locator(".code-editor-under .hl-var").count()) > 5, "tokens.css is highlighted while editing it as CSS");
await editor.locator("textarea").click();
await page.keyboard.press("Control+End");
await page.keyboard.type("\n/* new */");
await eventually(async () => (await editor.locator(".code-editor-under .hl-comment", { hasText: "/* new */" }).count()) === 1, "…and stays highlighted as you type");
const sizes = await editor.evaluate((el) => {
  const t = el.querySelector("textarea")!;
  const u = el.querySelector(".code-editor-under")!;
  return { lines: [t.scrollHeight, u.scrollHeight], widths: [t.scrollWidth, u.scrollWidth], bar: t.offsetWidth - t.clientWidth };
});
// Same line heights and text width. (A textarea's scrollWidth leaves out its right padding, 10px, and any scrollbar.)
check(Math.abs(sizes.lines[0] - sizes.lines[1]) <= 2 && Math.abs(sizes.widths[1] - sizes.widths[0]) <= sizes.bar + 12,
  `the highlighting lines up with the text being typed (${JSON.stringify(sizes)})`);

await page.emulateMedia({ colorScheme: "dark" });
await page.getByRole("tab", { name: "Design" }).click();
await page.getByRole("tab", { name: "Code" }).click();
await sleep(200);
await page.screenshot({ path: join(out, "details-dark.png") });

check(errors.length === 0, `no page errors${errors.length ? `: ${errors[0]}` : ""}`);
await browser.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
