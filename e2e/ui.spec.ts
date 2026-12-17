/**
 * The editor shell, on a fresh design: the main menu (mouse and keyboard), the right-click menu,
 * resizable and collapsible panels, the shortcuts sheet, quick actions, keyboard navigation of
 * layers and the canvas, in-app confirm/prompt dialogs, and where click-inserted component
 * instances land. Checks read saved files. (The clipboard check is Chromium-only.)
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { check, eventually as eventually5s, expect, openEditor, settle, test } from "./support/fixtures";

test.use({ viewport: { width: 1400, height: 860 } });

// This suite's waits were 4s.
const eventually = (pred: () => unknown, what: string, ms = 4000) => eventually5s(pred, what, ms);

test("menus, panels, keyboard and in-app dialogs @browsers", async ({ mcp, page, server, browserName, out }) => {
  const dir = server.design;
  const read = (rel: string) => (existsSync(join(dir, rel)) ? readFileSync(join(dir, rel), "utf8") : "");
  const frameFiles = () =>
    existsSync(join(dir, "frames"))
      ? readdirSync(join(dir, "frames"))
          .map((f) => read(`frames/${f}`))
          .join("\n")
      : "";
  const tool = async (name: string, args = {}) => {
    const r = await mcp.raw(name, args);
    const text = r.content.map((c) => c.text ?? "").join("\n");
    if (r.isError) throw new Error(`${name}: ${text}`);
    return text;
  };
  const outline = () => tool("outline");
  const idOf = async (name: string) => new RegExp(`"${name}" #(\\w+)`).exec(await outline())?.[1] ?? "";

  await tool("draw", {
    look: false,
    html: `<div data-name="Home" style="width: 640px; height: 480px">
  <div data-name="Card" style="position: absolute; left: 40px; top: 40px; width: 260px; height: 160px; background: #eef2ff; border-radius: 12px">
    <h2 data-name="Title" style="position: absolute; left: 16px; top: 12px; margin: 0">Card title</h2>
    <p data-name="Body" style="position: absolute; left: 16px; top: 60px; margin: 0">Some text</p>
  </div>
  <span data-name="Badge" style="position: absolute; left: 340px; top: 40px; padding: 4px 10px; background: #111; color: #fff; border-radius: 99px">New</span>
  <div data-name="Row" style="position: absolute; left: 40px; top: 260px; display: flex; gap: 8px">
    <button data-name="A">A</button><button data-name="B">B</button>
  </div></div>`,
  });
  const badge = await idOf("Badge");
  await tool("make_component", { id: badge });
  await tool("edit_pages", { create: ["Archive"] });

  const isChromium = browserName === "chromium";
  if (isChromium) await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() !== "error" || /Failed to load resource/.test(m.text())) return;
    errors.push(m.text());
  });
  await openEditor(page, server.url);
  const shot = (name: string) => page.screenshot({ path: join(out, `ui-${name}.png`) });
  const layer = (name: string) => page.locator(`.frame-host [data-name="${name}"]`);
  const menuItem = (name: string | RegExp) => page.getByRole("menuitem", { name }).or(page.getByRole("menuitemcheckbox", { name }));
  const mod = process.platform === "darwin" ? "Meta" : "Control";
  const selectedRow = async () => (await page.locator(".layer-row.is-selected").first().textContent()) ?? "";

  // No browser popups anywhere.
  let nativeDialog = false;
  page.on("dialog", (d) => {
    nativeDialog = true;
    void d.dismiss();
  });

  await test.step("main menu, by keyboard", async () => {
    const mainBtn = page.getByRole("button", { name: "Main menu" });
    await mainBtn.focus();
    await page.keyboard.press("ArrowDown");
    await eventually(async () => (await page.locator(".menu").count()) === 1, "ArrowDown on the main menu button opens it");
    await eventually(
      () => page.evaluate(() => document.activeElement?.getAttribute("role")?.startsWith("menuitem") ?? false),
      "focus moves into the menu",
    );
    await page.keyboard.type("vi"); // type-ahead to "View" (past "Version history…")
    await eventually(async () => (await page.evaluate(() => document.activeElement?.textContent)) === "View", "type-ahead jumps to View");
    await page.keyboard.press("ArrowRight");
    await eventually(async () => (await page.locator(".menu").count()) === 2, "ArrowRight opens the View submenu");
    await eventually(
      () =>
        page.evaluate(
          () =>
            !!document.activeElement?.closest(".menu") &&
            document.activeElement?.closest(".menu") === document.querySelectorAll(".menu")[1],
        ),
      "…and focus moves into it",
    );
    await page.keyboard.press("ArrowLeft");
    await eventually(async () => (await page.locator(".menu").count()) === 1, "ArrowLeft closes the submenu");
    await page.keyboard.press("Escape");
    await eventually(async () => (await page.locator(".menu").count()) === 0, "Escape closes the menu");
    await eventually(() => mainBtn.evaluate((el) => el === document.activeElement), "focus returns to the menu button");
    await mainBtn.click();
    await menuItem("Plugins").hover();
    await eventually(
      async () =>
        (await page.getByRole("menuitem", { name: "Contrast checker" }).count()) > 0 || (await page.getByText("No plugins").count()) > 0,
      "Plugins submenu lists plugins on hover",
    );
    await shot("main-menu");
    await mainBtn.click();
    await eventually(async () => (await page.locator(".menu").count()) === 0, "clicking the menu button again closes it");
  });

  await test.step("zoom menu", async () => {
    const zoomBtn = page.getByRole("button", { name: /^Zoom \d+%$/ });
    await zoomBtn.click();
    const slider = page.getByRole("slider", { name: "Zoom" });
    // Dragging the slider zooms live (on a log scale, from 2% to 1600%), snapping to 100% near its tick.
    const track = (await page.getByRole("group", { name: "Zoom level" }).locator(".touch-none").boundingBox())!;
    const at100 = Math.log(1 / 0.02) / Math.log(16 / 0.02);
    await page.mouse.click(track.x + track.width * at100 + 3, track.y + track.height / 2);
    await eventually(async () => (await zoomBtn.textContent())?.includes("100%") ?? false, "the zoom slider snaps to 100% near its tick");
    await page.getByRole("group", { name: "Zoom level" }).getByRole("button", { name: "Zoom in" }).click();
    await eventually(async () => (await zoomBtn.textContent())?.includes("125%") ?? false, "+ zooms in, and the menu stays open");
    await slider.focus();
    await page.keyboard.press("ArrowLeft");
    check((await page.locator(".menu").count()) === 1, "arrow keys move the slider, the menu stays");
    await menuItem("Zoom to 100%").click();
    await eventually(async () => (await zoomBtn.textContent())?.includes("100%") ?? false, "Zoom to 100% (Shift+0)");
    await page.keyboard.press("Shift+1");
    await settle(page);
  });

  await test.step("panels: hide, reveal, resize, remember", async () => {
    const leftDock = page.locator(".dock-left");
    await page.locator(".viewport").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press(`${mod}+Backslash`);
    await eventually(
      async () => (await leftDock.count()) === 0 && (await page.locator(".dock-right").count()) === 0,
      "Mod+\\ hides both side panels",
    );
    check(await page.getByRole("button", { name: "Show left panel" }).isVisible(), "a button brings the left panel back");
    await shot("panels-hidden");
    await page.getByRole("button", { name: "Show left panel" }).click();
    await eventually(async () => (await leftDock.count()) === 1, "left panel shows again");
    await page.keyboard.press(`${mod}+Backslash`);
    await page.keyboard.press(`${mod}+Backslash`);
    await eventually(async () => (await page.locator(".dock-right").count()) === 1, "Mod+\\ twice shows both again");
    await settle(page);
    const w0 = (await leftDock.boundingBox())!.width;
    const handle = page.getByRole("separator", { name: "Resize left panel" });
    const hb = (await handle.boundingBox())!;
    await page.mouse.move(hb.x + hb.width / 2, hb.y + 200);
    await page.mouse.down();
    await page.mouse.move(hb.x + hb.width / 2 + 90, hb.y + 200, { steps: 8 });
    await page.mouse.up();
    await settle(page);
    const w1 = (await leftDock.boundingBox())!.width;
    check(Math.abs(w1 - w0 - 90) <= 2, `dragging the edge resizes the left panel (${w0} → ${w1})`);
    await handle.focus();
    await page.keyboard.press("ArrowLeft");
    await eventually(async () => Math.abs((await leftDock.boundingBox())!.width - (w1 - 16)) <= 1, "arrow keys on the edge resize it too");
    await page.reload();
    await page.waitForSelector(".status.is-on");
    await settle(page);
    check(Math.abs((await page.locator(".dock-left").boundingBox())!.width - (w1 - 16)) <= 1, "panel width is remembered after reload");
    await page.getByRole("separator", { name: "Resize left panel" }).dblclick();
    await eventually(
      async () => Math.abs((await page.locator(".dock-left").boundingBox())!.width - 240) <= 1,
      "double-click resets the width",
    );
  });

  const homeLabel = page.locator(".frame-label", { hasText: "Home" });

  await test.step("right-click menu on a layer", async () => {
    await page.keyboard.press("Shift+1");
    await settle(page);
    const cardBox = (await layer("Card").boundingBox())!;
    await page.mouse.click(cardBox.x + cardBox.width - 10, cardBox.y + cardBox.height - 10, { button: "right" });
    await eventually(async () => (await page.locator(".menu").count()) === 1, "right-click on a layer opens the context menu");
    check((await selectedRow()).includes("Card"), "right-click selects the layer under the pointer");
    for (const label of ["Copy", "Duplicate", "Group", "Bring to front", "Create component", "Add comment here"]) {
      check((await menuItem(label).count()) > 0, `context menu offers “${label}”`);
    }
    check((await menuItem("Detach instance").count()) === 0, "instance-only items are left out for a plain layer");
    await shot("context-menu");
    await menuItem("Hide").click();
    await eventually(
      () => /data-name="Card"[^>]*hidden|hidden[^>]*data-name="Card"/.test(frameFiles()),
      "Hide from the context menu hides the layer (saved)",
    );
    await page.keyboard.press("ControlOrMeta+Shift+h");
    await eventually(() => !/data-name="Card"[^>]*hidden/.test(frameFiles()), "Mod+Shift+H shows it again");
    await settle(page);

    // “Select layer” lists the stack under the pointer.
    const titleBox = (await layer("Title").boundingBox())!;
    await page.mouse.click(titleBox.x + 4, titleBox.y + 4, { button: "right" });
    await menuItem("Select layer").hover();
    await eventually(
      async () => (await page.getByRole("menuitemcheckbox", { name: "Title" }).count()) > 0,
      "“Select layer” lists the layers under the pointer",
    );
    await page.getByRole("menuitemcheckbox", { name: "Title" }).click();
    await eventually(async () => (await selectedRow()).includes("Title"), "…and picks one");

    // Copy as HTML lands in the clipboard.
    await page.mouse.click(titleBox.x + 4, titleBox.y + 4, { button: "right" });
    if (isChromium) {
      await menuItem("Copy as").hover(); // the submenu
      await menuItem("Copy as HTML").click();
      await eventually(
        async () => /<h2[^>]*>Card title<\/h2>/.test(await page.evaluate(() => navigator.clipboard.readText())),
        "Copy as HTML puts clean HTML on the clipboard",
      );
    } else {
      await page.locator(".menu").first().waitFor();
      await page.keyboard.press("Escape");
    }
    await page.locator(".menu").first().waitFor({ state: "detached" });

    // Empty canvas.
    const vp = (await page.locator(".viewport").boundingBox())!;
    await page.mouse.click(vp.x + 40, vp.y + vp.height - 40, { button: "right" }); // bottom left: the minimap is bottom right
    await eventually(
      async () => (await menuItem("Zoom to fit").count()) > 0 && (await menuItem("Copy").count()) === 0,
      "empty canvas gets the canvas menu",
    );
    await page.keyboard.press("Escape");

    // From the keyboard: Shift+F10 on the canvas.
    await layer("Badge").click();
    await page.keyboard.press("Shift+F10");
    await eventually(async () => (await page.locator(".menu").count()) === 1, "Shift+F10 opens the menu for the selection");
    await menuItem("Copy").first().waitFor();
    check(
      (await menuItem("Go to main component").count()) === 0 && (await menuItem("Create component").count()) === 0,
      "a main component isn't offered “Create component” again",
    );
    await page.keyboard.press("Escape");

    // Move a frame to another page from the menu.
    await homeLabel.click({ button: "right" });
    await menuItem("Move to page").hover();
    await page.getByRole("menuitem", { name: "Archive" }).click();
    await eventually(() => {
      const d = JSON.parse(read("forma.json") || "{}");
      const archive = d.pages?.find((p: { name: string }) => p.name === "Archive");
      return !!archive && d.frames?.some((f: { page: string }) => f.page === archive.id);
    }, "“Move to page” moves the frame (saved)");
    await eventually(
      async () => (await page.locator(".page-row.is-current").textContent())?.includes("Archive") ?? false,
      "…and follows it to that page",
    );
  });

  await test.step("in-app confirm: delete page", async () => {
    await page.locator(".page-row", { hasText: "Archive" }).click({ button: "right" });
    await menuItem("Delete page…").click();
    const alert = page.getByRole("alertdialog");
    await eventually(() => alert.isVisible(), "deleting a page with frames asks in an in-app dialog");
    await shot("confirm");
    await alert.getByRole("button", { name: "Cancel" }).click();
    await settle(page);
    check(read("forma.json").includes('"Archive"'), "Cancel keeps the page");
    // Move it back: the frame's menu.
    await homeLabel.click({ button: "right" });
    await menuItem("Move to page").hover();
    await page.getByRole("menuitem", { name: "Page 1" }).click();
    await settle(page);
  });

  await test.step("layers: keyboard tree", async () => {
    await page.locator(".layer-row", { hasText: "Home" }).first().click();
    await page.locator(".layer-row", { hasText: "Home" }).first().focus();
    await page.keyboard.press("ArrowDown");
    await eventually(async () => (await selectedRow()).includes("Card"), "ArrowDown in Layers selects the next row");
    check(await page.evaluate(() => document.activeElement?.classList.contains("layer-row") ?? false), "focus follows in the tree");
    await page.keyboard.press("ArrowRight"); // expand Card
    await page.keyboard.press("ArrowRight"); // first child
    await eventually(async () => (await selectedRow()).includes("Title"), "ArrowRight expands, then enters the layer");
    await page.keyboard.press("ArrowLeft");
    await eventually(async () => (await selectedRow()).includes("Card"), "ArrowLeft goes back to the parent");
    await page.keyboard.press("F2");
    await page.keyboard.press(`${mod}+a`);
    await page.keyboard.type("Hero card");
    await page.keyboard.press("Enter");
    await eventually(() => frameFiles().includes('data-name="Hero card"'), "F2 renames from the Layers panel");
    await eventually(
      () => page.evaluate(() => document.activeElement?.classList.contains("layer-row") ?? false),
      "focus returns to the row after renaming",
    );
  });

  await test.step("canvas: Tab walks siblings", async () => {
    await layer("Badge").click();
    await page.keyboard.press("Tab");
    await eventually(async () => (await selectedRow()).includes("Row"), "Tab on the canvas selects the next layer");
    await page.keyboard.press("Shift+Tab");
    await eventually(async () => (await selectedRow()).includes("Badge"), "Shift+Tab goes back");
    await eventually(
      async () => (await page.locator("[role=status][aria-live=polite]").filter({ hasText: "selected" }).count()) > 0,
      "the selection is announced to screen readers",
    );
  });

  await test.step("shortcuts sheet and quick actions", async () => {
    await page.keyboard.press("?");
    const sheet = page.getByRole("dialog", { name: "Keyboard shortcuts" });
    await eventually(() => sheet.isVisible(), "? opens the keyboard shortcuts sheet");
    check(
      (await sheet.getByText("Duplicate", { exact: true }).count()) === 1 && (await sheet.locator("kbd").count()) > 30,
      "the sheet lists the shortcuts",
    );
    await sheet.getByRole("searchbox").fill("group");
    await eventually(async () => (await sheet.locator(".shortcut-row").count()) === 2, "the sheet can be searched");
    await shot("shortcuts");
    await page.keyboard.press("Escape");
    await eventually(async () => !(await sheet.count()), "Escape closes it");

    await layer("Badge").click();
    await page.keyboard.press(`${mod}+k`);
    const palette = page.getByRole("dialog", { name: "Quick actions" });
    await eventually(() => palette.isVisible(), "Mod+K opens quick actions");
    // The search field takes focus once the dialog is up: typing before that is lost.
    await expect(palette.getByRole("combobox")).toBeFocused();
    await page.keyboard.type("dupl");
    await eventually(
      async () => (await palette.getByRole("option").first().textContent())?.includes("Duplicate") ?? false,
      "typing filters to Duplicate",
    );
    await shot("palette");
    const badges = () => (frameFiles().match(/data-component|data-instance/g) ?? []).length;
    const before = badges();
    await page.keyboard.press("Enter");
    await eventually(() => badges() > before, "Enter runs the action (duplicated)");
    await settle(page);
    await page.keyboard.press(`${mod}+z`);
    await eventually(() => badges() === before, "Mod+Z right after undoes it");
    await page.keyboard.press(`${mod}+k`);
    await expect(palette.getByRole("combobox")).toBeFocused();
    await page.keyboard.type("home");
    await eventually(
      async () => (await palette.getByRole("option").filter({ hasText: "Frame on" }).count()) > 0,
      "quick actions find frames by name",
    );
    await page.keyboard.press("Escape");
    await palette.waitFor({ state: "detached" });
  });

  await test.step("instances inserted by click don't land on top of things", async () => {
    /** Click the component in Assets and return the new instance's box, the main's box and what it overlaps. */
    async function insertByClick() {
      await page.evaluate(() => {
        for (const el of document.querySelector(".frame-host")!.shadowRoot!.querySelectorAll("[data-instance]"))
          el.setAttribute("data-seen", "");
      });
      await page.getByRole("tab", { name: "Assets" }).click();
      await page.locator(".asset-row").first().click();
      await settle(page);
      const r = await page.evaluate(() => {
        const root = document.querySelector(".frame-host")!.shadowRoot!;
        const inst = root.querySelector("[data-instance]:not([data-seen])") as HTMLElement | null;
        if (!inst) return null;
        // (No named helpers in here: the test runner's transpiler would wrap them in a __name() the page doesn't have.)
        const others = [...root.querySelectorAll("[data-name]")].filter((e) => e !== inst && !inst.contains(e) && !e.contains(inst));
        const r = inst.getBoundingClientRect().toJSON() as DOMRect;
        const overlaps = others
          .filter((o) => {
            const q = o.getBoundingClientRect();
            return r.left < q.right && q.left < r.right && r.top < q.bottom && q.top < r.bottom;
          })
          .map((o) => (o as HTMLElement).dataset.name);
        const main = root.querySelector("[data-component]")!.getBoundingClientRect().toJSON() as DOMRect;
        return { inst: r, main, overlaps, parent: (inst.parentElement as HTMLElement).dataset.name ?? "" };
      });
      await page.getByRole("tab", { name: "Layers" }).click();
      return r;
    }
    await page.locator(".frame-label", { hasText: "Home" }).click(); // the frame: free layout
    const intoFrame = await insertByClick();
    check(
      !!intoFrame && intoFrame.overlaps.length === 0,
      `an instance inserted into a free-layout frame doesn't overlap anything (${intoFrame?.overlaps.join(", ") || "none"})`,
    );
    await layer("Badge").first().click();
    const besideMain = await insertByClick();
    check(
      !!besideMain && besideMain.inst.left >= besideMain.main.right && Math.abs(besideMain.inst.top - besideMain.main.top) < 2,
      "with the main selected, the instance goes beside it, not on top",
    );
    await page.locator(".layer-row", { hasText: "Row" }).first().click();
    const intoRow = await insertByClick();
    check(intoRow?.parent === "Row" && intoRow.overlaps.length === 0, "into an auto layout container, it's appended in flow");
  });

  await test.step("versions: in-app prompt", async () => {
    await page.getByRole("button", { name: "Main menu" }).click();
    await menuItem("Version history…").click();
    const versions = page.getByRole("dialog", { name: "Version history" });
    await versions.getByRole("textbox", { name: "Version name" }).fill("First");
    await versions.getByRole("button", { name: "Save version" }).click();
    await eventually(async () => (await versions.getByText("First", { exact: true }).count()) > 0, "version saved");
    await versions.getByRole("button", { name: "Rename" }).first().click();
    const prompt = page.getByRole("dialog", { name: "Rename version" });
    await eventually(() => prompt.isVisible(), "renaming a version asks in an in-app dialog");
    await prompt.getByRole("textbox").fill("Renamed");
    await page.keyboard.press("Escape");
    await prompt.waitFor({ state: "detached" });
    check(await versions.isVisible(), "Escape closes only the top dialog");
    await versions.getByRole("button", { name: "Rename" }).first().click();
    await prompt.getByRole("textbox").fill("Renamed");
    await prompt.getByRole("button", { name: "Rename" }).click();
    await eventually(async () => (await versions.getByText("Renamed", { exact: true }).count()) > 0, "…and renames it");
    await page.keyboard.press("Escape");

    check(!nativeDialog, "no browser confirm/prompt popups were used");
  });

  await test.step("dark mode and a narrow window", async () => {
    await page.emulateMedia({ colorScheme: "dark" });
    // The card was renamed "Hero card" above (the old suite still looked for "Card", and timed out here).
    await layer("Hero card")
      .first()
      .click({ button: "right", position: { x: 5, y: 5 } })
      .catch(() => {});
    await settle(page);
    await shot("dark");
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 820, height: 700 });
    await settle(page);
    await shot("narrow");
    const overflow = await page.evaluate(() => {
      const over = (el: Element | null) => !!el && el.scrollWidth > el.clientWidth + 1;
      const tools = document.querySelector(".toolbar") as HTMLElement;
      const canvas = document.querySelector(".canvas-area") as HTMLElement;
      const t = tools.getBoundingClientRect();
      const c = canvas.getBoundingClientRect();
      return {
        tools: over(tools) || t.left < c.left || t.right > c.right,
        actions: over(document.querySelector('[role="group"][aria-label="File actions"]')),
      };
    });
    check(!overflow.tools, "the floating toolbar fits the canvas in an 820px window");
    check(!overflow.actions, "the panel's file actions fit an 820px window");
  });

  check(errors.length === 0, `no console errors${errors.length ? `: ${errors.slice(0, 3).join(" | ")}` : ""}`);
});
