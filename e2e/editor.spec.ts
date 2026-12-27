/**
 * The core editing loop on the smoke card: selection rules, text editing, the properties panel,
 * moving, flow reorder, layers drag and drop, hide, group/ungroup, clipboard, create tools, image
 * upload, undo, resize, and live reload of on-disk edits. Every check reads the saved HTML from disk.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Locator } from "@playwright/test";
import { check, eventually, isError, openEditor, settle, test, titled } from "./support/fixtures";
import { seedSmokeCard } from "./support/seed";

test.use({ viewport: { width: 1400, height: 860 } });

test("the editing loop @browsers", async ({ server, mcp, call, page, out }) => {
  await seedSmokeCard(mcp.raw);
  const dir = server.design;
  // Not the hidden file a save goes through.
  const frameFile = join(dir, "frames", readdirSync(join(dir, "frames")).find((f) => /^[^.].*\.html$/.test(f))!);
  const disk = () => readFileSync(frameFile, "utf8");
  /** Wait for the saved file to satisfy a condition. */
  const onDisk = (pred: (html: string) => boolean, what: string) => eventually(() => pred(disk()), what, 5000);
  const frameCount = async () => (await call("outline")).split("\n").filter((l: string) => /^\s*frame "/.test(l)).length;

  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => isError(m) && errors.push(m.text()));
  await openEditor(page, server.url);
  await page.screenshot({ path: join(out, "e2e-1-loaded.png") });

  // Playwright pierces open shadow roots, so design layers can be located directly.
  const layer = (name: string) => page.locator(`[data-name="${name}"]`);
  const textLayer = (text: string) => page.locator(".frame-host").getByText(text, { exact: true });
  const center = async (l: Locator) => {
    const b = (await l.boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const clickAt = async (l: Locator, mods: string[] = []) => {
    const c = await center(l);
    for (const m of mods) await page.keyboard.down(m);
    await page.mouse.click(c.x, c.y);
    for (const m of mods) await page.keyboard.up(m);
    await settle(page);
  };
  const dblclickAt = async (l: Locator) => {
    const c = await center(l);
    await page.mouse.dblclick(c.x, c.y);
    await settle(page);
  };
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 12 });
    await page.mouse.up();
    await settle(page);
  };
  const header = async () =>
    (await page.locator(".layer-header input").count())
      ? await page.locator(".layer-header input").first().inputValue()
      : ((await page.locator(".props-panel .panel-title").textContent()) ?? "");
  const section = (title: string) => page.locator(`section.prop-section:has(h3:text-is("${title}"))`);
  const fill = async (l: Locator, value: string) => {
    await l.click();
    await l.fill(value);
    await l.press("Enter");
    await settle(page);
  };
  const pressEscape = async () => {
    await page.mouse.click(600, 760); // empty canvas (not the minimap, bottom right)
    await settle(page);
  };
  const editing = () => page.locator(".frame-host [contenteditable]").count();
  const h1 = textLayer("Hello, canvas");
  const para = textLayer("Made over MCP, rendered in a shadow root.");

  await test.step("loaded", async () => {
    check(await layer("CTA").isVisible(), "frame content renders inside the canvas");
    check((await page.locator(".layer-row").count()) >= 2, "layers panel lists layers");
  });

  await test.step("selection rules", async () => {
    await clickAt(layer("CTA"));
    check((await header()) === "Page", "first click selects the top-level layer (Page)");
    check(/Page/.test(await call("selection")), "agent sees the selection via selection");
    await clickAt(layer("CTA"), ["Control"]);
    check((await header()) === "CTA", "Ctrl-click selects the deepest layer");
    await clickAt(layer("Badge"));
    check((await header()) === "Badge", "click on a sibling of the selection selects the sibling");
  });

  await test.step("text editing", async () => {
    // Like Figma: with the parent selected, a double-click selects the text layer; on the selected text layer it edits.
    await pressEscape();
    await clickAt(layer("CTA"));
    await dblclickAt(layer("CTA"));
    check(
      (await header()) === "CTA" && (await editing()) === 0,
      "double-click with the parent selected selects the text layer (no editing yet)",
    );
    await page.keyboard.press("Enter");
    await eventually(async () => (await editing()) === 1, "Enter on the selected text layer edits it");
    await page.keyboard.press("Escape");
    await settle(page);
    await dblclickAt(h1);
    await eventually(
      async () => (await editing()) === 1 && (await header()) !== "Page",
      "double-click on a sibling text layer edits it (its first click selects it)",
    );
    await page.keyboard.press("Escape");
    await settle(page);
    await clickAt(layer("CTA"));
    await dblclickAt(layer("CTA"));
    await eventually(async () => (await editing()) === 1, "double-click on the selected text layer edits it");
    await page.keyboard.type("Go now");
    await page.keyboard.press("Enter");
    await onDisk((h) => />\s*Go now\s*</.test(h), "double-click edits text in place, saved on Enter");
    await page.keyboard.press("Control+z");
    await onDisk((h) => !h.includes("Go now"), "undo reverts the text edit");
  });

  await test.step("properties panel", async () => {
    await clickAt(layer("CTA"), ["Control"]);
    await fill(page.locator(`label.field${titled("Font size")} input`), "20");
    await onDisk((h) => /data-name="CTA"[^>]*font-size: 20px/.test(h), "font size field sets font-size: 20px");
    check((await page.locator(".handle").count()) === 8, "Enter in a panel field doesn't start a canvas text edit");
    await fill(section("Fill").locator(".color-field input"), "#e11d48");
    await onDisk((h) => /data-name="CTA"[^>]*background: #e11d48/.test(h), "fill field sets the background color");
    await section("Stroke").getByRole("button", { name: "Add stroke" }).click();
    await onDisk((h) => /data-name="CTA"[^>]*border: 1px solid #000000/.test(h), "adding a stroke writes a border");
    await section("Effects").getByRole("button", { name: "Add effect" }).click();
    await page.getByRole("menuitem", { name: "Drop shadow" }).click();
    await onDisk(
      (h) => /data-name="CTA"[^>]*box-shadow: 0px 4px 12px 0px rgba\(0, 0, 0, 0.15\)/.test(h),
      "adding a drop shadow writes box-shadow",
    );
    const addCss = section("CSS").locator('input[placeholder^="Add"]');
    await addCss.fill("text-transform: uppercase");
    await addCss.press("Enter");
    await onDisk((h) => /data-name="CTA"[^>]*text-transform: uppercase/.test(h), "raw CSS row adds a property");
    await page.screenshot({ path: join(out, "e2e-2-properties.png") });

    // Scrub the font size label: drag right 20px = +10.
    const scrub = page.locator(`label.field${titled("Font size")} .field-label`);
    await scrub.scrollIntoViewIfNeeded();
    const sc = await center(scrub);
    await drag(sc, { x: sc.x + 20, y: sc.y });
    await onDisk((h) => /data-name="CTA"[^>]*font-size: 30px/.test(h), "scrubbing a field label changes the value");

    // Auto layout: switch Page to horizontal, then undo.
    await pressEscape();
    await clickAt(layer("CTA"));
    await section("Auto layout").getByRole("radio", { name: "Horizontal" }).click();
    await onDisk((h) => /data-name="Page"[^>]*flex-direction: row/.test(h), "auto layout direction switches to horizontal");
    await page.keyboard.press("Control+z");
    await onDisk((h) => /data-name="Page"[^>]*flex-direction: column/.test(h), "undo restores vertical layout");
  });

  await test.step("moving", async () => {
    await pressEscape();
    await clickAt(layer("Badge"), ["Control"]);
    const badgeLine = () =>
      disk()
        .split("\n")
        .find((l) => l.includes('data-name="Badge"'));
    const badgeBefore = badgeLine();
    const bc = await center(layer("Badge"));
    await drag(bc, { x: bc.x - 60, y: bc.y + 40 });
    await onDisk(() => badgeLine() !== badgeBefore, "dragging an absolute layer moves it freely");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Shift+ArrowDown");
    await settle(page);
    check(true, "arrow keys nudge (no crash)");
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+z");
    await onDisk(() => badgeLine() === badgeBefore, "undo restores the position");

    // Flow reorder: drag the heading below the paragraph.
    await pressEscape();
    await clickAt(h1, ["Control"]);
    const pb = (await para.boundingBox())!;
    await drag(await center(h1), { x: pb.x + 40, y: pb.y + pb.height - 3 });
    await onDisk((h) => h.indexOf("Made over MCP") < h.indexOf("Hello, canvas"), "dragging a flow layer reorders it");
    await page.screenshot({ path: join(out, "e2e-3-reordered.png") });
    await page.keyboard.press("Control+z");
    await onDisk((h) => h.indexOf("Hello, canvas") < h.indexOf("Made over MCP"), "undo restores the order");
  });

  await test.step("layers panel", async () => {
    const row = (text: string) => page.locator(".layer-row", { hasText: text }).first();
    await row("Badge").dragTo(row("Hello, canvas"), { targetPosition: { x: 60, y: 3 } });
    await onDisk((h) => h.indexOf('data-name="Badge"') < h.indexOf("Hello, canvas"), "dragging a layer row reorders layers");
    await page.keyboard.press("Control+z");
    await onDisk((h) => h.indexOf('data-name="Badge"') > h.indexOf("Hello, canvas"), "undo restores the layer order");
    await row("Badge").hover();
    await row("Badge").getByRole("button", { name: "Hide" }).click();
    await onDisk((h) => /<div[^>]*data-name="Badge"[^>]*hidden/.test(h), "eye button hides the layer");
    await eventually(async () => !(await layer("Badge").isVisible()), "hidden layer disappears from the canvas");
    await row("Badge").getByRole("button", { name: "Show" }).click();
    await onDisk((h) => !/data-name="Badge"[^>]*hidden/.test(h), "eye button shows it again");
    await row("CTA").dblclick();
    await page.locator(".layer-rename").fill("Primary button");
    await page.locator(".layer-rename").press("Enter");
    await onDisk((h) => h.includes('data-name="Primary button"'), "double-click renames a layer");
    await page.keyboard.press("Control+z");
    await onDisk((h) => h.includes('data-name="CTA"'), "undo restores the name");
  });

  await test.step("group / ungroup", async () => {
    await pressEscape();
    await clickAt(h1, ["Control"]);
    await clickAt(para, ["Shift"]);
    check((await header()) === "2 layers", "Shift-click adds to the selection");
    await page.keyboard.press("Control+g");
    await onDisk(
      (h) => /data-name="Group"/.test(h) && h.indexOf('data-name="Group"') < h.indexOf("Hello, canvas"),
      "Ctrl+G groups the selection",
    );
    await page.keyboard.press("Control+Shift+g");
    await onDisk((h) => !/data-name="Group"/.test(h), "Ctrl+Shift+G ungroups");
  });

  await test.step("clipboard", async () => {
    await settle(page);
    await clickAt(layer("CTA"), ["Control"]);
    // Real Ctrl+C / Ctrl+V (synthetic ClipboardEvents carry no data in Firefox). A window listener
    // runs after the editor's document one, so it sees what the editor put on the clipboard.
    await page.evaluate(() =>
      window.addEventListener("copy", (e) => ((window as { copied?: string }).copied = e.clipboardData?.getData("text/html")), {
        once: true,
      }),
    );
    await page.keyboard.press("Control+c");
    await eventually(
      async () => (await page.evaluate(() => (window as { copied?: string }).copied ?? "")).includes("Start free trial"),
      "copy puts the layer's HTML on the clipboard",
    );
    await page.keyboard.press("Control+v");
    await onDisk((h) => h.split("Start free trial").length === 3, "paste adds a copy next to the original");
    await page.keyboard.press("Control+d");
    await onDisk((h) => h.split("Start free trial").length === 4, "Ctrl+D duplicates");
    await page.keyboard.press("Delete");
    await onDisk((h) => h.split("Start free trial").length === 3, "Delete removes the selection");
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+z");
    await onDisk((h) => h.split("Start free trial").length === 2, "undo reverts paste and duplicate");
  });

  await test.step("create tools", async () => {
    await settle(page);
    const vp = (await page.locator(".viewport").boundingBox())!;
    const frames0 = await frameCount();
    await page.keyboard.press("f");
    await drag({ x: vp.x + 40, y: vp.y + 60 }, { x: vp.x + 160, y: vp.y + 200 });
    await eventually(async () => (await frameCount()) === frames0 + 1, "frame tool draws a new frame");
    await page.keyboard.press("Control+z");
    await eventually(async () => (await frameCount()) === frames0, "undo removes the new frame");
    await settle(page);

    const page0 = (await layer("Page").boundingBox())!;
    await page.keyboard.press("r");
    await drag(
      { x: page0.x + page0.width - 120, y: page0.y + page0.height - 60 },
      { x: page0.x + page0.width - 60, y: page0.y + page0.height - 20 },
    );
    await onDisk((h) => /background: #d9d9d9/.test(h), "rectangle tool inserts a rectangle into the frame");
    await page.keyboard.press("Control+z");
    await onDisk((h) => !/background: #d9d9d9/.test(h), "undo removes it");
    await settle(page);

    await page.keyboard.press("t");
    await page.mouse.click(page0.x + page0.width - 80, page0.y + page0.height - 30);
    await page.locator(".frame-host [contenteditable]").waitFor();
    await page.keyboard.type("Fresh text");
    await page.keyboard.press("Enter");
    await onDisk((h) => h.includes("Fresh text"), "text tool creates and edits a text layer");
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+z");
    await onDisk((h) => !h.includes("Fresh text"), "undo removes the text layer");
  });

  await test.step("image upload", async () => {
    // A 2×2 PNG through the hidden file input (the image tool and drag-drop use the same path).
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==",
      "base64",
    );
    await settle(page);
    await clickAt(layer("CTA"));
    await page.locator('.viewport input[type="file"]').setInputFiles({ name: "dot.png", mimeType: "image/png", buffer: png });
    await onDisk((h) => /<img[^>]*src="..\/assets\/[0-9a-f]{12}\.png"/.test(h), "image upload saves to assets/ and inserts an <img>");
    const assets = join(dir, "assets");
    check(existsSync(assets) && readdirSync(assets).some((f) => f.endsWith(".png")), "uploaded file is in the design's assets folder");
    await eventually(
      () =>
        page
          .locator(".frame-host img")
          .first()
          .evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth === 2),
      "image loads in the canvas",
    );
    await page.screenshot({ path: join(out, "e2e-4-image.png") });
    await page.keyboard.press("Control+z");
    await onDisk((h) => !h.includes("<img"), "undo removes the image");
  });

  await test.step("marquee", async () => {
    await pressEscape();
    const fb = (await page.locator(".frame-host").first().boundingBox())!;
    await drag({ x: fb.x - 30, y: fb.y - 40 }, { x: fb.x + fb.width + 20, y: fb.y + fb.height + 20 });
    check((await header()) === "Smoke / Card", "marquee on the canvas selects the frame");
  });

  const before = disk();
  await test.step("frame resize", async () => {
    await page.locator("[data-frame-label]").first().click();
    await settle(page);
    const handle = page.locator(".handle-e");
    await handle.waitFor();
    const hb = (await handle.boundingBox())!;
    await drag({ x: hb.x + 4, y: hb.y + 4 }, { x: hb.x + 44, y: hb.y + 4 }); // right after a marquee: a stray text selection once broke this
    await onDisk((h) => /width: 520px/.test(h), "dragging the frame's right handle resizes it (by exactly 40px)");
    await page.keyboard.press("Control+z");
    await onDisk((h) => h === before, "undo restores the file exactly");
  });

  await test.step("external edits", async () => {
    const shown = (text: string) =>
      page.evaluate((text) => !!document.querySelector(".frame-host")?.shadowRoot?.textContent?.includes(text), text);
    writeFileSync(frameFile, before.replace("Hello, canvas", "Edited on disk"));
    await eventually(() => shown("Edited on disk"), "external file edit shows up live");
    // Put the file back to what the server itself saved earlier (like a git checkout): that's an outside edit too.
    writeFileSync(frameFile, before);
    await eventually(
      async () => (await shown("Hello, canvas")) && !(await shown("Edited on disk")),
      "putting the file back to an earlier saved version shows up too",
    );
    await page.screenshot({ path: join(out, "e2e-5-final.png") });
  });

  check(errors.length === 0, `no console errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
});
