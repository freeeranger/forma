/**
 * Shapes and fills: ellipse, line and arrow tools (the shape menu, O / L / Shift+L), line ends
 * that drag, thin lines that are easy to click, the Line section (weight, dashes, arrowheads);
 * the fill editor (gradients with stops, images, several fills) and blend modes.
 */
import { join } from "node:path";
import { check, inFrames, settle, test, titled } from "./support/fixtures";

test("shapes, lines and the fill editor @browsers", async ({ call, editor: page, out }) => {
  await call("draw", {
    look: false,
    done: true,
    x: 0,
    y: 0,
    html: `<div data-name="Board" style="width: 900px; height: 600px; background: #ffffff; position: relative">
  <div data-name="Card" style="position: absolute; left: 520px; top: 60px; width: 300px; height: 200px; background: #e2e8f0; border-radius: 12px"></div>
  <div data-name="List" style="position: absolute; left: 520px; top: 320px; width: 300px; display: flex; flex-direction: column; gap: 12px; padding: 16px; background: #f8fafc">
    <p data-name="Item 1">One</p><p data-name="Item 2">Two</p>
  </div>
</div>`,
  });
  await settle(page);
  await page.keyboard.press("Shift+1");
  await settle(page);

  const q = (sel: string) => inFrames(page, sel);
  const board = (await q('[data-name="Board"]'))!;
  const zoom = board.w / 900;
  const at = (x: number, y: number) => ({ x: board.x + x * zoom, y: board.y + y * zoom });
  const drag = async (a: { x: number; y: number }, b: { x: number; y: number }, opts: { shift?: boolean } = {}) => {
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    if (opts.shift) await page.keyboard.down("Shift");
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
    await page.mouse.move(b.x, b.y, { steps: 4 });
    await page.mouse.up();
    if (opts.shift) await page.keyboard.up("Shift");
    await settle(page);
  };
  const panel = page.locator(".props-panel");
  const selectedName = () => page.locator(".layer-header input").first().inputValue();

  await test.step("the shape menu", async () => {
    await page.getByRole("button", { name: "Shape tools" }).click();
    await page.getByRole("menuitemcheckbox").first().waitFor();
    const items = await page.getByRole("menuitemcheckbox").allTextContents();
    check(
      ["Rectangle", "Line", "Arrow", "Ellipse"].every((n) => items.some((t) => t.includes(n))),
      `the shape menu lists rectangle, line, arrow and ellipse (${items.join(", ")})`,
    );
    await page.getByRole("menuitemcheckbox", { name: /Ellipse/ }).click();
    check(
      (await page.getByRole("button", { name: "Ellipse" }).getAttribute("aria-pressed")) === "true",
      "picking Ellipse makes it the toolbar's shape button, pressed",
    );
  });

  await test.step("ellipse", async () => {
    await drag(at(60, 60), at(200, 160), { shift: true });
    const ellipse = await q('[data-shape="ellipse"]');
    check(!!ellipse && /border-radius: 50%/.test(ellipse.style), "the ellipse tool draws a box with border-radius: 50%");
    check(
      !!ellipse && /width: 140px/.test(ellipse.style) && /height: 140px/.test(ellipse.style),
      `Shift draws a circle (${ellipse?.style})`,
    );
    check((await selectedName()) === "Ellipse", "…and selects it");
    check((await page.locator(".layer-row.is-selected svg.lucide-circle").count()) === 1, "the layer shows an ellipse icon");
  });

  await test.step("line", async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("l");
    await drag(at(60, 300), at(360, 300));
    const line = await q('[data-shape="line"]');
    check(
      !!line && /position: absolute/.test(line.style) && /width: 300px/.test(line.style) && /rotate: 0deg/.test(line.style),
      `the line tool draws a 300px line (${line?.style})`,
    );
    check(!!line && /<line[^>]*x2="100%"/.test(line.html), "…an SVG line across a box as tall as the stroke");
    check((await selectedName()) === "Line", "…and selects it");
    check((await page.locator(".line-end").count()) === 2, "a selected line has two end handles, not a box");
    const endHandle = (await page.locator(".line-end-end").boundingBox())!;
    await drag({ x: endHandle.x + 5, y: endHandle.y + 5 }, at(360, 400));
    const turned = (await q('[data-shape="line"]'))!;
    const angle = parseFloat(/rotate: (-?[\d.]+)deg/.exec(turned.style)?.[1] ?? "0");
    check(Math.abs(angle - 18.43) < 1, `dragging an end turns the line (${angle}°) and keeps the other end`);
    check(/left: 60px/.test(turned.style), "…the start stays put");
    await page.screenshot({ path: join(out, "shapes-line.png") });
  });

  await test.step("the Line section", async () => {
    check(await panel.getByRole("heading", { name: "Line" }).isVisible(), "a line has a Line section");
    check((await panel.getByRole("heading", { name: "Fill" }).count()) === 0, "…and no Fill section");
    await panel.getByRole("radio", { name: "Arrow at the end", exact: true }).click();
    await settle(page);
    const arrowed = (await q('[data-shape="line"]'))!;
    check(arrowed.attrs["data-heads"] === "end" && /<polyline/.test(arrowed.html), "an arrowhead at the end");
    const weight = panel.locator(`label${titled("Line weight")} input`);
    await weight.fill("4");
    await weight.press("Enter");
    await settle(page);
    const heavy = (await q('[data-shape="line"]'))!;
    check(/stroke-width: 4px/.test(heavy.style) && /height: 4px/.test(heavy.style), "the weight sets the stroke and the box height");
    check(/points="-16,-10 0,0 -16,10"/.test(heavy.html), "…and the arrowhead grows with it");
    await panel.locator(`label${titled("Dashes")} select`).selectOption("dashed");
    await settle(page);
    check(/stroke-dasharray: 12px 8px/.test((await q('[data-shape="line"]'))!.style), "dashes scale with the weight");
  });

  await test.step("thin lines are easy to click", async () => {
    // Nothing selected (a click inside a selected frame keeps the frame): click the empty canvas.
    await page.mouse.click(board.x - 40, board.y + 40);
    await settle(page);
    // The line's middle on screen: its box's center (turning keeps the center).
    const lineBox = (await q('[data-shape="line"]'))!;
    const mid = { x: lineBox.x + lineBox.w / 2, y: lineBox.y + lineBox.h / 2 };
    await page.mouse.click(mid.x + 1, mid.y - 3);
    await settle(page);
    check((await selectedName()) === "Line", `a click a few pixels off a thin line selects it (mid ${JSON.stringify(mid)})`);
  });

  await test.step("arrow, and a divider in auto layout", async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Shift+L");
    check((await page.getByRole("button", { name: "Arrow" }).getAttribute("aria-pressed")) === "true", "Shift+L picks the arrow tool");
    await drag(at(60, 450), at(260, 520));
    const arrow = await q('[data-heads="end"][data-name="Arrow"]');
    check(!!arrow && /<polyline/.test(arrow.html), "the arrow tool draws a line with an arrowhead");

    await page.keyboard.press("l");
    const list = (await q('[data-name="List"]'))!;
    await drag({ x: list.x + 20, y: list.y + list.h - 10 }, { x: list.x + 200, y: list.y + list.h - 10 });
    const divider = (await q('[data-name="List"] > [data-shape="line"]'))?.style ?? null;
    check(
      !!divider && !/position: absolute/.test(divider) && !/rotate/.test(divider),
      `a line drawn in auto layout is a divider in the flow (${divider})`,
    );
    check((await page.locator(".layer-row", { hasText: "svg" }).count()) === 0, "a line's insides don't show as layers");
  });

  const card = async () => (await q('[data-name="Card"]'))!.style;

  await test.step("gradients", async () => {
    await page.keyboard.press("Escape");
    await page.locator(".layer-row", { hasText: "Card" }).first().click();
    await panel.getByRole("button", { name: "Fill: edit" }).click();
    const pop = page.locator(".fill-popover");
    await pop.locator("select").first().selectOption("linear");
    await settle(page);
    check(
      /background: linear-gradient\(180deg, #e2e8f0 0%, #e2e8f000 100%\)/.test(await card()),
      `a solid fill turns into a gradient from its color (${await card()})`,
    );
    const barBox = (await pop.locator(".gradient-bar").boundingBox())!;
    await page.mouse.click(barBox.x + barBox.width / 2, barBox.y + barBox.height / 2);
    await settle(page);
    check(/0%, [^,]+ 50%, [^,]+ 100%\)/.test(await card()), "clicking the bar adds a stop there");
    const stop2 = pop.locator(".gradient-stop").nth(2);
    const sb = (await stop2.boundingBox())!;
    await drag({ x: sb.x + sb.width / 2, y: sb.y + sb.height / 2 }, { x: barBox.x + barBox.width * 0.25, y: sb.y + sb.height / 2 });
    check(/ 2[45](\.\d)?%/.test(await card()), `dragging a stop moves it (${await card()})`);
    const angle = pop.locator(`label${titled("Angle")} input`);
    await angle.fill("90");
    await angle.press("Enter");
    await settle(page);
    check(/linear-gradient\(90deg/.test(await card()), "the angle field turns the gradient");
    await pop.getByLabel("Stop color").fill("#7c3aed");
    await pop.getByLabel("Stop color").press("Enter");
    await settle(page);
    check(/#7c3aed/.test(await card()), "the selected stop's color can be typed");
    await stop2.focus();
    await page.keyboard.press("Delete");
    await settle(page);
    check(!/#7c3aed/.test(await card()) && (await card()).match(/%/g)!.length === 2, "Delete removes a stop");
    await page.screenshot({ path: join(out, "shapes-gradient.png") });
    await pop.locator("select").first().selectOption("radial");
    await settle(page);
    check(/radial-gradient\(/.test(await card()), "radial gradients");
    await page.keyboard.press("Escape");
  });

  await test.step("several fills, images", async () => {
    await panel.getByRole("button", { name: "Add fill" }).click();
    await settle(page);
    check(
      /background: linear-gradient\(#00000033, #00000033\), radial-gradient/.test(await card()),
      `adding a fill puts a solid layer on top (${await card()})`,
    );
    check((await panel.locator(".fill-row").count()) === 2, "two fill rows");
    await panel.getByRole("button", { name: "Fill 1: edit" }).click();
    await page.locator(".fill-popover select").first().selectOption("image");
    await settle(page);
    await page.locator(".fill-popover").getByLabel("src").fill("/assets/photo.png");
    await page.locator(".fill-popover").getByLabel("src").press("Enter");
    await settle(page);
    check(
      /url\(['"]\/assets\/photo.png['"]\) center \/ cover no-repeat, radial-gradient/.test(await card()),
      `an image fill: cover, centered (${await card()})`,
    );
    await page.locator(".fill-popover").getByRole("radio", { name: "Tile" }).click();
    await settle(page);
    check(/url\(['"]\/assets\/photo.png['"]\) repeat/.test(await card()), "…or tiled");
    await page.keyboard.press("Escape");
    await panel.getByRole("button", { name: "Remove fill 1" }).click();
    await settle(page);
    check(
      /^(?!.*url).*radial-gradient/.test(await card()) && (await panel.locator(".fill-row").count()) === 1,
      "removing a fill keeps the others",
    );
    await page.screenshot({ path: join(out, "shapes-fills.png") });
  });

  await test.step("blend mode", async () => {
    await panel.locator(`label${titled("Blend mode", true)} select`).selectOption("multiply");
    await settle(page);
    check(/mix-blend-mode: multiply/.test(await card()), "blend mode is mix-blend-mode");
  });
});
