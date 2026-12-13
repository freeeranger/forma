/**
 * Layout that's CSS underneath, in local mode on a fresh design:
 *   npx tsx packages/server/scripts/e2e-responsive.ts <port> <design-dir> <out-dir>
 * Constraints on absolute layers (and moving them keeps them), min/max sizes, aspect ratio,
 * padding per side, rotation; grid tracks and cells; breakpoints (Tablet/Phone overrides,
 * the frame drawn at that width, @media in exports) and states (hover/pressed/focus).
 */
import { join } from "node:path";
import { engine } from "./browser";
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
const drawn = await call("draw", {
  look: false, done: true, x: 0, y: 0,
  html: `<div data-name="Page" style="width: 1200px; height: 700px; background: #fff; position: relative">
  <div data-name="Badge" style="position: absolute; right: 40px; top: 30px; width: 120px; height: 40px; background: #f59e0b"></div>
  <div data-name="Row" style="display: flex; gap: 24px; padding: 32px; width: 900px">
    <div data-name="Card A" style="flex: 1 1 0; height: 120px; background: #e0e7ff"></div>
    <div data-name="Card B" style="flex: 1 1 0; height: 120px; background: #fce7f3"></div>
    <div data-name="Card C" style="flex: 1 1 0; height: 120px; background: #dcfce7"></div>
  </div>
  <a data-name="CTA" style="display: inline-block; padding: 12px 20px; background: #2563eb; color: #fff; border-radius: 8px; margin-left: 32px">Get started</a>
</div>`,
});
const idOf = (name: string) => new RegExp(`${name} #(\\w+)`).exec(drawn)?.[1] ?? "";
const [pageId, badge, row, cardA, cta] = ["Page", "Badge", "Row", "Card A", "CTA"].map(idOf);

const browser = await engine.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto(base);
await page.waitForSelector(".status.is-on");
await sleep(600);
process.on("uncaughtException", async (e) => {
  console.error(e);
  await page.screenshot({ path: join(out, "responsive-failure.png") }).catch(() => {});
  process.exit(1);
});

const styleOf = (id: string) => page.evaluate((id) => {
  const el = [...document.querySelectorAll(".frame-host")].map((h) => h.shadowRoot?.querySelector(`[data-id="${id}"]`)).find(Boolean) as HTMLElement | undefined;
  return el?.getAttribute("style") ?? "";
}, id);
const attrOf = (id: string, name: string) => page.evaluate(([id, name]) => {
  const el = [...document.querySelectorAll(".frame-host")].map((h) => h.shadowRoot?.querySelector(`[data-id="${id}"]`)).find(Boolean) as HTMLElement | undefined;
  return el?.getAttribute(name) ?? null;
}, [id, name]);
const computed = (id: string, prop: string) => page.evaluate(([id, prop]) => {
  const el = [...document.querySelectorAll(".frame-host")].map((h) => h.shadowRoot?.querySelector(`[data-id="${id}"]`)).find(Boolean) as HTMLElement | undefined;
  return el ? getComputedStyle(el).getPropertyValue(prop) : "";
}, [id, prop]);
const rectOf = (id: string) => page.evaluate((id) => {
  const el = [...document.querySelectorAll(".frame-host")].map((h) => h.shadowRoot?.querySelector(`[data-id="${id}"]`)).find(Boolean) as HTMLElement | undefined;
  const r = el?.getBoundingClientRect();
  return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null;
}, id);
const select = async (name: string) => {
  const row = page.locator(".layer-row", { hasText: name }).first();
  if (await row.isVisible()) await row.click();
  else {
    // Inside a collapsed layer: Ctrl+click on the canvas picks the deepest layer.
    const r = (await rectOf(idOf(name)))!;
    await page.keyboard.down("Control");
    await page.mouse.click(r.x + Math.min(10, r.w / 2), r.y + Math.min(10, r.h / 2));
    await page.keyboard.up("Control");
  }
  await sleep(250);
};
const panel = page.locator(".props-panel");
// Titles become data-tip once hovered (ui/Tooltip.tsx).
const field = (title: string) => panel.locator(`:is(label[title="${title}"], label[data-tip="${title}"]) input, input[aria-label="${title}"]`).first();
const setField = async (title: string, v: string) => {
  const f = field(title);
  await f.click();
  await f.fill(v);
  await f.press("Enter");
  await sleep(200);
};

// Fit the design into view, expanded layers.
await page.keyboard.press("Shift+1");
await sleep(400);
await page.locator(".layer-row", { hasText: "Page" }).first().click();
await page.keyboard.press("ArrowRight").catch(() => {});
await sleep(200);

// ---------- constraints ----------
await select("Badge");
check(await panel.getByRole("button", { name: "Pin to right" }).getAttribute("aria-pressed") === "true", "a layer with right: 40px reads as pinned to the right");
await panel.getByRole("button", { name: "Center horizontally" }).click();
await sleep(200);
const centered = await styleOf(badge);
check(/left: calc\(50% \+ 440px\)/.test(centered) && !/right:/.test(centered), `centering keeps the layer in place, in terms of the parent's center (${centered})`);
await panel.locator(':is(label[title^="Horizontal constraint"], label[data-tip^="Horizontal constraint"]) select').selectOption("left-right");
await sleep(200);
const stretched = await styleOf(badge);
check(/left: 1040px/.test(stretched) && /right: 40px/.test(stretched) && !/width:/.test(stretched), `Left & right pins both sides and lets the width follow (${stretched})`);
// Moving keeps the constraint: drag the badge left by 100 screen px.
const r0 = (await rectOf(badge))!;
await page.mouse.move(r0.x + r0.w / 2, r0.y + r0.h / 2);
await page.mouse.down();
await page.mouse.move(r0.x + r0.w / 2 - 50, r0.y + r0.h / 2, { steps: 4 });
await page.mouse.move(r0.x + r0.w / 2 - 100, r0.y + r0.h / 2 + 0.4, { steps: 4 });
await page.mouse.up();
await sleep(200);
const moved = await styleOf(badge);
check(/left: \d+px/.test(moved) && /right: \d+px/.test(moved) && !/width:/.test(moved), `moving a stretched layer keeps it stretched (${moved})`);
await panel.locator(':is(label[title^="Horizontal constraint"], label[data-tip^="Horizontal constraint"]) select').selectOption("scale");
await sleep(200);
check(/left: [\d.]+%/.test(await styleOf(badge)) && /width: [\d.]+%/.test(await styleOf(badge)), "Scale writes the position and size in %");
await panel.locator(':is(label[title^="Vertical constraint"], label[data-tip^="Vertical constraint"]) select').selectOption("bottom");
await sleep(200);
check(/bottom: 6(29|30|31)px/.test(await styleOf(badge)) && !/top:/.test(await styleOf(badge)), `Bottom pins to the bottom edge, keeping the place (${await styleOf(badge)})`);
// Resizing the frame: the badge keeps its distance from the bottom.
await call("edit", { changes: [{ id: pageId, height: 800 }], look: false });
await sleep(400);
const after = (await rectOf(badge))!;
const frameR = (await rectOf(pageId))!;
const zoom = frameR.w / 1200;
check(Math.abs((frameR.y + frameR.h - (after.y + after.h)) / zoom - 630) < 2, "…and stays 630px from the bottom when the frame gets taller");
await page.screenshot({ path: join(out, "responsive-constraints.png") });

// ---------- rotation ----------
await setField("Rotation", "15");
check(/rotate: 15deg/.test(await styleOf(badge)), "rotation is the CSS rotate property");

// ---------- min / max, aspect ratio ----------
await select("Card A");
await panel.getByLabel("Add min or max size").selectOption("max-width");
await sleep(200);
check(/max-width: \d+px/.test(await styleOf(cardA)), "Add min/max adds the limit at the current size");
await setField("Max width", "150");
check(Math.round(parseFloat(await computed(cardA, "width"))) === 150, "a max width limits a Fill layer");
await panel.getByRole("button", { name: "Remove max width" }).click();
await sleep(200);
check(!/max-width/.test(await styleOf(cardA)), "…and can be removed");
await panel.getByRole("button", { name: "Lock aspect ratio" }).click();
await sleep(200);
check(/aspect-ratio: [\d.]+ \/ 120/.test(await styleOf(cardA)) && !/height:/.test(await styleOf(cardA)), "locking the ratio sets aspect-ratio and lets the height follow");
await panel.getByRole("button", { name: "Unlock aspect ratio" }).click();
await sleep(200);
check(!/aspect-ratio/.test(await styleOf(cardA)) && /height: 120px/.test(await styleOf(cardA)), "unlocking keeps the current height");

// ---------- padding per side ----------
await select("Row");
await panel.getByRole("button", { name: "Padding per side" }).click();
await sleep(200);
await setField("Left padding", "48");
check(/padding: 32px 32px 32px 48px/.test(await styleOf(row)), "padding per side writes all four sides");
check(await panel.getByRole("button", { name: "Same padding on opposite sides" }).isVisible(), "uneven padding shows the four fields");

// ---------- grid ----------
await panel.getByRole("radio", { name: "Grid" }).click();
await sleep(300);
check(/display: grid/.test(await styleOf(row)) && /grid-template-columns: repeat\(3, 1fr\)/.test(await styleOf(row)), "switching a row of three to Grid makes three columns");
await setField("Columns", "4");
check(/grid-template-columns: repeat\(4, 1fr\)/.test(await styleOf(row)), "the column count edits the tracks");
await panel.getByLabel("Column 1 size").fill("200px");
await panel.getByLabel("Column 1 size").press("Enter");
await sleep(200);
check(/grid-template-columns: 200px 1fr 1fr 1fr/.test(await styleOf(row)), "each track's size can be edited");
await setField("Gap between rows", "8");
check(/row-gap: 8px/.test(await styleOf(row)), "row gap and column gap are separate");
await page.screenshot({ path: join(out, "responsive-grid-panel.png") });
check(await page.locator(".grid-track").count() >= 4, "the canvas shows the grid's columns while it's selected");
await select("Card A");
check(await panel.getByRole("heading", { name: "Grid cell" }).isVisible(), "a grid child gets a Grid cell section");
await setField("Columns the layer spans", "2");
check(/grid-column: span 2/.test(await styleOf(cardA)), "span writes grid-column");
await setField("Column the layer starts in (empty: next free cell)", "2");
check(/grid-column: 2 \/ span 2/.test(await styleOf(cardA)), "start + span");
await page.screenshot({ path: join(out, "responsive-grid-cell.png") });

// ---------- breakpoints ----------
await select("Row");
await panel.getByRole("radio", { name: /^Phone/ }).click();
await sleep(500);
check(await page.locator(".target-note", { hasText: "Phone" }).isVisible(), "picking Phone says edits apply only at that size");
await eventually(async () => Math.round(((await rectOf(pageId))!.w) / zoom) === 390, "the frame is drawn at the phone's width");
check(await page.locator(".frame-breakpoint", { hasText: "Phone · 390" }).isVisible(), "…and its name says so");
await setField("Columns", "1");
check(/grid-template-columns: 200px 1fr 1fr 1fr/.test(await styleOf(row)), "the base styles are untouched");
check(/grid-template-columns: 1fr/.test((await attrOf(row, "data-style-phone")) ?? ""), "the phone's columns go into data-style-phone");
// (Card A's "2 / span 2" adds implicit tracks after it; the explicit one takes the width.)
check(parseFloat((await computed(row, "grid-template-columns")).split(" ")[0]) > 300, "…and the canvas shows one full-width column at phone width");
await page.screenshot({ path: join(out, "responsive-phone.png") });
await panel.getByRole("button", { name: "Back to all sizes" }).click();
await sleep(400);
await eventually(async () => Math.round(((await rectOf(pageId))!.w) / zoom) === 1200, "back to all sizes: the frame is its own width again");
check((await computed(row, "grid-template-columns")).split(" ").length === 4, "…with four columns");
check(await panel.getByRole("radio", { name: /Phone.*has styles/ }).count() === 1, "the Phone button marks layers that have phone styles");
// The export has the media query.
const code = await call("export_code", { id: pageId, mode: "classes" });
check(/@media \(max-width: 767px\)\s*\{\s*\.row \{[^}]*grid-template-columns: 1fr/.test(code), "exported code has the phone styles in @media (max-width: 767px)");
check(!/data-style-/.test(code), "…and no data-style attributes");

// ---------- states ----------
await select("CTA");
await panel.locator(':is(label[title^="Style a state"], label[data-tip^="Style a state"]) select').selectOption("hover");
await sleep(300);
check(await page.locator(".target-note", { hasText: "Hover" }).isVisible(), "picking Hover says what it means");
check((await attrOf(cta, "data-show-state")) === "hover", "the canvas shows the layer in that state");
const fill = panel.getByRole("textbox", { name: "Fill", exact: true });
await panel.getByRole("heading", { name: "Fill" }).scrollIntoViewIfNeeded();
await fill.click();
await fill.fill("#1d4ed8");
await fill.press("Enter");
await sleep(300);
check(/background: #1d4ed8/.test((await attrOf(cta, "data-style-hover")) ?? ""), "the fill goes into data-style-hover");
check(/background: #2563eb/.test(await styleOf(cta)), "…not the base fill");
check((await computed(cta, "background-color")) === "rgb(29, 78, 216)", "…and the canvas shows it while Hover is picked");
await page.screenshot({ path: join(out, "responsive-hover.png") });
await panel.getByRole("button", { name: "Back to all sizes" }).click();
await sleep(300);
check((await computed(cta, "background-color")) === "rgb(37, 99, 235)", "back to all sizes: the resting look");
const ctaCode = await call("export_code", { id: pageId, mode: "inline" });
check(/\.cta:hover \{\s*background: #1d4ed8 !important;/.test(ctaCode), "inline export: the hover rule beats the inline style");

// The agent's edit takes styles for one breakpoint or state at a time.
const viaTool = await call("edit", { changes: [{ id: cardA, at: { tablet: { gap: "12px" } } }], look: false });
check(!/error|invalid/i.test(viaTool) && /gap: 12px/.test((await attrOf(cardA, "data-style-tablet")) ?? ""), `edit's at takes just one breakpoint (${viaTool.slice(0, 80)})`);
check(errors.length === 0, `no page errors${errors.length ? ": " + errors.join("; ") : ""}`);
await browser.close();
await mcp.close();
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
