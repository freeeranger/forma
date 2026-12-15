/**
 * The everyday tools: Alt+drag and smart duplicate, multi-select resize, the scale tool (K), rotate,
 * math and relative values in number fields, copy/paste properties, flip, hide (Mod+Shift+H), frame
 * selection, select matching, tidy up, the eyedropper, layer search, batch rename, rulers and guides,
 * outlines (Mod+Y) and find and replace.
 */
import type { Page } from "@playwright/test";
import { check, eventually, inFrames, settle, test } from "./support/fixtures";

const R = "position: absolute; border-radius: 8px";

const BOARD = `<div data-name="Board" style="width: 900px; height: 600px; background: #ffffff; position: relative">
  <div data-name="A" style="${R}; left: 40px; top: 40px; width: 100px; height: 80px; background: #c7d2fe"></div>
  <div data-name="B" style="${R}; left: 200px; top: 40px; width: 100px; height: 80px; background: #fbcfe8"></div>
  <div data-name="C" style="${R}; left: 360px; top: 40px; width: 100px; height: 80px; background: #c7d2fe"></div>
  <p data-name="Label" style="position: absolute; left: 600px; top: 420px; margin: 0; font-size: 16px; color: #111827">Hello world</p>
</div>`;

/** Every layer with that name, across the frames: its style and box. */
const all = (page: Page, name: string) =>
  page.evaluate((name) => {
    const out: { style: string; x: number; y: number; w: number; h: number }[] = [];
    for (const h of document.querySelectorAll(".frame-host"))
      for (const el of h.shadowRoot?.querySelectorAll(`[data-name="${name}"]`) ?? []) {
        const r = el.getBoundingClientRect();
        out.push({ style: el.getAttribute("style") ?? "", x: r.x, y: r.y, w: r.width, h: r.height });
      }
    return out;
  }, name);

const px = (style: string, prop: string) => Number(new RegExp(`(?:^|;)\\s*${prop}:\\s*(-?[\\d.]+)px`).exec(style)?.[1] ?? NaN);

async function setup(call: (n: string, a?: Record<string, unknown>) => Promise<string>, page: Page) {
  await call("draw", { look: false, done: true, x: 0, y: 0, html: BOARD });
  await settle(page);
  await page.keyboard.press("Shift+1");
  await settle(page);
  const q = async (name: string) => (await inFrames(page, `[data-name="${name}"]`))!;
  const k = (await q("Board")).w / 900;
  const center = async (name: string) => {
    const r = await q(name);
    return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  };
  const select = async (...names: string[]) => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    for (const [i, n] of names.entries()) {
      const c = await center(n);
      if (i) await page.keyboard.down("Shift");
      await page.mouse.click(c.x, c.y);
      if (i) await page.keyboard.up("Shift");
    }
    await settle(page);
  };
  const drag = async (from: { x: number; y: number }, dx: number, dy: number) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + (dx * k) / 2, from.y + (dy * k) / 2, { steps: 4 });
    await page.mouse.move(from.x + dx * k, from.y + dy * k, { steps: 4 });
    await page.mouse.up();
    await settle(page);
  };
  const undo = async () => {
    await page.keyboard.press("ControlOrMeta+z");
    await settle(page);
  };
  const selectedCount = () => page.locator(".layer-row.is-selected").count();
  return { q, k, center, select, drag, undo, selectedCount };
}

test("duplicate, transform and rotate @browsers", async ({ call, editor: page }) => {
  const { q, center, select, drag, undo, k } = await setup(call, page);

  await test.step("Alt+drag copies; Mod+D repeats the step", async () => {
    await select("A");
    await page.keyboard.down("Alt");
    await drag(await center("A"), 0, 150);
    await page.keyboard.up("Alt");
    let tops = (await all(page, "A")).map((a) => px(a.style, "top")).sort((a, b) => a - b);
    check(tops.length === 2 && tops[0] === 40 && Math.abs(tops[1] - 190) <= 4, `the original stays and a copy lands below (${tops})`);
    await page.keyboard.press("ControlOrMeta+d");
    await settle(page);
    tops = (await all(page, "A")).map((a) => px(a.style, "top")).sort((a, b) => a - b);
    check(tops.length === 3 && tops[2] - tops[1] === tops[1] - tops[0], `smart duplicate keeps the same step (${tops})`);
    await undo();
    await undo();
    check((await all(page, "A")).length === 1, "undo takes both copies away, one step each");
  });

  await test.step("resizing two layers scales them together", async () => {
    await select("A", "B");
    const se = page.locator('[data-handle="se"]');
    check((await se.count()) === 1, "one set of handles around the selection");
    const h = (await se.boundingBox())!;
    await drag({ x: h.x + h.width / 2, y: h.y + h.height / 2 }, 52, 0);
    const a = (await q("A")).style;
    const b = (await q("B")).style;
    check(px(a, "width") > 110 && px(b, "width") > 110, `both widths grow (${px(a, "width")}, ${px(b, "width")})`);
    check(px(b, "left") > 210, `B moves right with the union box (${px(b, "left")})`);
    await undo();
    check(px((await q("B")).style, "width") === 100, "one undo restores both");
  });

  await test.step("the scale tool (K) scales size and contents together", async () => {
    await select("B");
    await page.keyboard.press("k");
    const h = (await page.locator('[data-handle="se"]').boundingBox())!;
    await drag({ x: h.x + h.width / 2, y: h.y + h.height / 2 }, 100, 10);
    const b = (await q("B")).style;
    check(Math.abs(px(b, "width") - 200) <= 2 && Math.abs(px(b, "height") - 160) <= 2, `B keeps its ratio at twice the size (${b})`);
    check(px(b, "border-radius") >= 15, `and its corner radius scales too (${b})`);
    await page.keyboard.press("v");
    await undo();
  });

  await test.step("dragging just outside a corner rotates; Shift snaps to 15°", async () => {
    await select("C");
    const zone = page.locator("[data-rotate]").first();
    check((await zone.count()) === 1, "rotate zones sit outside the corners");
    const z = (await zone.boundingBox())!;
    const c = await center("C");
    await page.mouse.move(z.x + z.width / 2, z.y + z.height / 2);
    await page.mouse.down();
    await page.keyboard.down("Shift");
    // A quarter turn around the center.
    const vx = z.x + z.width / 2 - c.x;
    const vy = z.y + z.height / 2 - c.y;
    await page.mouse.move(c.x - vy * 0.7, c.y + vx * 0.7, { steps: 4 });
    await page.mouse.move(c.x - vy, c.y + vx, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.up("Shift");
    await settle(page);
    const deg = Number(/rotate:\s*(-?[\d.]+)deg/.exec((await q("C")).style)?.[1]);
    check(Number.isFinite(deg) && deg % 15 === 0 && Math.abs(Math.abs(deg) - 90) <= 15, `C turned by about 90°, a multiple of 15 (${deg})`);
    await undo();
  });

  await test.step("number fields take math and relative values", async () => {
    await select("A", "C");
    const w = page.locator("label:has(> span:text-is('W')) input").first();
    await w.fill("+20");
    await w.press("Enter");
    await settle(page);
    check(px((await q("A")).style, "width") === 120 && px((await q("C")).style, "width") === 120, "+20 adds to each layer");
    await select("B");
    await w.fill("50*3");
    await w.press("Enter");
    await settle(page);
    check(px((await q("B")).style, "width") === 150, "50*3 is 150");
  });

  await test.step("a frame's width from the panel resizes its box on the canvas", async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.locator(".layer-row", { hasText: "Board" }).first().click();
    const w = page.locator("label:has(> span:text-is('W')) input").first();
    await w.fill("600");
    await w.press("Enter");
    await settle(page);
    const host = await page.evaluate(() => {
      for (const h of document.querySelectorAll(".frame-host"))
        if (h.shadowRoot?.querySelector('[data-name="Board"]')) return h.getBoundingClientRect().width;
      return 0;
    });
    check(Math.abs(host - 600 * k) <= 1, `the frame's host is 600 wide too (${host / k})`);
  });
});

test("object commands: properties, flip, hide, frame, matching, tidy @browsers", async ({ call, editor: page }) => {
  const { q, select, undo, selectedCount } = await setup(call, page);

  await test.step("copy and paste properties", async () => {
    await select("B");
    await page.keyboard.press("ControlOrMeta+Alt+c");
    await select("A");
    await page.keyboard.press("ControlOrMeta+Alt+v");
    await settle(page);
    const a = (await q("A")).style;
    check(/#fbcfe8/.test(a), `A takes B's fill (${a})`);
    check(px(a, "left") === 40, "but keeps its own position");
    await undo();
  });

  await test.step("flip and hide", async () => {
    await select("A");
    await page.keyboard.press("Shift+h");
    await settle(page);
    check(/scale:\s*-1 1/.test((await q("A")).style), "Shift+H flips horizontally");
    await page.keyboard.press("Shift+v");
    await settle(page);
    check(/scale:\s*-1 -1/.test((await q("A")).style), "Shift+V flips vertically");
    await undo();
    await undo();
    await page.keyboard.press("ControlOrMeta+Shift+h");
    await settle(page);
    check("hidden" in (await q("A")).attrs || /display:\s*none/.test((await q("A")).style), "Mod+Shift+H hides");
    await page.keyboard.press("ControlOrMeta+Shift+h");
    await settle(page);
  });

  await test.step("select matching layers", async () => {
    await select("A");
    await page.keyboard.press("ControlOrMeta+Alt+a");
    await settle(page);
    check((await selectedCount()) === 2, `A and C match (${await selectedCount()} selected)`);
  });

  await test.step("frame selection wraps the layers in a clipping frame", async () => {
    await select("A", "B");
    await page.keyboard.press("ControlOrMeta+Alt+g");
    await settle(page);
    const f = await inFrames(page, '[data-name="Frame"]');
    check(f && /overflow:\s*hidden/.test(f.style), `a "Frame" wraps them (${f?.style})`);
    check(f && /data-name="A"/.test(f.html) && /data-name="B"/.test(f.html), "with A and B inside");
    await undo();
  });

  await test.step("tidy up spaces a row evenly", async () => {
    // Uneven gaps: B nudged right.
    await select("B");
    for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+ArrowRight");
    await select("A", "B", "C");
    await page.keyboard.press("ControlOrMeta+Alt+t");
    await settle(page);
    const [a, b, c] = await Promise.all(["A", "B", "C"].map(async (n) => (await q(n)).style));
    const g1 = px(b, "left") - (px(a, "left") + 100);
    const g2 = px(c, "left") - (px(b, "left") + 100);
    check(g1 === g2 && px(a, "top") === px(b, "top"), `equal gaps (${g1}, ${g2}) on one row`);
  });

  await test.step("the eyedropper takes a layer's color", async () => {
    // The fallback when the browser can't sample the screen.
    await page.evaluate(() => delete (window as { EyeDropper?: unknown }).EyeDropper);
    await select("A");
    await page.keyboard.press("i");
    const b = (await q("B"))!;
    await page.mouse.click(b.x + b.w / 2, b.y + b.h / 2);
    await settle(page);
    check(/#fbcfe8/.test((await q("A")).style), `A takes B's color (${(await q("A")).style})`);
    check((await selectedCount()) === 1, "and A stays selected");
  });
});

test("layers, rulers, outlines and find @browsers", async ({ call, editor: page }) => {
  const { q, select, k } = await setup(call, page);

  await test.step("layer search filters the tree", async () => {
    await page.getByRole("button", { name: /search layers/i }).click();
    await page.locator(".layer-search input").fill("lab");
    await eventually(async () => (await page.locator(".layer-row", { hasText: "Label" }).count()) === 1, "Label is listed");
    check((await page.locator(".layer-row", { hasText: /^B$/ }).count()) === 0, "B is filtered out");
    await page.locator(".layer-search input").press("Escape");
  });

  await test.step("batch rename", async () => {
    await select("A", "B", "C");
    await page.keyboard.press("F2");
    await page.locator(".rename-to").fill("Tile $n");
    check((await page.locator(".rename-preview li").count()) === 3, "a preview of the three names");
    await page.getByRole("button", { name: /^Rename/ }).click();
    await settle(page);
    for (const n of ["Tile 1", "Tile 2", "Tile 3"]) check(await inFrames(page, `[data-name="${n}"]`), `${n} exists`);
  });

  await test.step("rulers and a guide that sticks around", async () => {
    await page.keyboard.press("Shift+r");
    await eventually(async () => (await page.locator(".ruler-top").count()) === 1, "Shift+R shows the rulers");
    const top = (await page.locator(".ruler-top").boundingBox())!;
    const board = await q("Board");
    const y = board.y + 300 * k;
    await page.mouse.move(top.x + 200, top.y + top.height / 2);
    await page.mouse.down();
    await page.mouse.move(top.x + 200, y, { steps: 6 });
    await page.mouse.up();
    await eventually(async () => (await page.locator(".ruler-guide.is-horizontal").count()) === 1, "a horizontal guide is placed");
    await page.reload();
    await settle(page);
    await eventually(async () => (await page.locator(".ruler-guide.is-horizontal").count()) === 1, "the guide is saved with the page");
  });

  await test.step("outline mode", async () => {
    await page.keyboard.press("ControlOrMeta+y");
    await eventually(async () => (await page.locator(".frame-host[data-outlines]").count()) > 0, "Mod+Y shows outlines");
    await page.keyboard.press("ControlOrMeta+y");
    await eventually(async () => (await page.locator(".frame-host[data-outlines]").count()) === 0, "and again turns them off");
  });

  await test.step("find and replace text", async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("ControlOrMeta+f");
    await page.getByLabel("Find", { exact: true }).fill("hello");
    await eventually(async () => /1 of 1/.test((await page.locator(".find-count").textContent()) ?? ""), "one match");
    await page.getByLabel("Replace with").fill("Goodbye");
    await page.getByRole("button", { name: "All", exact: true }).click();
    await settle(page);
    check(/Goodbye world/.test((await q("Label")).html), "the text is replaced");
  });
});
