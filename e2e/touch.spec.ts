/**
 * Fingers and pens on the canvas (canvas/touch.ts): pinch to zoom, one finger on empty canvas
 * pans, tap selects, drag moves, long press opens the menu, double tap edits text, and a second
 * finger never moves what the first one landed on. Pens drag like a mouse.
 * Input goes through the DevTools protocol, so it's Chromium only.
 */
import { join } from "node:path";
import { check, eventually, inFrames, settle, test } from "./support/fixtures";

test.use({ hasTouch: true });

type Pt = { x: number; y: number };

test("touch and pen on the canvas", async ({ call, editor: page, out }) => {
  await call("draw", {
    look: false,
    done: true,
    x: 0,
    y: 0,
    html: `<div data-name="Board" style="width: 800px; height: 600px; background: #fff; position: relative">
  <div data-name="Box" style="position: absolute; left: 100px; top: 100px; width: 200px; height: 150px; background: #6366f1"></div>
  <p data-name="Note" style="position: absolute; left: 400px; top: 100px; font-size: 32px">Hello there</p>
</div>`,
  });
  await page.keyboard.press("Shift+1");
  await settle(page);

  const cdp = await page.context().newCDPSession(page);
  /** `timestamp`: when it happened, for a speed that doesn't depend on this machine's. */
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", pts: Pt[], timestamp?: number) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map((p, id) => ({ x: p.x, y: p.y, id })), timestamp });
  /** One finger along a path, in steps; `flick`: lifted while it still moves. */
  const swipe = async (from: Pt, to: Pt, flick = false) => {
    const start = Date.now() / 1000;
    const at = (i: number) => (flick ? start + i * 0.012 : undefined);
    await touch("touchStart", [from], at(0));
    for (let i = 1; i <= 8; i++)
      await touch("touchMove", [{ x: from.x + ((to.x - from.x) * i) / 8, y: from.y + ((to.y - from.y) * i) / 8 }], at(i));
    if (!flick) await page.waitForTimeout(150);
    await touch("touchEnd", [], at(9));
    await settle(page);
  };
  const tap = async (p: Pt) => {
    await touch("touchStart", [p]);
    await touch("touchEnd", []);
  };
  const pen = async (type: "mousePressed" | "mouseMoved" | "mouseReleased", p: Pt, down = true) =>
    cdp.send("Input.dispatchMouseEvent", {
      type,
      x: p.x,
      y: p.y,
      button: type === "mouseMoved" && !down ? "none" : "left",
      buttons: down && type !== "mouseReleased" ? 1 : 0,
      clickCount: 1,
      pointerType: "pen",
    });

  const frameRect = () =>
    page.evaluate(() => {
      const r = document.querySelector(".frame-host")!.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    });
  const center = async (sel: string): Promise<Pt> => {
    const r = (await inFrames(page, sel))!;
    return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  };
  const box = async () => (await inFrames(page, '[data-name="Box"]'))!.style;
  const selected = async () => (await page.locator(".layer-row.is-selected").allTextContents()).join(",");

  await test.step("two fingers pinch to zoom; the first finger doesn't move the layer it landed on", async () => {
    const before = await frameRect();
    const b = await center('[data-name="Box"]');
    const c = { x: b.x + 60, y: b.y };
    // The first finger lands on Box, the second one 40px away; then they spread to 120px apart.
    await touch("touchStart", [{ x: c.x - 20, y: c.y }]);
    await touch("touchMove", [{ x: c.x - 22, y: c.y }]);
    await touch("touchStart", [
      { x: c.x - 22, y: c.y },
      { x: c.x + 20, y: c.y },
    ]);
    for (let i = 1; i <= 8; i++) {
      const half = 21 + (40 * i) / 8;
      await touch("touchMove", [
        { x: c.x - half, y: c.y },
        { x: c.x + half, y: c.y },
      ]);
    }
    await touch("touchEnd", [{ x: c.x - 61, y: c.y }]);
    await touch("touchEnd", []);
    await settle(page);
    const after = await frameRect();
    const ratio = after.w / before.w;
    check(Math.abs(ratio - 122 / 42) < 0.15, `zoomed by the fingers' spread (${ratio.toFixed(2)}×)`);
    const u0 = (c.x - before.x) / before.w;
    const u1 = (c.x - after.x) / after.w;
    check(Math.abs(u0 - u1) < 0.01, "…around the point between them");
    check(/left: 100px/.test(await box()) && /top: 100px/.test(await box()), "the layer under the first finger didn't move");
    await page.screenshot({ path: join(out, "touch-pinch.png") });
    await page.keyboard.press("Shift+1");
    await settle(page);
  });

  await test.step("tap selects, a finger drags a layer, a tap on empty canvas deselects", async () => {
    await tap(await center('[data-name="Box"]'));
    await eventually(async () => (await selected()).includes("Box"), "a tap selects the layer");
    const zoom = (await frameRect()).w / 800;
    const b = await center('[data-name="Box"]');
    await swipe(b, { x: b.x + 60 * zoom, y: b.y });
    check(/left: 160px/.test(await box()), `a finger drags it (${await box()})`);
    const fr = await frameRect();
    await tap({ x: fr.x - 30, y: fr.y + 40 });
    await eventually(async () => (await selected()) === "", "a tap on empty canvas deselects");
  });

  await test.step("one finger on empty canvas pans", async () => {
    const before = await frameRect();
    await swipe({ x: before.x - 30, y: before.y + 40 }, { x: before.x + 50, y: before.y + 100 });
    const after = await frameRect();
    // (From where the pan starts: a few pixels in, once it is one.)
    check(
      Math.abs(after.x - before.x - 80) <= 12 && Math.abs(after.y - before.y - 60) <= 10,
      `the canvas follows the finger (${after.x - before.x}, ${after.y - before.y})`,
    );
    check((await selected()) === "", "…and nothing gets selected");
    await swipe({ x: after.x - 30, y: after.y + 100 }, { x: after.x + 50, y: after.y + 100 }, true);
    await eventually(async () => (await frameRect()).x - after.x > 100, "a flick lets it run on");
    await page.waitForTimeout(1500);
    const far = (await frameRect()).x;
    await swipe({ x: far - 10, y: after.y + 100 }, { x: far - 10 - (far - before.x), y: after.y + 100 });
  });

  await test.step("long press opens the context menu", async () => {
    const b = await center('[data-name="Box"]');
    await touch("touchStart", [b]);
    await page.waitForTimeout(700);
    await touch("touchEnd", []);
    await eventually(() => page.getByRole("menu").isVisible(), "a long press opens the menu");
    check((await selected()).includes("Box"), "…for the layer under the finger");
    check(/left: 160px/.test(await box()), "…without moving it");
    await page.screenshot({ path: join(out, "touch-menu.png") });
    await page.keyboard.press("Escape");
    await settle(page);
  });

  await test.step("double tap edits text", async () => {
    const n = await center('[data-name="Note"]');
    await tap(n);
    await page.waitForTimeout(450);
    await tap(n);
    await page.waitForTimeout(80);
    await tap(n);
    await eventually(async () => (await page.locator(".frame-host [contenteditable]").count()) === 1, "a double tap on text edits it");
    await page.keyboard.press("Escape");
    await settle(page);
  });

  await test.step("a pen drags like a mouse", async () => {
    const b = await center('[data-name="Box"]');
    const zoom = (await frameRect()).w / 800;
    await pen("mousePressed", b);
    for (let i = 1; i <= 6; i++) await pen("mouseMoved", { x: b.x, y: b.y + (40 * zoom * i) / 6 });
    await pen("mouseReleased", { x: b.x, y: b.y + 40 * zoom });
    await settle(page);
    check(/top: 140px/.test(await box()), `the pen moved it (${await box()})`);
    // Hovering with the pen (no contact) shows what a tap would pick.
    await pen("mouseMoved", await center('[data-name="Note"]'), false);
    await eventually(() => page.locator(".hover-box").first().isVisible(), "pen hover highlights the layer");
  });
});
