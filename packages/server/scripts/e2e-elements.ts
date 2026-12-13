/**
 * Form controls, video, sticky and scrolling, order, layout guides, paragraphs and max lines,
 * polygons, in local mode on a fresh design:
 *   npx tsx packages/server/scripts/e2e-elements.ts <port> <design-dir> <out-dir>
 */
import { join } from "node:path";
import { engine } from "./browser";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { parsePath } from "@design/core";

const [port = "7777", , out = "."] = process.argv.slice(2);
const base = `http://localhost:${port}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? "✔" : "✘"} ${what}`);
  if (!ok) failures++;
};

const mcp = new Client({ name: "claude-code", version: "1" });
await mcp.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
const call = async (name: string, args: Record<string, unknown>) =>
  ((await mcp.callTool({ name, arguments: args })) as { content: { text?: string }[] }).content.map((c) => c.text ?? "").join("\n");
const drawn = await call("draw", {
  look: false, done: true, x: 0, y: 0,
  html: `<div data-name="Form" style="width: 900px; height: 700px; background: #ffffff; padding: 40px; display: flex; flex-direction: column; gap: 16px">
  <header data-name="Header" style="height: 60px; background: #0f172a"></header>
  <div data-name="Row" style="display: flex; gap: 16px"><div data-name="Image" style="width: 200px; height: 120px; background: #cbd5e1"></div><p data-name="Copy" style="width: 300px; font-size: 16px">Body copy</p></div>
</div>`,
});
const idOf = (name: string) => new RegExp(`${name} #(\\w+)`).exec(drawn)?.[1] ?? "";

const browser = await engine.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto(base);
await page.waitForSelector(".status.is-on");
await sleep(600);
process.on("uncaughtException", async (e) => {
  console.error(e);
  await page.screenshot({ path: join(out, "elements-failure.png") }).catch(() => {});
  process.exit(1);
});
await page.keyboard.press("Shift+1");
await sleep(400);

const panel = page.locator(".props-panel");
const q = (sel: string) => page.evaluate((sel) => {
  for (const h of document.querySelectorAll(".frame-host")) {
    const el = h.shadowRoot?.querySelector(sel) as HTMLElement | null;
    if (el) {
      const r = el.getBoundingClientRect();
      return { id: el.getAttribute("data-id")!, html: el.outerHTML, style: el.getAttribute("style") ?? "", x: r.x, y: r.y, w: r.width, h: r.height, cs: { display: getComputedStyle(el).display, overflowY: getComputedStyle(el).overflowY } };
    }
  }
  return null;
}, sel);
const field = (title: string) => panel.locator(`:is(label[title="${title}"], label[data-tip="${title}"]) :is(input, select)`).first();
const setField = async (title: string, v: string) => {
  const f = field(title);
  await f.fill(v);
  await f.press("Enter");
  await sleep(200);
};
const selectLayer = async (name: string) => {
  await page.locator(".layer-row", { hasText: name }).first().click();
  await sleep(200);
};
const insert = async (label: string) => {
  await page.getByRole("button", { name: "Insert form control or video" }).click();
  await sleep(150);
  await page.getByRole("menuitem", { name: label, exact: true }).click();
  await sleep(300);
};

// ---------- form controls ----------
await selectLayer("Form");
await insert("Text field");
const tf = await q('[data-name="Form"] > [data-name="Text field"]');
check(!!tf && /<input[^>]*type="email"/.test(tf.html), "Insert › Text field adds a labelled input to the selected frame's layout");
await page.keyboard.down("Control");
const input = (await q('[data-name="Text field"] input'))!;
await page.mouse.click(input.x + 20, input.y + input.h / 2);
await page.keyboard.up("Control");
await sleep(200);
check(await panel.getByRole("heading", { name: "Field" }).isVisible(), "an input has a Field section");
await setField("Placeholder: shown while it's empty", "name@company.com");
check(/placeholder="name@company.com"/.test((await q('[data-name="Text field"] input'))!.html), "the hint sets the placeholder");
await panel.locator(':is(label[title="Input type"], label[data-tip="Input type"]) select').selectOption("password");
await sleep(200);
check(/type="password"/.test((await q('[data-name="Text field"] input'))!.html), "the type can change");
check(await panel.locator(".kv-row", { hasText: "placeholder" }).count() === 0, "…and the Attributes section doesn't repeat them");

await selectLayer("Form");
await insert("Dropdown");
await page.keyboard.down("Control");
const sel = (await q('[data-name="Dropdown"] select'))!;
await page.mouse.click(sel.x + 20, sel.y + sel.h / 2);
await page.keyboard.up("Control");
await sleep(200);
const opts = panel.locator(".field-options");
await opts.fill("Small\nMedium\nLarge");
await panel.getByRole("heading", { name: "Dropdown" }).click();
await sleep(250);
await panel.locator(':is(label[title="The option it shows"], label[data-tip="The option it shows"]) select').selectOption("1");
await sleep(250);
const selHtml = (await q('[data-name="Dropdown"] select'))!.html;
check(/<option>Small<\/option><option selected="?"?>Medium<\/option><option>Large<\/option>/.test(selHtml.replace(/ data-id="\w+"/g, "")), `a dropdown's options are edited one per line, with the one it shows (${selHtml.slice(0, 160)})`);
check(await page.locator(".layer-row", { hasText: "Medium" }).count() === 0, "options don't show as layers");

await selectLayer("Form");
for (const l of ["Checkbox", "Toggle", "Slider", "Button"]) await (async () => { await selectLayer("Form"); await insert(l); })();
check(!!(await q('[data-name="Checkbox"] input[type="checkbox"]')), "checkbox");
check(!!(await q('[data-name="Toggle"] [role="switch"]')), "toggle");
check(!!(await q('input[type="range"][data-name="Slider"]')), "slider");
check(!!(await q('button[data-name="Button"][data-style-hover]')), "button (with a hover style)");
await page.screenshot({ path: join(out, "elements-form.png") });

// ---------- video ----------
const up = await page.evaluate(async () => {
  const r = await fetch("/assets", { method: "POST", headers: { "content-type": "video/mp4" }, body: new Uint8Array(4096).fill(7) });
  return r.ok ? ((await r.json()) as { src: string }).src : `error ${r.status}`;
});
check(/\.\.\/assets\/\w+\.mp4/.test(up), `videos upload into the design's assets (${up})`);
const range = await page.evaluate(async (src) => {
  const r = await fetch(`/assets/${src.split("/").pop()}`, { headers: { range: "bytes=0-99" } });
  return { status: r.status, type: r.headers.get("content-type"), len: (await r.arrayBuffer()).byteLength };
}, up);
check(range.status === 206 && range.len === 100 && /video\/mp4/.test(range.type ?? ""), `…and stream with range requests (${JSON.stringify(range)})`);
await selectLayer("Form");
await insert("Video");
check(await panel.getByRole("heading", { name: "Video" }).isVisible(), "Insert › Video adds a video, with a Video section");
await panel.locator(':is(label[title^="Poster"], label[data-tip^="Poster"]) input').fill("../assets/cover.jpg");
await panel.locator(':is(label[title^="Poster"], label[data-tip^="Poster"]) input').press("Enter");
await sleep(150);
await panel.getByLabel("src", { exact: true }).fill(up);
await panel.getByLabel("src", { exact: true }).press("Enter");
await sleep(150);
await panel.getByRole("checkbox", { name: "Autoplay" }).click();
await sleep(200);
const video = (await q('video[data-name="Video"]'))!;
check(new RegExp(`src="${up.replace(/[./]/g, "\\$&")}"`).test(video.html) && /poster="\.\.\/assets\/cover\.jpg"/.test(video.html), "src and cover image");
check(/autoplay/.test(video.html) && /muted/.test(video.html) && /playsinline/.test(video.html), "Autoplay also mutes it (browsers only autoplay muted video)");

// ---------- sticky, overflow, order ----------
await selectLayer("Header");
await panel.getByRole("radio", { name: "Sticky" }).click();
await sleep(200);
const header = (await q('[data-name="Header"]'))!;
check(/position: sticky/.test(header.style) && /top: 0px/.test(header.style), "Sticky makes the layer stick to the top while scrolling");
await setField("Sticks this far from the top of the scrolling area (in preview, as you scroll)", "12");
check(/top: 12px/.test((await q('[data-name="Header"]'))!.style), "…at the offset you give");
await page.keyboard.down("Control");
const img = (await q('[data-name="Image"]'))!;
await page.mouse.click(img.x + 10, img.y + 10);
await page.keyboard.up("Control");
await sleep(200);
check(await page.locator(".layer-header input").first().inputValue() === "Image", `Ctrl+click selects the image (${await page.locator(".layer-header input").first().inputValue()}, ${JSON.stringify(img)})`);
await panel.getByRole("radio", { name: /^Phone/ }).click();
await sleep(300);
await setField("Show it earlier (negative) or later than its siblings, without moving the layer. Handy at a breakpoint; screen readers still follow the layer order.", "2");
check(/order: 2/.test((await q('[data-name="Image"]'))!.html.match(/data-style-phone="([^"]*)"/)?.[1] ?? ""), "Order at Phone puts the image after the copy on phones only");
await panel.getByRole("button", { name: "Back to all sizes" }).click();
await sleep(200);

await selectLayer("Row");
await panel.locator(':is(label[title^="Content past the edges"], label[data-tip^="Content past the edges"]) select').selectOption("y");
await sleep(200);
check((await q('[data-name="Row"]'))!.cs.overflowY === "auto", "Overflow › Scroll vertically makes it scroll");

// ---------- layout guides ----------
await selectLayer("Form");
await panel.getByLabel("Add layout guide").selectOption("columns");
await sleep(300);
check(await page.locator(".layout-column").count() === 12, "Add layout guide › Columns draws 12 columns over the frame");
await setField("Columns", "4");
check(await page.locator(".layout-column").count() === 4, "the count edits them");
await page.screenshot({ path: join(out, "elements-guides.png") });
await page.keyboard.press("Shift+G");
await sleep(200);
check(await page.locator(".layout-column").count() === 0, "Shift+G hides them");
await page.keyboard.press("Shift+G");
await sleep(200);
check(await page.locator(".layout-column").count() === 4, "…and shows them again");
const code = await call("export_code", { id: idOf("Form"), mode: "inline" });
check(!/data-guides/.test(code), "guides aren't exported");

// ---------- paragraphs and max lines ----------
await call("edit", { changes: [{ id: idOf("Copy"), text: "First paragraph.\nSecond paragraph.\nThird one." }], look: false });
await sleep(300);
const copy = (await q('[data-name="Copy"]'))!;
check((copy.html.match(/data-p/g) ?? []).length === 3, "a line break in text makes paragraphs");
await page.keyboard.press("Escape");
await page.keyboard.down("Control");
await page.mouse.click(copy.x + 10, copy.y + 5);
await page.keyboard.up("Control");
await sleep(200);
check(await page.locator(".layer-header input").first().inputValue() === "Copy", "clicking a paragraph selects its text layer");
await setField("Paragraph spacing: space between paragraphs (Shift+Enter starts a new one while editing)", "12");
const gap = await page.evaluate(() => {
  for (const h of document.querySelectorAll(".frame-host")) {
    const ps = h.shadowRoot?.querySelectorAll('[data-name="Copy"] > [data-p]');
    if (ps?.length) return ps[1].getBoundingClientRect().top - ps[0].getBoundingClientRect().bottom;
  }
  return -1;
});
const zoomNow = (await q('[data-name="Form"]'))!.w / 900;
check(Math.abs(gap / zoomNow - 12) < 1, `paragraph spacing puts 12px between paragraphs (${(gap / zoomNow).toFixed(1)})`);
await setField("Max lines: longer text ends with … (empty: no limit)", "2");
const clamped = (await q('[data-name="Copy"]'))!;
const clip = await page.evaluate(() => {
  for (const h of document.querySelectorAll(".frame-host")) {
    const el = h.shadowRoot?.querySelector('[data-name="Copy"]') as HTMLElement | null;
    if (el) return { scroll: el.scrollHeight, client: el.clientHeight, line: parseFloat(getComputedStyle(el).lineHeight) || 24 };
  }
  return null;
});
check(/-webkit-line-clamp: 2/.test(clamped.style) && !!clip && clip.scroll > clip.client + 1 && clip.client < clip.line * 3, `max lines clamps the text to 2 lines (${JSON.stringify(clip)})`);
// Editing keeps paragraphs: Shift+Enter adds one.
await page.keyboard.press("Enter");
await sleep(200);
await page.keyboard.press("End");
await page.keyboard.press("Control+End");
await page.keyboard.press("Shift+Enter");
await page.keyboard.type("Fourth.");
await page.keyboard.press("Enter");
await sleep(300);
const edited = (await q('[data-name="Copy"]'))!.html;
check((edited.match(/data-p/g) ?? []).length === 4 && /Fourth\./.test(edited), `Shift+Enter while editing starts a new paragraph (${(edited.match(/data-p/g) ?? []).length})`);
await page.screenshot({ path: join(out, "elements-text.png") });

// ---------- polygon ----------
await page.keyboard.press("Escape");
await page.getByRole("button", { name: "Shape tools" }).click();
await page.getByRole("menuitemcheckbox", { name: /Polygon/ }).click();
const form = (await q('[data-name="Form"]'))!;
await page.mouse.move(form.x + form.w - 200, form.y + form.h - 200);
await page.mouse.down();
await page.mouse.move(form.x + form.w - 120, form.y + form.h - 120, { steps: 5 });
await page.mouse.up();
await sleep(300);
const poly = await q('[data-shape="polygon"]');
check(!!poly && parsePath(poly.html.match(/ d="([^"]+)"/)![1])[0].nodes.length === 3, "the polygon tool draws a triangle");
await setField("Sides", "6");
const hex = (await q('[data-shape="polygon"]'))!;
check(parsePath(hex.html.match(/ d="([^"]+)"/)![1])[0].nodes.length === 6, "Sides: 6 makes a hexagon");

check(errors.length === 0, `no page errors${errors.length ? ": " + errors.join("; ") : ""}`);
await browser.close();
await mcp.close();
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
