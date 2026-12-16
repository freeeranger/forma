/**
 * Layout that's CSS underneath: constraints on absolute layers (and moving them keeps them),
 * min/max sizes, aspect ratio, padding per side, rotation; grid tracks and cells; breakpoints
 * (Tablet/Phone overrides, the frame drawn at that width, @media in exports) and states
 * (hover/pressed/focus).
 */
import { join } from "node:path";
import { check, eventually, settle, test, titled, choose, combo } from "./support/fixtures";

test("constraints, grid, breakpoints and states @browsers", async ({ call, editor: page, out }) => {
  const drawn = await call("draw", {
    look: false,
    done: true,
    x: 0,
    y: 0,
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
  await settle(page);

  const styleOf = (id: string) =>
    page.evaluate((id) => {
      const el = [...document.querySelectorAll(".frame-host")].map((h) => h.shadowRoot?.querySelector(`[data-id="${id}"]`)).find(Boolean) as
        | HTMLElement
        | undefined;
      return el?.getAttribute("style") ?? "";
    }, id);
  const attrOf = (id: string, name: string) =>
    page.evaluate(
      ([id, name]) => {
        const el = [...document.querySelectorAll(".frame-host")]
          .map((h) => h.shadowRoot?.querySelector(`[data-id="${id}"]`))
          .find(Boolean) as HTMLElement | undefined;
        return el?.getAttribute(name) ?? null;
      },
      [id, name],
    );
  const computed = (id: string, prop: string) =>
    page.evaluate(
      ([id, prop]) => {
        const el = [...document.querySelectorAll(".frame-host")]
          .map((h) => h.shadowRoot?.querySelector(`[data-id="${id}"]`))
          .find(Boolean) as HTMLElement | undefined;
        return el ? getComputedStyle(el).getPropertyValue(prop) : "";
      },
      [id, prop],
    );
  const rectOf = (id: string) =>
    page.evaluate((id) => {
      const el = [...document.querySelectorAll(".frame-host")].map((h) => h.shadowRoot?.querySelector(`[data-id="${id}"]`)).find(Boolean) as
        | HTMLElement
        | undefined;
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
    await settle(page);
  };
  const panel = page.locator(".props-panel");
  const field = (title: string) => panel.locator(`label${titled(title)} input, input[aria-label="${title}"]`).first();
  const setField = async (title: string, v: string) => {
    const f = field(title);
    await f.click();
    await f.fill(v);
    await f.press("Enter");
    await settle(page);
  };
  const constraint = (axis: "Horizontal" | "Vertical") => panel.locator(combo(`${axis} constraint`, true));

  // Fit the design into view, expanded layers.
  await page.keyboard.press("Shift+1");
  await settle(page);
  await page.locator(".layer-row", { hasText: "Page" }).first().click();
  await page.keyboard.press("ArrowRight").catch(() => {});
  await settle(page);

  let zoom = 1;

  await test.step("constraints", async () => {
    await select("Badge");
    check(
      (await panel.getByRole("button", { name: "Pin to right" }).getAttribute("aria-pressed")) === "true",
      "a layer with right: 40px reads as pinned to the right",
    );
    await panel.getByRole("button", { name: "Center horizontally" }).click();
    await settle(page);
    const centered = await styleOf(badge);
    check(
      /left: calc\(50% \+ 440px\)/.test(centered) && !/right:/.test(centered),
      `centering keeps the layer in place, in terms of the parent's center (${centered})`,
    );
    await choose(constraint("Horizontal"), "left-right");
    await settle(page);
    const stretched = await styleOf(badge);
    check(
      /left: 1040px/.test(stretched) && /right: 40px/.test(stretched) && !/width:/.test(stretched),
      `Left & right pins both sides and lets the width follow (${stretched})`,
    );
    // Moving keeps the constraint: drag the badge left by 100 screen px (Ctrl: no snapping, so it keeps its height).
    const r0 = (await rectOf(badge))!;
    await page.mouse.move(r0.x + r0.w / 2, r0.y + r0.h / 2);
    await page.mouse.down();
    await page.keyboard.down("Control");
    await page.mouse.move(r0.x + r0.w / 2 - 50, r0.y + r0.h / 2, { steps: 4 });
    await page.mouse.move(r0.x + r0.w / 2 - 100, r0.y + r0.h / 2 + 0.4, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.up("Control");
    await settle(page);
    const moved = await styleOf(badge);
    check(
      /left: \d+px/.test(moved) && /right: \d+px/.test(moved) && !/width:/.test(moved),
      `moving a stretched layer keeps it stretched (${moved})`,
    );
    await choose(constraint("Horizontal"), "scale");
    await settle(page);
    check(
      /left: [\d.]+%/.test(await styleOf(badge)) && /width: [\d.]+%/.test(await styleOf(badge)),
      "Scale writes the position and size in %",
    );
    await choose(constraint("Vertical"), "bottom");
    await settle(page);
    check(
      /bottom: 6(29|30|31)px/.test(await styleOf(badge)) && !/top:/.test(await styleOf(badge)),
      `Bottom pins to the bottom edge, keeping the place (${await styleOf(badge)})`,
    );
    // Resizing the frame: the badge keeps its distance from the bottom.
    await call("edit", { changes: [{ id: pageId, height: 800 }], look: false });
    await settle(page);
    const after = (await rectOf(badge))!;
    const frameR = (await rectOf(pageId))!;
    zoom = frameR.w / 1200;
    check(
      Math.abs((frameR.y + frameR.h - (after.y + after.h)) / zoom - 630) < 2,
      "…and stays 630px from the bottom when the frame gets taller",
    );
    await page.screenshot({ path: join(out, "responsive-constraints.png") });
  });

  await test.step("rotation", async () => {
    await setField("Rotation", "15");
    check(/rotate: 15deg/.test(await styleOf(badge)), "rotation is the CSS rotate property");
  });

  await test.step("min / max, aspect ratio", async () => {
    await select("Card A");
    await panel.getByRole("button", { name: "Add min or max size" }).click();
    await page.getByRole("menuitem", { name: "Max width" }).click();
    await settle(page);
    check(/max-width: \d+px/.test(await styleOf(cardA)), "Add min/max adds the limit at the current size");
    await setField("Max width", "150");
    check(Math.round(parseFloat(await computed(cardA, "width"))) === 150, "a max width limits a Fill layer");
    await panel.getByRole("button", { name: "Remove max width" }).click();
    await settle(page);
    check(!/max-width/.test(await styleOf(cardA)), "…and can be removed");
    await panel.getByRole("button", { name: "Lock aspect ratio" }).click();
    await settle(page);
    check(
      /aspect-ratio: [\d.]+ \/ 120/.test(await styleOf(cardA)) && !/height:/.test(await styleOf(cardA)),
      "locking the ratio sets aspect-ratio and lets the height follow",
    );
    await panel.getByRole("button", { name: "Unlock aspect ratio" }).click();
    await settle(page);
    check(!/aspect-ratio/.test(await styleOf(cardA)) && /height: 120px/.test(await styleOf(cardA)), "unlocking keeps the current height");
  });

  await test.step("padding per side", async () => {
    await select("Row");
    await panel.getByRole("button", { name: "Padding per side" }).click();
    await settle(page);
    await setField("Left padding", "48");
    check(/padding: 32px 32px 32px 48px/.test(await styleOf(row)), "padding per side writes all four sides");
    check(await panel.getByRole("button", { name: "Same padding on opposite sides" }).isVisible(), "uneven padding shows the four fields");
  });

  await test.step("grid", async () => {
    await panel.getByRole("radio", { name: "Grid" }).click();
    await settle(page);
    check(
      /display: grid/.test(await styleOf(row)) && /grid-template-columns: repeat\(3, 1fr\)/.test(await styleOf(row)),
      "switching a row of three to Grid makes three columns",
    );
    await setField("Columns", "4");
    check(/grid-template-columns: repeat\(4, 1fr\)/.test(await styleOf(row)), "the column count edits the tracks");
    await panel.getByLabel("Column 1 size").fill("200px");
    await panel.getByLabel("Column 1 size").press("Enter");
    await settle(page);
    check(/grid-template-columns: 200px 1fr 1fr 1fr/.test(await styleOf(row)), "each track's size can be edited");
    await setField("Gap between rows", "8");
    check(/row-gap: 8px/.test(await styleOf(row)), "row gap and column gap are separate");
    await page.screenshot({ path: join(out, "responsive-grid-panel.png") });
    check((await page.locator(".grid-track").count()) >= 4, "the canvas shows the grid's columns while it's selected");
    await select("Card A");
    check(await panel.getByRole("heading", { name: "Grid cell" }).isVisible(), "a grid child gets a Grid cell section");
    await setField("Columns the layer spans", "2");
    check(/grid-column: span 2/.test(await styleOf(cardA)), "span writes grid-column");
    await setField("Column the layer starts in (empty: next free cell)", "2");
    check(/grid-column: 2 \/ span 2/.test(await styleOf(cardA)), "start + span");
    await page.screenshot({ path: join(out, "responsive-grid-cell.png") });
  });

  await test.step("breakpoints", async () => {
    await select("Row");
    await panel.getByRole("radio", { name: /^Phone/ }).click();
    await settle(page);
    check(await page.locator(".target-note", { hasText: "Phone" }).isVisible(), "picking Phone says edits apply only at that size");
    await eventually(async () => Math.round((await rectOf(pageId))!.w / zoom) === 390, "the frame is drawn at the phone's width");
    check(await page.locator(".frame-breakpoint", { hasText: "Phone · 390" }).isVisible(), "…and its name says so");
    await setField("Columns", "1");
    check(/grid-template-columns: 200px 1fr 1fr 1fr/.test(await styleOf(row)), "the base styles are untouched");
    check(/grid-template-columns: 1fr/.test((await attrOf(row, "data-style-phone")) ?? ""), "the phone's columns go into data-style-phone");
    // (Card A's "2 / span 2" adds implicit tracks after it; the explicit one takes the width.)
    check(
      parseFloat((await computed(row, "grid-template-columns")).split(" ")[0]) > 300,
      "…and the canvas shows one full-width column at phone width",
    );
    await page.screenshot({ path: join(out, "responsive-phone.png") });
    await panel.getByRole("button", { name: "Back to all sizes" }).click();
    await settle(page);
    await eventually(
      async () => Math.round((await rectOf(pageId))!.w / zoom) === 1200,
      "back to all sizes: the frame is its own width again",
    );
    check((await computed(row, "grid-template-columns")).split(" ").length === 4, "…with four columns");
    check(
      (await panel.getByRole("radio", { name: /Phone.*has styles/ }).count()) === 1,
      "the Phone button marks layers that have phone styles",
    );
    // The export has the media query.
    const code = await call("export_code", { id: pageId, mode: "classes" });
    check(
      /@media \(max-width: 767px\)\s*\{\s*\.row \{[^}]*grid-template-columns: 1fr/.test(code),
      "exported code has the phone styles in @media (max-width: 767px)",
    );
    check(!/data-style-/.test(code), "…and no data-style attributes");
  });

  await test.step("states", async () => {
    await select("CTA");
    await choose(panel.locator(combo("Style a state", true)), "hover");
    await settle(page);
    check(await page.locator(".target-note", { hasText: "Hover" }).isVisible(), "picking Hover says what it means");
    check((await attrOf(cta, "data-show-state")) === "hover", "the canvas shows the layer in that state");
    const fill = panel.getByRole("textbox", { name: "Fill", exact: true });
    await panel.getByRole("heading", { name: "Fill" }).scrollIntoViewIfNeeded();
    await fill.click();
    await fill.fill("#1d4ed8");
    await fill.press("Enter");
    await settle(page);
    check(/background: #1d4ed8/.test((await attrOf(cta, "data-style-hover")) ?? ""), "the fill goes into data-style-hover");
    check(/background: #2563eb/.test(await styleOf(cta)), "…not the base fill");
    check((await computed(cta, "background-color")) === "rgb(29, 78, 216)", "…and the canvas shows it while Hover is picked");
    await page.screenshot({ path: join(out, "responsive-hover.png") });
    // A state at a size: Phone with Hover still picked edits the hover look on phones.
    await panel.getByRole("radio", { name: /^Phone/ }).click();
    await settle(page);
    check(await page.locator(".target-note", { hasText: "Phone · Hover" }).isVisible(), "Phone and Hover together: Phone · Hover");
    await eventually(async () => Math.round((await rectOf(pageId))!.w / zoom) === 390, "…drawn at the phone's width");
    check((await attrOf(cta, "data-show-state")) === "hover", "…still in the hover state");
    check((await computed(cta, "background-color")) === "rgb(29, 78, 216)", "…showing the hover fill, which applies on phones too");
    await fill.click();
    await fill.fill("#1e3a8a");
    await fill.press("Enter");
    await settle(page);
    check(/background: #1e3a8a/.test((await attrOf(cta, "data-style-phone-hover")) ?? ""), "the fill goes into data-style-phone-hover");
    check(/background: #1d4ed8/.test((await attrOf(cta, "data-style-hover")) ?? ""), "…and the hover look elsewhere stays");
    check((await computed(cta, "background-color")) === "rgb(30, 58, 138)", "…and the canvas shows the phone's hover look");
    await page.screenshot({ path: join(out, "responsive-phone-hover.png") });
    await panel.getByRole("radio", { name: "All sizes" }).click();
    await settle(page);
    check((await computed(cta, "background-color")) === "rgb(29, 78, 216)", "All sizes keeps Hover: the wide hover look");
    const hoverCode = await call("export_code", { id: pageId, mode: "classes" });
    check(
      /@media \(max-width: 767px\)\s*\{[^@]*\.cta:hover \{\s*background: #1e3a8a;/.test(hoverCode),
      "exported code has the phone hover inside @media",
    );
    await panel.getByRole("button", { name: "Back to all sizes" }).click();
    await settle(page);
    check((await computed(cta, "background-color")) === "rgb(37, 99, 235)", "back to all sizes: the resting look");
    const ctaCode = await call("export_code", { id: pageId, mode: "inline" });
    check(/\.cta:hover \{\s*background: #1d4ed8 !important;/.test(ctaCode), "inline export: the hover rule beats the inline style");
  });

  await test.step("the agent's edit takes styles for one breakpoint or state at a time", async () => {
    const viaTool = await call("edit", { changes: [{ id: cardA, at: { tablet: { gap: "12px" } } }], look: false });
    await settle(page);
    check(
      !/error|invalid/i.test(viaTool) && /gap: 12px/.test((await attrOf(cardA, "data-style-tablet")) ?? ""),
      `edit's at takes just one breakpoint (${viaTool.slice(0, 80)})`,
    );
  });
});
