/**
 * End-to-end checks for component sets (variants) and component properties,
 * against a running server on a fresh design (no smoke needed):
 *   npx tsx packages/server/scripts/e2e-components.ts <port> <design-dir> <out-dir>
 * In the editor: make a component, add a variant, name its property and
 * values, bind a text and a boolean property, insert the set from Assets,
 * switch the instance's variant, toggle and edit its properties. Over MCP:
 * combine drawn layers into a set, add a variant, bind and set properties,
 * read them back in components and outline. Checks the files on disk, and
 * takes light and dark screenshots of the panels.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { type Page } from "playwright";
import { clipboardPermissions, engine, isChromium } from "./browser";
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
async function eventually(pred: () => boolean | Promise<boolean>, what: string, ms = 4000) {
  for (let t = 0; t < ms; t += 100) {
    if (await pred()) return check(true, what);
    await sleep(100);
  }
  check(false, what);
}
const read = (rel: string) => (existsSync(join(dir, rel)) ? readFileSync(join(dir, rel), "utf8") : "");
const frameFiles = () => (existsSync(join(dir, "frames")) ? readdirSync(join(dir, "frames")).map((f) => read(`frames/${f}`)).join("\n") : "");
/** The saved line of one layer (frames are written one layer per line). */
const lineOf = (id: string) => frameFiles().split("\n").find((l) => l.includes(`data-id="${id}"`)) ?? "";

const mcp = new Client({ name: "e2e", version: "0" });
await mcp.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
const tool = async (name: string, args = {}) => {
  const r = (await mcp.callTool({ name, arguments: args })) as { content: { type: string; text?: string }[]; isError?: boolean };
  const text = r.content.map((c) => c.text ?? "").join("\n");
  if (r.isError) throw new Error(`${name}: ${text}`);
  return text;
};

const browser = await engine.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
await page.goto(base);
await page.waitForSelector(".status.is-on");
await sleep(300);
process.on("uncaughtException", async (e) => {
  console.error(e);
  await page.screenshot({ path: join(out, "components-failure.png") }).catch(() => {});
  process.exit(1);
});

/** Screenshot the right panel (properties) or left panel, light and dark. */
async function panelShots(p: Page, name: string, which: "right" | "left") {
  const sel = which === "right" ? ".props-panel" : ".left-panel, aside";
  for (const scheme of ["light", "dark"] as const) {
    await p.emulateMedia({ colorScheme: scheme });
    await sleep(150);
    const el = p.locator(sel).first();
    const box = await el.boundingBox();
    if (box) await p.screenshot({ path: join(out, `components-${name}-${scheme}.png`), clip: { x: Math.max(0, box.x - 8), y: 0, width: Math.min(box.width + 16, 420), height: 900 } });
    else await p.screenshot({ path: join(out, `components-${name}-${scheme}.png`) });
  }
  await p.emulateMedia({ colorScheme: "light" });
}

const selectLayer = async (name: string) => {
  await page.getByRole("tab", { name: "Layers" }).click();
  await page.locator(".layer-name", { hasText: new RegExp(`^${name}$`) }).first().click();
  await sleep(150);
};

// ---------- a component made in the editor becomes a set ----------
const drawn = await tool("draw", {
  html: `<div data-name="Kit" style="width: 640px; padding: 40px; display: flex; gap: 24px; background: #fff">` +
    `<button data-name="Button" style="display: flex; gap: 8px; align-items: center; padding: 8px 14px; border: 0; border-radius: 8px; background: #2563eb; color: #fff; font: 600 14px system-ui">` +
    `<span data-name="Icon" style="width: 14px; height: 14px; border-radius: 50%; background: #fff"></span><span data-name="Label">Buy now</span></button>` +
    `<div data-name="Row" style="display: flex; gap: 12px; padding: 12px; min-height: 40px; background: #f1f5f9"></div></div>`,
  x: 0, y: 0, look: false,
});
const kit = /Drew 1 frame: "Kit" #(\w+)/.exec(drawn)![1];
/** A layer's id by its name, from the saved files. */
const idByName = (name: string) => new RegExp(`data-id="(\\w+)"[^>]*data-name="${name}"`).exec(frameFiles())?.[1] ?? "";
await eventually(() => !!idByName("Button"), "the drawn frame is saved");
const ids = { Button: idByName("Button") };
await page.locator(".frame-label", { hasText: "Kit" }).click();
await page.keyboard.press("Shift+1");
await selectLayer("Button");
await page.getByRole("button", { name: "Create component" }).click();
await eventually(() => /data-component/.test(lineOf(ids.Button)), "Create component marks the button as a main");
await page.getByRole("button", { name: "Add variant (copy this one)" }).click();
await eventually(() => /data-component-set/.test(frameFiles()) && (frameFiles().match(/data-variant=/g) ?? []).length === 2,
  "Add variant wraps the main in a set and adds a copy as a second variant");
check(/data-variant="Property 1=Default"/.test(lineOf(ids.Button)), "the original becomes the Default variant");
await eventually(async () => (await page.locator(".variant-value input").evaluate((el) => el === document.activeElement).catch(() => false)), "the new variant's value is ready to type");
await page.keyboard.type("Large");
await page.keyboard.press("Enter");
await eventually(() => /data-variant="Property 1=Large"/.test(frameFiles()), "typing a value sets the new variant's value");
// Rename the property on the set.
await page.locator(".prop-section").getByRole("button", { name: "Button", exact: true }).click();
await page.getByLabel("Name of Property 1").fill("Size");
await page.getByLabel("Name of Property 1").press("Enter");
await eventually(() => /data-variant="Size=Default"/.test(frameFiles()) && /data-variant="Size=Large"/.test(frameFiles()), "renaming the property on the set renames it in every variant");
const set = /<div data-id="(\w+)"[^>]*data-component-set/.exec(frameFiles())![1];
const large = /<button data-id="(\w+)"[^>]*data-variant="Size=Large"/.exec(frameFiles())![1];
await tool("edit", { changes: [{ id: large, style: { padding: "14px 22px", "font-size": "18px" } }], look: false, done: true });

// ---------- bind properties on the Default main's layers ----------
await page.getByRole("tab", { name: "Layers" }).click();
/** Open a layer's row in the layers panel (if it's closed). */
const expand = async (name: string) => {
  const btn = page.locator(".layer-row", { has: page.locator(".layer-name", { hasText: new RegExp(`^${name}$`) }) }).first().getByRole("button", { name: "Expand" });
  if (await btn.count()) await btn.click();
  await sleep(100);
};
await expand("Button");
await expand("Size=Default");
await page.locator(".layer-name", { hasText: /^Label$/ }).first().click();
await page.locator(".bind-text input").fill("Label");
await page.locator(".bind-text input").press("Enter");
await eventually(() => (frameFiles().match(/data-prop-text="Label"/g) ?? []).length === 2, "binding the label's text adds the property to both variants");
await page.locator(".layer-name", { hasText: /^Icon$/ }).first().click();
await page.locator(".bind-boolean input").fill("Show icon");
await page.locator(".bind-boolean input").press("Enter");
await eventually(() => (frameFiles().match(/data-prop-visible="Show icon"/g) ?? []).length === 2, "binding the icon's visibility adds a boolean property to both variants");
await selectLayer("Size=Default");
check((await page.locator(".prop-defs li").count()) === 2, "the main lists its property definitions");
await panelShots(page, "main-properties", "right");

// ---------- insert the set from Assets: the default variant ----------
await selectLayer("Row");
await page.getByRole("tab", { name: "Assets" }).click();
const setRow = page.locator(".asset-row", { hasText: /^Button/ });
await page.getByRole("button", { name: "Show Button variants" }).click();
check((await page.locator(".asset-row", { hasText: "Size=Large" }).count()) === 1, "Assets lists the set's variants under it");
await page.mouse.move(700, 700); // no tooltip over the list
await panelShots(page, "assets", "left");
await setRow.first().click();
const instLine = () => frameFiles().split("\n").find((l) => /data-instance=/.test(l) && /data-name="Button"/.test(l)) ?? "";
await eventually(() => instLine().includes(`data-instance="${ids.Button}"`), "inserting the set places its default variant, named after the set");
const inst = /data-id="(\w+)"/.exec(instLine())![1];

// ---------- switch variant and set properties in the properties panel ----------
await page.getByRole("tab", { name: "Layers" }).click();
await page.locator(".layer-row.is-instance").first().click();
await sleep(200);
await page.locator(".prop-text input").fill("Pay");
await page.locator(".prop-text input").press("Enter");
await eventually(() => frameFiles().includes(">Pay</span>"), "editing the text property changes the instance's label");
await page.getByText("Show icon", { exact: true }).click();
await eventually(() => /data-ref="\w+"[^>]*data-prop-visible="Show icon"[^>]*hidden|hidden[^>]*data-prop-visible="Show icon"/.test(frameFiles().split("\n").filter((l) => l.includes("data-ref")).join("\n")), "unticking the boolean property hides the icon in the instance");
await page.locator(".variant-select select").selectOption("Large");
await eventually(() => lineOf(inst).includes(`data-instance="${large}"`), "picking Large switches the instance to the Large variant");
check(/padding: 14px 22px/.test(lineOf(inst)), "…and takes its styles");
check(frameFiles().includes(">Pay</span>"), "…keeping the text override");
check((await page.getByRole("checkbox", { name: "Show icon" }).getAttribute("aria-checked")) === "false", "…and the boolean value");
await panelShots(page, "instance", "right");
await page.screenshot({ path: join(out, "components-canvas.png") });

// A main edit keeps the instance's property values.
await tool("edit", { changes: [{ id: large, style: { background: "rgb(22, 163, 74)" } }], look: false, done: true });
await eventually(() => /background: rgb\(22, 163, 74\)/.test(lineOf(inst)), "editing the Large main updates the switched instance");
check(frameFiles().includes(">Pay</span>"), "…and its properties survive the main edit");

// ---------- agents: combine, add variants, bind and set over MCP ----------
const chips = await tool("draw", {
  html: `<div data-name="Chips" style="width: 480px; padding: 24px; display: flex; gap: 12px">` +
    `<span data-name="Chip on" style="padding: 4px 10px; border-radius: 99px; background: #111; color: #fff"><b data-name="Text">On</b></span>` +
    `<span data-name="Chip off" style="padding: 4px 10px; border-radius: 99px; background: #eee"><b data-name="Text">Off</b></span>` +
    `<div data-name="Slot"></div></div>`,
  x: 0, y: 400, look: false,
});
void chips;
await eventually(() => !!idByName("Chip on"), "the chips frame is saved");
const cid: Record<string, string> = { "Chip on": idByName("Chip on"), "Chip off": idByName("Chip off"), Slot: idByName("Slot") };
const made = await tool("make_component", { name: "Chip", variants: { [cid["Chip on"]]: "State=On", [cid["Chip off"]]: "State=Off" } });
check(/Component set "Chip" #\w+ \(State: On\|Off\)/.test(made), "make_component combines layers into a set");
const chipSet = /Component set "Chip" #(\w+)/.exec(made)![1];
const added = await tool("make_component", { id: cid["Chip on"], add_variants: ["State=Disabled"] });
check(/variant "State=Disabled" #\w+/.test(added), "make_component add_variants copies a variant");
const onText = /"Text" #(\w+)/.exec(await tool("outline", { id: cid["Chip on"] }))![1];
await tool("edit", { changes: [{ id: onText, bind: { text: "Text" } }], look: false });
await tool("draw", { html: `<div data-instance="${chipSet}" data-name="Filter"></div>`, parent: cid.Slot, look: false });
await eventually(() => !!idByName("Filter"), "the placed instance is saved");
const chipInst = idByName("Filter");
const set1 = await tool("edit", { changes: [{ id: chipInst, props: { State: "Off", Text: "Archived" } }], look: false, done: true });
check(!/Note/.test(set1), `edit props switches variant and sets text without notes (${set1.split("\n")[0]})`);
await eventually(() => lineOf(chipInst).includes(`data-instance="${cid["Chip off"]}"`) && frameFiles().includes(">Archived</b>"), "the agent's props reach the file");
const listed = await tool("components");
check(/set "Chip" #\w+ \(State: On\|Disabled\|Off\): 1 instance/.test(listed) && /set "Button"/.test(listed), "components lists sets with their properties and variants");
const outl = await tool("outline", { id: cid.Slot });
check(/instance of "Chip" #\w+ State=Off; Text=“Archived”/.test(outl), "outline shows an instance's variant and property values");
const kitOutline = await tool("outline", { id: kit });
check(/component set \(Size: Default\|Large\)/.test(kitOutline) && /props Show icon \(boolean\), Label \(text\)/.test(kitOutline), "outline shows sets and property definitions");
void set;

check(errors.length === 0, `no page errors${errors.length ? `: ${errors.slice(0, 3).join(" | ")}` : ""}`);
await browser.close();
await mcp.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nAll component checks passed");
process.exit(failures ? 1 : 0);
