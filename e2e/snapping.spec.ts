/**
 * Smart guides (editor/src/canvas/snapping.ts): moving snaps to edges and centers of every layer in
 * the frame (one line through all of them, with ×s), to equal gaps and to the middle between two
 * neighbors; resizing and drawing snap to neighbors' sizes; the square grid; Ctrl turns it off;
 * Alt shows the distances to the parent; frames on the canvas snap to layers inside other frames.
 */
import { check, inFrames, settle, test } from "./support/fixtures";

const R = "position: absolute; border-radius: 8px";

test("smart guides: alignment, equal spacing, sizes and the grid @browsers", async ({ call, editor: page }) => {
  await call("draw", {
    look: false,
    x: 0,
    y: 0,
    html: `<div data-name="Board" style="width: 900px; height: 700px; background: #ffffff; position: relative">
  <div data-name="Title" style="${R}; left: 80px; top: 40px; width: 380px; height: 28px; background: #e5e7eb"></div>
  <div data-name="Card A" style="${R}; left: 80px; top: 100px; width: 160px; height: 100px; background: #c7d2fe"></div>
  <div data-name="Card B" style="${R}; left: 300px; top: 100px; width: 160px; height: 100px; background: #c7d2fe"></div>
  <div data-name="Card C" style="${R}; left: 560px; top: 260px; width: 160px; height: 100px; background: #fbcfe8"></div>
  <div data-name="Left" style="${R}; left: 80px; top: 420px; width: 160px; height: 120px; background: #bbf7d0"></div>
  <div data-name="Right" style="${R}; left: 560px; top: 420px; width: 160px; height: 120px; background: #bbf7d0"></div>
  <div data-name="Middle" style="${R}; left: 330px; top: 250px; width: 120px; height: 60px; background: #fde68a"></div>
</div>`,
  });
  await call("draw", {
    look: false,
    x: 1000,
    y: 0,
    html: `<div data-name="Side" style="width: 360px; height: 300px; background: #ffffff; position: relative">
  <div data-name="Panel" style="${R}; left: 40px; top: 100px; width: 280px; height: 120px; background: #e0e7ff"></div>
</div>`,
  });
  await call("draw", {
    look: false,
    done: true,
    x: 1000,
    y: 420,
    html: `<div data-name="Grid" data-guides='[{"type":"grid","size":20,"color":"rgba(255, 0, 0, 0.12)"}]' style="width: 360px; height: 260px; background: #ffffff; position: relative">
  <div data-name="Tile" style="${R}; left: 47px; top: 53px; width: 80px; height: 60px; background: #fed7aa"></div>
</div>`,
  });
  await settle(page);
  await page.keyboard.press("Shift+1");
  await settle(page);

  const q = (name: string) => inFrames(page, `[data-name="${name}"]`);
  const board = (await q("Board"))!;
  const k = board.w / 900;
  const center = async (name: string) => {
    const r = (await q(name))!;
    return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  };
  /** Press, move by (dx, dy) layer px, and leave the button down (to look at the guides). */
  const hold = async (from: { x: number; y: number }, dx: number, dy: number) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + (dx * k) / 2, from.y + (dy * k) / 2, { steps: 4 });
    await page.mouse.move(from.x + dx * k, from.y + dy * k, { steps: 4 });
  };
  const release = async () => {
    await page.mouse.up();
    await settle(page);
  };
  // Undo, then select nothing (Escape goes to the parent first; a selected frame would be what drags).
  const undo = async () => {
    await page.keyboard.press("ControlOrMeta+z");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await settle(page);
  };
  const texts = (sel: string) => page.locator(sel).allTextContents();

  await test.step("equal spacing in a row, tops aligned", async () => {
    // Card B is 60 after Card A: Card C dropped about 60 after Card B lands exactly there.
    await hold(await center("Card C"), 520 - 560 + 3, 100 - 260 + 2);
    const gaps = await texts(".snap-gap-label");
    check(gaps.length === 2 && gaps.every((t) => t === "60"), `both 60px gaps are shown (${gaps.join(", ")})`);
    check((await page.locator(".snap-line").count()) >= 1, "…with the alignment lines");
    check((await page.locator(".snap-point").count()) >= 6, "…and an × where they meet each card");
    await release();
    const c = (await q("Card C"))!.style;
    check(/left: 520px/.test(c) && /top: 100px/.test(c), `Card C snapped to the equal gap and the cards' top (${c})`);
    check((await page.locator(".smart-guides").count()) === 0, "the guides go when the drag ends");
    await undo();
  });

  await test.step("exactly between two neighbors", async () => {
    await hold(await center("Middle"), 340 - 330 - 3, 450 - 250 + 3);
    const gaps = await texts(".snap-gap-label");
    check(gaps.length === 2 && gaps.every((t) => t === "100"), `equal gaps on both sides (${gaps.join(", ")})`);
    await release();
    const m = (await q("Middle"))!.style;
    check(/left: 340px/.test(m) && /top: 450px/.test(m), `Middle is centered between Left and Right (${m})`);
    await undo();
  });

  await test.step("one line through every layer on an edge, and distances", async () => {
    await hold(await center("Card C"), 80 - 560 + 3, 0);
    const lines = await page
      .locator(".snap-line")
      .evaluateAll((ls) => ls.map((l) => [Number(l.getAttribute("y1")), Number(l.getAttribute("y2"))]));
    const title = (await q("Title"))!;
    const left = (await q("Left"))!;
    const vp = (await page.locator(".viewport").boundingBox())!;
    check(
      lines.some(([a, b]) => Math.min(a, b) <= title.y - vp.y + 1 && Math.max(a, b) >= left.y + left.h - vp.y - 1),
      "the left-edge line runs from Title down to Left",
    );
    check(
      (await page.locator(".snap-distance, .snap-gap-label").count()) >= 1,
      "the gap to the nearest neighbor is shown (or the equal gaps)",
    );
    await release();
    check(/left: 80px/.test((await q("Card C"))!.style), "Card C snapped to the left column");
    await undo();
  });

  await test.step("Ctrl turns snapping off; Alt shows the distances to the frame", async () => {
    const from = await center("Card C");
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.keyboard.down("Control");
    await page.mouse.move(from.x + ((520 - 560 + 3) * k) / 2, from.y, { steps: 3 });
    await page.mouse.move(from.x + (520 - 560 + 3) * k, from.y + (100 - 260 + 2) * k, { steps: 3 });
    check((await page.locator(".smart-guides").count()) === 0, "no guides with Ctrl");
    await page.keyboard.up("Control");
    await page.mouse.up();
    await settle(page);
    check(!/left: 520px/.test((await q("Card C"))!.style), "…and no snapping");
    await undo();

    const c = await center("Card C");
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    await page.mouse.move(c.x + 8, c.y + 8, { steps: 2 });
    await page.keyboard.down("Alt");
    await page.mouse.move(c.x + 20 * k, c.y + 20 * k, { steps: 3 });
    const d = await page.locator(".snap-distance .guide-label").allTextContents();
    check(d.length === 4, `Alt: four distances to the frame's edges (${d.join(", ")})`);
    await page.keyboard.up("Alt");
    await release();
    await undo();
  });

  await test.step("resizing to a neighbor's width", async () => {
    const m = (await q("Middle"))!;
    await page.mouse.click(m.x + m.w / 2, m.y + m.h / 2);
    await settle(page);
    const h = (await page.locator(".handle-e").boundingBox())!;
    await hold({ x: h.x + h.width / 2, y: h.y + h.height / 2 }, 160 - 120 - 3, 0);
    const sizes = await texts(".snap-size-label");
    check(sizes.length >= 2 && sizes.every((t) => t === "160"), `same widths are marked (${sizes.join(", ")})`);
    await release();
    check(/width: 160px/.test((await q("Middle"))!.style), "Middle is as wide as the cards");
    await undo();
  });

  await test.step("drawing snaps its start and its size", async () => {
    await page.keyboard.press("r");
    const from = { x: board.x + 82 * k, y: board.y + 215 * k };
    await hold(from, 160 - 3, 120 + 2);
    check((await page.locator(".smart-guides").count()) === 1, "guides while drawing");
    await release();
    const drawn = (await q("Rectangle"))!.style;
    check(
      /left: 80px/.test(drawn) && /width: 160px/.test(drawn) && /height: 120px/.test(drawn),
      `the new rectangle starts on the column and matches the cards' size (${drawn})`,
    );
    await undo();
  });

  await test.step("the square grid", async () => {
    await hold(await center("Tile"), 33 + 2, 27 - 1);
    await release();
    const t = (await q("Tile"))!.style;
    check(/left: 80px/.test(t) && /top: 80px/.test(t), `the tile lands on the 20px grid (${t})`);
    await undo();
  });

  await test.step("a frame on the canvas lines up with a layer in another frame", async () => {
    const label = (await page.locator(".frame-label", { hasText: "Side" }).boundingBox())!;
    const side0 = (await q("Side"))!;
    await hold({ x: label.x + 8, y: label.y + label.height / 2 }, -40, 100 + 3);
    check((await page.locator(".snap-line").count()) >= 1, "a line to the cards' top");
    await release();
    const side = (await q("Side"))!;
    const card = (await q("Card A"))!;
    check(Math.abs(side.y - card.y) < 1 && side.y !== side0.y, "Side's top is on Card A's top");
  });
});
