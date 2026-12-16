/**
 * Shape tools in the editor: boolean groups (the toolbar button's hover preview, Alt+Shift
 * shortcuts, the Boolean section's operation switch, undo, live results while an operand
 * moves), live modifiers (corner radius, offset, simplify), flatten (Mod+E), the shape builder
 * (Shift+M: drag across regions to merge them), masks (Mod+Alt+M, the type, release), outline
 * text, and the right-click menu's shape entries.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parsePath, pathBounds } from "@forma/core";
import { check, eventually, inFrames, settle, test, titled, choose } from "./support/fixtures";
import { ROOT } from "./support/server";

test("boolean groups, modifiers, shape builder, masks and text outlines @browsers", async ({ call, server, editor: page, out }) => {
  // A web font the outlines can use (assets/ in the design folder, declared in tokens.css).
  mkdirSync(join(server.design, "assets"), { recursive: true });
  writeFileSync(join(server.design, "assets", "box.woff2"), readFileSync(join(ROOT, "e2e/fixtures/capture-box.woff2")));
  await call("set_tokens", {
    look: false,
    css: `@font-face { font-family: "Box Face"; src: url("../assets/box.woff2") format("woff2"); }\n:root { --ink: #0f172a; }`,
  });
  await call("draw", {
    look: false,
    done: true,
    x: 0,
    y: 0,
    html: `<div data-name="Art" style="width: 1000px; height: 640px; background: #ffffff; position: relative">
  <div data-name="A" style="position: absolute; left: 80px; top: 80px; width: 200px; height: 140px; background: #7c3aed"></div>
  <div data-name="B" style="position: absolute; left: 200px; top: 140px; width: 160px; height: 160px; background: #f97316; border-radius: 50%"></div>
  <div data-name="C" style="position: absolute; left: 520px; top: 80px; width: 160px; height: 120px; background: #0ea5e9"></div>
  <div data-name="D" style="position: absolute; left: 600px; top: 140px; width: 160px; height: 120px; background: #22c55e"></div>
  <div data-name="Disc" style="position: absolute; left: 200px; top: 440px; width: 160px; height: 160px; background: #111827; border-radius: 50%"></div>
  <div data-name="Photo" style="position: absolute; left: 40px; top: 380px; width: 240px; height: 200px; background: linear-gradient(135deg, #f43f5e, #6366f1)"></div>
  <div data-name="Plate" style="position: absolute; left: 760px; top: 480px; width: 200px; height: 100px; background: #f59e0b"></div>
  <p data-name="Label" style="position: absolute; left: 800px; top: 500px; margin: 0; font: 400 48px/1.2 'Box Face', sans-serif; color: #0f172a">Hi</p>
  <p data-name="Word" style="position: absolute; left: 520px; top: 420px; margin: 0; font: 400 48px/1.2 'Box Face', sans-serif; color: #0f172a">Hi</p>
</div>`,
  });
  await settle(page);
  await page.keyboard.press("Shift+1");
  await settle(page);

  const q = (sel: string) => inFrames(page, sel);
  const art = (await q('[data-name="Art"]'))!;
  const zoom = art.w / 1000;
  const at = (x: number, y: number) => ({ x: art.x + x * zoom, y: art.y + y * zoom });
  const click = async (p: { x: number; y: number }, mods: string[] = []) => {
    for (const m of mods) await page.keyboard.down(m);
    await page.mouse.click(p.x, p.y);
    for (const m of [...mods].reverse()) await page.keyboard.up(m);
    await settle(page);
  };
  const drag = async (a: { x: number; y: number }, b: { x: number; y: number }) => {
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 6 });
    await page.mouse.move(b.x, b.y, { steps: 6 });
    await page.mouse.up();
    await settle(page);
  };
  const panel = page.locator(".props-panel");
  const resultD = async () => (await q('[data-shape="boolean"] > svg[data-result] path'))?.attrs?.d ?? "";
  const bool = () => q('[data-shape="boolean"]');
  const mod = process.platform === "darwin" ? "Meta" : "Control";

  // ---------- boolean: preview, shortcut, op switch, undo ----------
  await click(at(100, 100));
  await click(at(340, 220), ["Shift"]);
  const button = page.locator(".boolean-tools button").first();
  await eventually(() => button.isEnabled(), "the boolean button is enabled with two shapes selected");
  await button.hover();
  await eventually(async () => (await page.locator(".boolean-preview").count()) === 1, "hovering the boolean button previews the result");
  await page.screenshot({ path: join(out, "boolean-preview.png") });
  await page.mouse.move(at(900, 600).x, at(900, 600).y);
  await eventually(async () => (await page.locator(".boolean-preview").count()) === 0, "the preview goes away with the pointer");

  await page.keyboard.press("Alt+Shift+KeyS");
  await settle(page);
  await eventually(async () => (await bool())?.attrs?.["data-op"] === "subtract", "Alt+Shift+S makes a subtract group");
  const sub = await resultD();
  check(sub.length > 20, "the group draws its result");
  const g1 = (await bool())!;
  check(Math.abs(g1.w / zoom - 200) < 2 && Math.abs(g1.h / zoom - 140) < 2, `subtract hugs A (${g1.w / zoom}×${g1.h / zoom})`);
  const opGroup = panel.getByRole("radiogroup", { name: "Boolean operation" });
  await eventually(() => opGroup.isVisible(), "the Boolean section shows");
  await opGroup.getByRole("radio", { name: "Union" }).click();
  await settle(page);
  await eventually(async () => (await bool())?.attrs?.["data-op"] === "union", "the op switch changes the operation");
  const g2 = (await bool())!;
  check(g2.w / zoom > 270 && g2.h / zoom > 210, `union hugs both (${g2.w / zoom}×${g2.h / zoom})`);
  await eventually(async () => (await q('[data-shape="boolean"]'))?.attrs?.["data-name"] === "Union", "an automatic name follows the op");
  await page.keyboard.press(`${mod}+KeyZ`);
  await settle(page);
  await eventually(async () => (await bool())?.attrs?.["data-op"] === "subtract", "undo restores subtract");
  await eventually(async () => (await resultD()) === sub, "…and its result");

  // Live: move the circle inside the group, the result follows.
  await page.mouse.dblclick(at(260, 200).x, at(260, 200).y);
  await settle(page);
  await eventually(
    () => page.getByRole("treeitem", { name: "B div", selected: true }).count(),
    "double-click selects the circle in the group",
  );
  await page.keyboard.press("Shift+ArrowRight");
  await settle(page);
  await eventually(async () => (await resultD()) !== sub, "moving an operand updates the result live");
  await page.keyboard.press("Escape");
  await settle(page);

  // ---------- live modifiers on the boolean ----------
  await click(at(100, 100));
  const radius = panel.locator(`label${titled("Corner radius", true)} input`).first();
  await eventually(() => radius.isVisible(), "the Shape section offers corner radius");
  const before = await resultD();
  await radius.fill("16");
  await radius.press("Enter");
  await settle(page);
  await eventually(async () => (await bool())?.attrs?.["data-radius"] === "16", "corner radius is stored on the layer");
  await eventually(async () => (await resultD()) !== before && /[CQA]/i.test(await resultD()), "corners are rounded live");
  const offset = panel.locator(`label${titled("Offset:", true)} input`).first();
  await offset.fill("12");
  await offset.press("Enter");
  await settle(page);
  // The box stays on the shapes (like a stroke outside); the drawn outline grows past it.
  await eventually(async () => {
    const b = pathBounds(parsePath(await resultD()));
    return !!b && b.minX < -10 && b.maxX > g1.w / zoom + 10;
  }, "offset grows the outline");
  await eventually(() => panel.getByLabel("Offset corners").isVisible(), "offset shows its corner join");
  await page.screenshot({ path: join(out, "boolean-modifiers.png") });

  // ---------- flatten ----------
  await page.keyboard.press(`${mod}+KeyE`);
  await settle(page);
  await eventually(async () => !(await bool()), "Mod+E flattens the boolean");
  const flat = await q('[data-shape="vector"]');
  check(flat && flat.w / zoom > 220, "…into one vector the same size");
  check(flat && !flat.attrs["data-radius"] && !flat.attrs["data-offset"], "flatten bakes the modifiers in");

  // ---------- shape builder ----------
  await click(at(540, 100));
  await click(at(740, 240), ["Shift"]);
  await page.keyboard.press("Shift+M");
  await settle(page);
  await eventually(async () => (await page.locator(".shape-face").count()) >= 3, "the shape builder shows the regions");
  await page.screenshot({ path: join(out, "shape-builder.png") });
  await drag(at(560, 110), at(720, 230));
  await eventually(async () => !(await q('[data-name="C"]')) && !(await q('[data-name="D"]')), "dragging across regions merges them");
  await page.keyboard.press("Escape");
  await settle(page);

  // ---------- mask ----------
  await click(at(900, 600)); // nothing selected (the frame's background)
  await page.keyboard.press("Escape");
  await click(at(330, 520));
  await click(at(100, 420), ["Shift"]);
  await page.keyboard.press(`${mod}+Alt+KeyM`);
  await settle(page);
  const mask = await q("[data-mask]");
  check(mask?.attrs["data-mask"] === "alpha", "Mod+Alt+M makes a mask group");
  check(mask && /path\(/.test(mask.style), "the group clips to the mask's shape");
  check(mask && Math.abs(mask.w / zoom - 160) < 2, `the mask group hugs the mask (${mask && mask.w / zoom})`);
  const type = panel.getByRole("combobox", { name: "Mask", exact: true });
  await eventually(() => type.isVisible(), "the Mask section shows");
  await choose(type, "luminance");
  await settle(page);
  await eventually(async () => (await q("[data-mask]"))?.attrs["data-mask"] === "luminance", "the mask type changes");
  await panel.getByRole("button", { name: "Release" }).click();
  await settle(page);
  await eventually(async () => !(await q("[data-mask]")) && !!(await q('[data-name="Photo"]')), "release puts the layers back");

  // ---------- outline text (right-click menu) ----------
  await click(at(540, 440));
  await page.mouse.click(at(540, 440).x, at(540, 440).y, { button: "right" });
  await page.getByRole("menuitem", { name: "Outline text" }).click();
  await settle(page);
  await eventually(
    async () => !(await q('p[data-name="Word"]')) && !!(await q('[data-shape="vector"][data-name="Word"]')),
    "outline text makes a vector",
    15_000,
  );
  const word = await q('[data-shape="vector"][data-name="Word"]');
  check(
    word && Math.abs(word.w / zoom - 85) < 6 && word.h / zoom > 30,
    `the outline is the text's size (${word && word.w / zoom}×${word && word.h / zoom})`,
  );
  await page.screenshot({ path: join(out, "shape-tools.png") });

  // ---------- text in a boolean: its glyphs cut the shape, and stay cut ----------
  await click(at(940, 570));
  await click(at(820, 530), ["Shift"]);
  await page.keyboard.press("Alt+Shift+KeyS");
  await settle(page);
  await eventually(async () => parsePath(await resultD()).length >= 3, "the text's glyphs cut holes in the plate", 10_000);
  await page.waitForTimeout(800); // past the outline refresh after the change
  check(parsePath(await resultD()).length >= 3, "…and the holes stay after the text is measured again inside the group");
  check(((await q('[data-name="Label"]'))?.attrs["data-outline"] ?? "").length > 10, "the text keeps its outline inside the group");
});
