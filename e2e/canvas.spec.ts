/**
 * Canvas editing polish: align and distribute (every action, by shortcut, the Design tab's align
 * row, the right-click menu and quick actions; positions read from disk; one undo step each), what
 * happens for layers in auto layout or normal flow, and export (PNG / JPG / PDF signatures, scale,
 * a zip for several layers, the Export section and Mod+Shift+E). Screenshots of the Design tab,
 * light and dark.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Locator } from "@playwright/test";
import { check, eventually as eventually5s, expect, openEditor, settle, test, choose } from "./support/fixtures";

test.use({ viewport: { width: 1400, height: 860 } });

// This suite's waits were 4s.
const eventually = (pred: () => unknown, what: string, ms = 4000) => eventually5s(pred, what, ms);

const box = (name: string, l: number, t: number, w: number, h: number, color: string) =>
  `<div data-name="${name}" style="position: absolute; left: ${l}px; top: ${t}px; width: ${w}px; height: ${h}px; background: ${color}"></div>`;

test("align, distribute and export @browsers", async ({ call, page, server, out }) => {
  const dir = server.design;
  const base = server.url;

  // ---------- reading the design from disk ----------
  const framesHtml = () =>
    readdirSync(join(dir, "frames"))
      .map((f) => readFileSync(join(dir, "frames", f), "utf8"))
      .join("\n");
  /** A layer's inline style on disk, as a map. */
  function styleOnDisk(name: string): Record<string, string> {
    const tag = new RegExp(`<[^>]*data-name="${name}"[^>]*>`).exec(framesHtml())?.[0] ?? "";
    const style = /style="([^"]*)"/.exec(tag)?.[1] ?? "";
    return Object.fromEntries(
      style
        .split(";")
        .map((d) => d.split(":").map((s) => s.trim()))
        .filter((p) => p[0])
        .map(([k, ...v]) => [k, v.join(":")]),
    );
  }
  /** A frame's canvas position on disk. */
  function frameOnDisk(name: string): { x: number; y: number } {
    const id = new RegExp(`data-id="(\\w+)" data-frame data-name="${name}"`).exec(framesHtml())?.[1];
    const f = (JSON.parse(readFileSync(join(dir, "forma.json"), "utf8")) as { frames: { id: string; x: number; y: number }[] }).frames.find(
      (x) => x.id === id,
    );
    return { x: f?.x ?? NaN, y: f?.y ?? NaN };
  }
  const pos = (name: string) => {
    const s = styleOnDisk(name);
    return { left: s.left, top: s.top, right: s.right, bottom: s.bottom };
  };

  // ---------- the design ----------
  const draw = (html: string, x: number, y: number) => call("draw", { look: false, html, x, y });
  await draw(
    `<div data-name="Board" style="position: relative; width: 800px; height: 500px; background: #f8fafc">
  ${box("A", 40, 40, 100, 60, "#f87171")}${box("B", 300, 120, 50, 100, "#60a5fa")}${box("C", 500, 300, 80, 40, "#34d399")}
  <div data-name="R" style="position: absolute; right: 20px; bottom: 20px; width: 40px; height: 40px; background: #a78bfa"></div>
</div>`,
    0,
    0,
  );
  await draw(
    `<div data-name="Stack" style="display: flex; flex-direction: column; gap: 8px; width: 300px; height: 300px; background: #fff">
  <div data-name="Item 1" style="width: 100px; height: 40px; background: #fbbf24"></div>
  <div data-name="Item 2" style="width: 100px; height: 40px; background: #fb923c"></div>
</div>`,
    900,
    0,
  );
  await draw(
    `<div data-name="Single" style="display: flex; width: 300px; height: 100px; background: #fff">
  <div data-name="Only" style="width: 60px; height: 40px; background: #22d3ee"></div>
</div>`,
    900,
    400,
  );
  await draw(
    `<div data-name="Flow" style="width: 200px; background: #fff"><p data-name="Para" style="margin: 0">Some text in normal flow</p></div>`,
    1600,
    0,
  );

  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await openEditor(page, base);
  await eventually(async () => (await page.locator(".frame-host").count()) === 4, "the test design renders");
  await settle(page);

  const layer = (name: string) => page.locator(`[data-name="${name}"]`).first();
  const clickAt = async (l: Locator, mods: string[] = []) => {
    const b = (await l.boundingBox())!;
    for (const m of mods) await page.keyboard.down(m);
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    for (const m of mods) await page.keyboard.up(m);
    await settle(page);
  };
  const frameLabel = (name: string) => page.locator("[data-frame-label]", { hasText: name }).first();
  const empty = async () => {
    const vp = (await page.locator(".viewport").boundingBox())!;
    await page.mouse.click(vp.x + 20, vp.y + vp.height - 20);
    await settle(page);
  };
  const alignBtn = (name: string) => page.locator(".align-row").getByRole("button", { name, exact: true });
  /** A control's tooltip text (the editor moves `title` to `data-tip` once shown). */
  const tip = async (l: Locator) => (await l.getAttribute("data-tip")) ?? (await l.getAttribute("title")) ?? "";
  const undo = async () => {
    await page.keyboard.press("Control+z");
    await settle(page);
  };
  const ABC = { A: { left: "40px", top: "40px" }, B: { left: "300px", top: "120px" }, C: { left: "500px", top: "300px" } };
  const restored = () => (["A", "B", "C"] as const).every((n) => pos(n).left === ABC[n].left && pos(n).top === ABC[n].top);
  async function selectABC() {
    await empty();
    await clickAt(layer("A"));
    await clickAt(layer("B"), ["Shift"]);
    await clickAt(layer("C"), ["Shift"]);
  }

  await test.step("align several layers to their bounds", async () => {
    // A: 40,40 100×60 · B: 300,120 50×100 · C: 500,300 80×40 → bounds x 40..580, y 40..340.
    await selectABC();
    check(await page.locator(".align-row").isVisible(), "the Design tab shows the align row for a selection");
    const cases: [string, string, string, Record<string, string>][] = [
      ["Alt+a", "Align left", "left", { A: "40px", B: "40px", C: "40px" }],
      ["Alt+h", "Align horizontal centers", "left", { A: "260px", B: "285px", C: "270px" }],
      ["Alt+d", "Align right", "left", { A: "480px", B: "530px", C: "500px" }],
      ["Alt+w", "Align top", "top", { A: "40px", B: "40px", C: "40px" }],
      ["Alt+v", "Align vertical centers", "top", { A: "160px", B: "140px", C: "170px" }],
      ["Alt+s", "Align bottom", "top", { A: "280px", B: "240px", C: "300px" }],
      // Distribute: first and last stay, equal gaps between (x: 155px, y: 50px).
      ["Alt+Shift+h", "Distribute horizontal spacing", "left", { A: "40px", B: "295px", C: "500px" }],
      ["Alt+Shift+v", "Distribute vertical spacing", "top", { A: "40px", B: "150px", C: "300px" }],
    ];
    for (const [keys, label, prop, want] of cases) {
      await page.keyboard.press(keys);
      const ok = () => Object.entries(want).every(([n, v]) => pos(n)[prop as "left"] === v);
      await eventually(
        ok,
        `${label} (${keys}) moves the layers: ${Object.entries(want)
          .map(([n, v]) => `${n} ${prop} ${v}`)
          .join(", ")}`,
      );
      await undo();
      await eventually(restored, `…one undo step puts all three back`);
    }
    // The same actions from the align row (click) and the right-click menu.
    await alignBtn("Align right").click();
    await eventually(() => pos("A").left === "480px" && pos("C").left === "500px", "the align row's Align right button works");
    await undo();
    await eventually(restored, "…and undoes in one step");
    await alignBtn("Distribute vertical spacing").click();
    await eventually(() => pos("B").top === "150px", "the align row's Distribute vertical spacing button works");
    await undo();
    const bb = (await layer("B").boundingBox())!;
    await page.mouse.click(bb.x + bb.width / 2, bb.y + bb.height / 2, { button: "right" });
    await page.getByRole("menuitem", { name: "Align", exact: true }).click();
    await page.getByRole("menuitem", { name: /^Align bottom/ }).click();
    await eventually(() => pos("A").top === "280px" && pos("B").top === "240px", "the right-click menu's Align submenu works");
    await undo();
    await eventually(restored, "…and undoes in one step");
    await page.keyboard.press("Control+k");
    // The search field takes focus once the dialog is up: typing before that is lost.
    await expect(page.getByRole("dialog", { name: "Quick actions" }).getByRole("combobox")).toBeFocused();
    await page.keyboard.type("align horizontal centers");
    await page.keyboard.press("Enter");
    await eventually(() => pos("B").left === "285px", "quick actions run Align horizontal centers");
    await undo();
    await page.screenshot({ path: join(out, "canvas-1-align-several.png") });
  });

  await test.step("one layer aligns in its parent", async () => {
    await empty();
    await clickAt(layer("A"));
    await page.keyboard.press("Alt+h");
    await eventually(() => pos("A").left === "350px", "one absolute layer centers in its parent (800 wide → left 350px)");
    await undo();
    await empty();
    await clickAt(layer("R"));
    await page.keyboard.press("Alt+a");
    await eventually(
      () => pos("R").right === "760px" && !pos("R").left,
      "a layer anchored to the right keeps its anchor: Align left sets right: 760px",
    );
    await page.keyboard.press("Alt+s");
    await eventually(() => pos("R").bottom === "0px", "…and Align bottom sets bottom: 0px");
    await undo();
    await undo();
    await eventually(() => pos("R").right === "20px" && pos("R").bottom === "20px", "…both undo");
    check(
      (await alignBtn("Distribute horizontal spacing").getAttribute("aria-disabled")) === "true",
      "distribute needs three or more layers (disabled)",
    );
    check(/three or more/.test(await tip(alignBtn("Distribute horizontal spacing"))), "…and its tooltip says why");
  });

  await test.step("layers in auto layout or normal flow", async () => {
    await empty();
    await clickAt(layer("Item 1"));
    await page.keyboard.press("Alt+h");
    await eventually(
      () => styleOnDisk("Item 1")["align-self"] === "center",
      "a layer in a vertical auto layout centers across it (align-self: center)",
    );
    await alignBtn("Align right").click();
    await eventually(() => styleOnDisk("Item 1")["align-self"] === "flex-end", "…Align right gives align-self: flex-end");
    await settle(page);
    check(
      (await alignBtn("Align vertical centers").getAttribute("aria-disabled")) === "true",
      "along the auto layout's direction it can't move (two layers in the flow)",
    );
    check(/Auto layout places this layer/.test(await tip(alignBtn("Align vertical centers"))), "…and the tooltip explains why");
    await page.keyboard.press("Alt+v");
    await eventually(
      async () =>
        (await page.locator(".toast", { hasText: "Auto layout places this layer" }).count()) > 0 ||
        (await page.getByText("Auto layout places this layer", { exact: false }).count()) > 0,
      "the shortcut says why instead of doing nothing",
    );
    await undo();
    await undo();
    await empty();
    await clickAt(layer("Only"));
    await page.keyboard.press("Alt+h");
    await eventually(
      () => styleOnDisk("Single")["justify-content"] === "center",
      "the only layer in a horizontal auto layout centers through the parent (justify-content: center)",
    );
    await page.keyboard.press("Alt+s");
    await eventually(() => styleOnDisk("Only")["align-self"] === "flex-end", "…and aligns across it with align-self");
    await empty();
    await clickAt(layer("Para"));
    check((await alignBtn("Align left").getAttribute("aria-disabled")) === "true", "a layer in normal flow can't be aligned (disabled)");
    check(/placed by the layout/.test(await tip(alignBtn("Align left"))), "…and the tooltip says how to make it alignable");
    await alignBtn("Align left").hover();
    await page.locator(".tooltip").waitFor(); // shown after its hover delay
    await page.screenshot({ path: join(out, "canvas-5-disabled-align.png") });
  });

  await test.step("frames", async () => {
    await empty();
    await frameLabel("Stack").click();
    await settle(page);
    check((await alignBtn("Align left").getAttribute("aria-disabled")) === "true", "one frame alone can't be aligned");
    await frameLabel("Single").click({ modifiers: ["Shift"] });
    await settle(page);
    await page.keyboard.press("Alt+s");
    await eventually(
      () => frameOnDisk("Stack").y === 200 && frameOnDisk("Single").y === 400,
      "frames align on the canvas: Align bottom moves Stack to y 200",
    );
    await undo();
    await eventually(() => frameOnDisk("Stack").y === 0, "…undo puts it back");
    await frameLabel("Board").click({ modifiers: ["Shift"] });
    await frameLabel("Single").click({ modifiers: ["Shift"] }); // Board, Stack: 0..800, 900..1200; with Flow at 1600..1800
    await frameLabel("Flow").click({ modifiers: ["Shift"] });
    await settle(page);
    await page.keyboard.press("Alt+Shift+h");
    await eventually(
      () => frameOnDisk("Stack").x === 1050 && frameOnDisk("Board").x === 0 && frameOnDisk("Flow").x === 1600,
      "frames distribute horizontally (Stack to x 1050)",
    );
    await undo();
  });

  await test.step("export", async () => {
    const get = (q: string) => fetch(`${base}/api/export?${q}`);
    const ids = Object.fromEntries(
      [...framesHtml().matchAll(/data-id="(\w+)"(?: data-frame)? data-name="([^"]+)"/g)].map((m) => [m[2], m[1]]),
    );
    const png1 = await get(`ids=${ids.Board}&format=png&scale=1`);
    const b1 = Buffer.from(await png1.arrayBuffer());
    check(
      png1.ok && b1.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
      "PNG export starts with the PNG signature",
    );
    check(b1.readUInt32BE(16) === 800 && b1.readUInt32BE(20) === 500, "…at 1x it is the frame's size (800×500)");
    const b2 = Buffer.from(await (await get(`ids=${ids.Board}&format=png&scale=2`)).arrayBuffer());
    check(b2.readUInt32BE(16) === 1600 && b2.readUInt32BE(20) === 1000, "…at 2x twice that (1600×1000)");
    const layerPng = await get(`ids=${ids.A}&format=png&scale=3`);
    const b3 = Buffer.from(await layerPng.arrayBuffer());
    check(b3.readUInt32BE(16) === 300 && b3.readUInt32BE(20) === 180, "a layer exports at its own size (A at 3x: 300×180)");
    check(/filename\*=UTF-8''A%403x\.png/.test(layerPng.headers.get("content-disposition") ?? ""), "…named like Figma (A@3x.png)");
    const jpg = Buffer.from(await (await get(`ids=${ids.Board}&format=jpg&scale=1`)).arrayBuffer());
    check(jpg[0] === 0xff && jpg[1] === 0xd8 && jpg[2] === 0xff, "JPG export starts with the JPEG signature");
    const pdf = Buffer.from(await (await get(`ids=${ids.Board}&format=pdf`)).arrayBuffer());
    check(pdf.subarray(0, 5).toString() === "%PDF-", "PDF export starts with %PDF");
    // (Chromium rounds page sizes to 1/100 inch.)
    check(/\/MediaBox \[0 0 600 375(\.\d+)?\]/.test(pdf.toString("latin1")), "…one page the frame's size (800×500 px = 600×375 pt)");
    const zip = await get(`ids=${ids.A},${ids.B},${ids.C}&format=png&scale=1`);
    const zb = Buffer.from(await zip.arrayBuffer());
    check(zip.headers.get("content-type") === "application/zip" && zb.readUInt32LE(0) === 0x04034b50, "several layers export as one zip");
    check(
      ["A.png", "B.png", "C.png"].every((n) => zb.includes(Buffer.from(n))),
      "…with one file per layer",
    );
    check((await get(`ids=nope&format=png`)).status === 404, "unknown layers are 404");
    check((await get(`ids=${ids.A}&format=svg`)).status === 400, "SVG isn't offered");

    // The Export section and Mod+Shift+E.
    await empty();
    await clickAt(layer("A"));
    await page.keyboard.press("Control+Shift+e");
    await eventually(
      async () => await page.evaluate(() => document.activeElement?.classList.contains("export-run") ?? false),
      "Mod+Shift+E shows the Export section with its button focused",
    );
    const section = page.locator(".export-section");
    check((await section.getByRole("combobox").first().textContent())?.endsWith("2x") ?? false, "export defaults to 2x");
    await choose(section.getByRole("combobox").last(), "png");
    await section.locator(".export-run").focus();
    const [download] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Enter")]);
    check(download.suggestedFilename() === "A@2x.png", `Enter downloads the export (${download.suggestedFilename()})`);
    const saved = readFileSync((await download.path())!);
    check(saved.readUInt32BE(16) === 200 && saved.readUInt32BE(20) === 120, "…at the chosen scale (200×120)");
    await choose(section.getByRole("combobox").last(), "pdf");
    await eventually(() => section.getByText("Vector").isVisible(), "PDF has no scale (it's vector)");
    const [dl2] = await Promise.all([page.waitForEvent("download"), section.getByRole("button", { name: /^Export A/ }).click()]);
    check(dl2.suggestedFilename() === "A.pdf", "the Export button downloads a PDF");
    await choose(section.getByRole("combobox").last(), "png");
  });

  await test.step("screenshots: Design tab with the align row and Export section", async () => {
    await selectABC();
    const panel = page.locator("aside[aria-label='Properties']");
    await page.setViewportSize({ width: 1400, height: 1300 }); // tall enough for the whole Design tab, align row to Export
    await settle(page);
    await panel.screenshot({ path: join(out, "canvas-2-design-tab-light.png") });
    await page.emulateMedia({ colorScheme: "dark" });
    await settle(page);
    await panel.screenshot({ path: join(out, "canvas-3-design-tab-dark.png") });
    await page.setViewportSize({ width: 1400, height: 860 });
    await settle(page);
    await page.screenshot({ path: join(out, "canvas-4-dark.png") });
  });

  check(errors.length === 0, `no console errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
});
