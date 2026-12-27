/**
 * Free layers: on the empty canvas, the text, arrow, rectangle tools put the layer on the canvas itself,
 * not in a new frame (no frame label, no background). It selects and moves like any layer, goes into a
 * frame when dragged onto one and comes back out, keeps its text editable, and is saved as such.
 */
import { join } from "node:path";
import { check, inFrames, settle, test } from "./support/fixtures";

test("text, arrows and shapes straight on the canvas, outside frames", async ({ call, editor: page, out }) => {
  // Two frames with empty canvas between them: the free layers go there.
  await call("draw", {
    look: false,
    done: true,
    x: 0,
    y: 0,
    html: `<div data-name="Board" style="width: 400px; height: 300px; background: #ffffff; position: relative"></div>`,
  });
  await call("draw", { look: false, done: true, x: 0, y: 700, html: `<div data-name="Below" style="width: 400px; height: 100px"></div>` });
  await settle(page);
  await page.keyboard.press("Shift+1");
  await settle(page);

  const q = (sel: string) => inFrames(page, sel);
  const board = (await q('[data-name="Board"]'))!;
  const zoom = board.w / 400;
  const at = (x: number, y: number) => ({ x: board.x + x * zoom, y: board.y + y * zoom });
  const drag = async (a: { x: number; y: number }, b: { x: number; y: number }) => {
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
    await page.mouse.move(b.x, b.y, { steps: 4 });
    await page.mouse.up();
    await settle(page);
  };
  const labels = () => page.locator(".frame-label").allTextContents();

  await test.step("the text tool on the empty canvas", async () => {
    await page.keyboard.press("t");
    await page.mouse.click(at(20, 400).x, at(20, 400).y);
    await settle(page);
    await page.keyboard.type("A note");
    await page.keyboard.press("Escape");
    await settle(page);
    const text = await q('p[data-free][data-name="Text"]');
    check(!!text && text.html.includes("A note"), `a text goes on the canvas by itself (${text?.html})`);
    check(!(await labels()).includes("Text"), "…with no frame label");
    check(!!text && text.w < 200, `…as wide as its text (${text?.w})`);
    check((await page.locator(".layer-row", { hasText: "Text" }).count()) === 1, "…listed in Layers");
  });

  await test.step("an arrow and a rectangle", async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Shift+L");
    await drag(at(20, 500), at(220, 560));
    const arrow = await q('[data-free][data-shape="line"][data-heads="end"]');
    check(!!arrow, "the arrow tool on the empty canvas draws a free arrow");
    await page.keyboard.press("Escape");
    await page.keyboard.press("r");
    await drag(at(260, 420), at(360, 520));
    const rect = await q('[data-free][data-name="Rectangle"]');
    check(
      !!rect && /width: 100px/.test(rect.style) && !/overflow/.test(rect.style),
      `…and a rectangle is a rectangle, not a frame (${rect?.style})`,
    );
    check(!(await labels()).some((l) => l === "Arrow" || l === "Rectangle"), "…neither has a frame label");
    // Copied and pasted while it's selected.
    const rects = page.locator(".layer-row", { hasText: "Rectangle" });
    await page.keyboard.press("ControlOrMeta+C");
    await page.keyboard.press("ControlOrMeta+V");
    await settle(page);
    check((await rects.count()) === 2, "a copy of it goes on the canvas too");
    await page.keyboard.press("ControlOrMeta+Z");
    await settle(page);
    check((await rects.count()) === 1, "…and away with undo");
    await page.keyboard.press("Escape");
    await settle(page);
    await page.screenshot({ path: join(out, "free-layers.png") });
  });

  await test.step("into a frame and back out", async () => {
    const text = (await q('[data-free][data-name="Text"]'))!;
    // Pressed off its middle: at this zoom the side handles sit over a short text's middle.
    const grip = { x: text.x + text.w / 4, y: text.y + text.h / 2 };
    await page.mouse.click(grip.x, grip.y);
    await drag(grip, at(100, 100));
    const inside = await q('[data-name="Board"] [data-name="Text"]');
    check(!!inside && !("data-free" in inside.attrs), "dragged onto a frame, it goes into it");
    check(!!inside && /position: absolute/.test(inside.style), "…placed where it was dropped");
    const now = (await q('[data-name="Text"]'))!;
    await drag({ x: now.x + now.w / 4, y: now.y + now.h / 2 }, at(100, 420));
    const out2 = await q('[data-free][data-name="Text"]');
    check(!!out2 && !/position: absolute/.test(out2.style), "dragged out onto the canvas, it's on the canvas by itself again");
  });

  await test.step("still a text", async () => {
    const text = (await q('[data-free][data-name="Text"]'))!;
    await page.mouse.dblclick(text.x + text.w / 4, text.y + text.h / 2);
    await settle(page);
    await page.keyboard.press("End");
    await page.keyboard.type("!");
    await page.keyboard.press("Escape");
    await settle(page);
    check((await q('[data-free][data-name="Text"]'))?.html.includes("A note!"), "a double-click edits its text");
    await page.mouse.click(text.x + text.w / 4, text.y + text.h / 2);
    await settle(page);
    check((await page.locator(".props-panel").getByText("Typography").count()) > 0, "…and it has the Typography section");
    check((await page.locator(".props-panel").getByText("Hug content height").count()) === 0, "…not the frame's");
  });

  await test.step("saved", async () => {
    await page.reload();
    await page.waitForSelector(".status.is-on");
    await settle(page);
    check(
      !!(await q('[data-free][data-name="Rectangle"]')) && !!(await q('[data-free][data-name="Text"]')),
      "free layers come back after a reload",
    );
    check((await call("outline")).includes("on the canvas at"), "the AI's outline says they're on the canvas");
  });
});
