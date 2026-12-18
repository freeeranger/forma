/**
 * Editor details: the minimap (shows the page's frames and the view, moves the view, zooms to
 * frames, hides and comes back), smooth scrolling, the editor's own tooltips (instead of the
 * browser's, with key caps, on hover and keyboard focus), and syntax highlighting wherever code
 * shows (Code tab, CSS fields, tokens.css, commands).
 */
import { join } from "node:path";
import { check, eventually, settle, test } from "./support/fixtures";

test.use({ viewport: { width: 1400, height: 860 } });

test("minimap, smooth scrolling, tooltips and highlighting @browsers", async ({ call, editor: page, out }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await test.step("highlighted connect command in Settings", async () => {
    await page.getByRole("button", { name: "Main menu" }).click();
    await page.getByRole("menuitem", { name: "Settings…" }).click();
    await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Agents" }).click();
    // Each client is a row with one action; its chevron shows what that copies.
    await page.getByRole("button", { name: "Show Claude Code setup" }).click();
    await eventually(
      async () => (await page.locator(".settings .hl-fn", { hasText: "claude" }).count()) === 1,
      "the connect command is highlighted",
    );
    check(
      /claude mcp add --transport http forma-\S+ http:\/\/\S+\/mcp/.test(
        (await page.locator(".settings .hl-fn").first().locator("..").textContent()) ?? "",
      ),
      "…and names the server after the design",
    );
    await page.keyboard.press("Escape");
  });

  await call("draw", {
    look: false,
    html: `
  <div data-name="Home" style="width: 1200px; background: #fef3c7"><h1 data-name="Title" style="font-size: 48px; color: var(--color-primary); padding: 24px">Hello</h1></div>
  <div data-name="Phone" style="width: 390px; height: 844px; background: #1e293b"><p data-name="Body" style="color: #fff">Hi</p></div>`,
  });
  await settle(page);

  const minimap = page.locator(".minimap");
  const camera = () => page.evaluate(() => (document.querySelector(".world") as HTMLElement).style.transform);

  await test.step("minimap", async () => {
    // Everything fits in view after drawing: nothing to navigate, so the minimap stays out of the way.
    await eventually(
      async () =>
        (await minimap.locator(".minimap-frame").count()) === 2 && (await minimap.evaluate((el) => el.classList.contains("is-idle"))),
      "the minimap fades away while everything is in view",
    );
    check(
      !(await minimap.locator(".minimap-view").isVisible()) && (await minimap.getByRole("button", { name: "Go to frame Home" }).isHidden()),
      "…invisible, so it's out of the tab order too",
    );
    await page.mouse.move(600, 400);
    await page.keyboard.press("Control+=");
    await page.keyboard.press("Control+=");
    await eventually(
      async () => await minimap.locator(".minimap-view").isVisible(),
      "zoomed in (part of the content off-screen), the minimap comes back",
    );
    await settle(page);
    check((await minimap.locator(".minimap-frame").count()) === 2, "it shows the page's frames");
    const colors = await minimap.locator(".minimap-frame").evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundColor));
    check(colors.includes("rgb(254, 243, 199)") && colors.includes("rgb(30, 41, 59)"), "frames show in their own background colors");
    const before = await camera();
    const map = (await minimap.locator(".minimap-map").boundingBox())!;
    await page.mouse.move(map.x + map.width - 6, map.y + map.height - 6);
    await page.mouse.down();
    await page.mouse.move(map.x + 10, map.y + 10, { steps: 6 });
    await page.mouse.up();
    await eventually(async () => (await camera()) !== before, "dragging on the minimap moves the view");
    await settle(page);
    await page.screenshot({ path: join(out, "details-minimap.png") });
    await minimap.getByRole("button", { name: "Go to frame Phone" }).click();
    await eventually(
      async () => (await page.locator(".layer-row.is-selected").first().textContent())?.includes("Phone") ?? false,
      "clicking a frame in the minimap selects it",
    );
    await settle(page);
    const phoneBox = await page.locator(".frame-host").nth(1).boundingBox();
    const vp = (await page.locator(".viewport").boundingBox())!;
    check(!!phoneBox && phoneBox.x >= vp.x && phoneBox.x + phoneBox.width <= vp.x + vp.width + 1, "…and brings it into view");
    await minimap.hover();
    await minimap.getByRole("button", { name: "Hide minimap" }).click();
    await eventually(async () => (await minimap.count()) === 0, "the minimap can be hidden");
    await page.getByRole("button", { name: /^Zoom/ }).click();
    await page.getByRole("menuitemcheckbox", { name: "Minimap" }).click();
    await eventually(async () => (await minimap.count()) === 1, "…and brought back from the zoom menu");
  });

  await test.step("smooth scrolling", async () => {
    const cam = () =>
      page.evaluate(() => {
        const m = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([-\d.]+)\)/.exec(
          (document.querySelector(".world") as HTMLElement).style.transform,
        )!;
        return { x: +m[1], y: +m[2], zoom: +m[3] };
      });
    await page.mouse.move(600, 400);
    await settle(page);
    const c0 = await cam();
    await page.mouse.wheel(0, 100); // one mouse wheel notch
    // The camera's y over the next 30 frames, with when each frame came. (A string, so the test runner's
    // transpiler doesn't wrap the inner function in a helper the page lacks.)
    const mid: [number, number][] = await page.evaluate(`new Promise((r) => {
  const ys = [];
  (function tick() {
    ys.push([performance.now(), +/translate\\([-\\d.]+px, ([-\\d.]+)px\\)/.exec(document.querySelector(".world").style.transform)[1]]);
    if (ys.length < 30) requestAnimationFrame(tick);
    else r(ys);
  })();
})`);
    const inBetween = mid.filter(([, y]) => y < c0.y - 1 && y > c0.y - 99);
    const between = inBetween.length;
    // The glide runs on real time (canvas/wheel.ts, ~165ms), so a browser short of frames (headless WebKit on a
    // busy machine draws a moving canvas at 3-15 fps) shows fewer steps. A jump lands on the first frame; so a
    // step in between plus taking 100ms or more to land is a glide too.
    const landed = mid.findIndex(([, y]) => Math.abs(y - (c0.y - 100)) < 1);
    const tookMs = landed > 0 ? Math.round(mid[landed][0] - mid[0][0]) : 0;
    check(
      between >= 3 || (between >= 1 && tookMs >= 100),
      `a wheel notch glides over several frames (${between} in between, landed after ${tookMs}ms)`,
    );
    await settle(page);
    check(Math.abs((await cam()).y - (c0.y - 100)) < 0.01, "…and lands exactly one notch (100px) further");
    await page.mouse.wheel(0, 100);
    await page.mouse.wheel(0, 100);
    await settle(page);
    check(Math.abs((await cam()).y - (c0.y - 300)) < 0.01, "notches in a row add up");
    const c1 = await cam();
    await page.mouse.wheel(0, 6); // trackpad-sized
    check(Math.abs((await cam()).y - (c1.y - 6)) < 0.01, "small trackpad deltas apply right away");
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -100);
    await page.keyboard.up("Control");
    await settle(page);
    const c2 = await cam();
    check(Math.abs(c2.zoom / c1.zoom - 1.25) < 0.01, `Ctrl+wheel zooms one 1.25× step (${(c2.zoom / c1.zoom).toFixed(3)})`);
    // The world point under the pointer stays put: (600 - viewport.x - cam.x) / zoom is the same before and after.
    const vpx = (await page.locator(".viewport").boundingBox())!;
    const wx = (c: { x: number; zoom: number }) => (600 - vpx.x - c.x) / c.zoom;
    check(Math.abs(wx(c2) - wx(c1)) < 0.5, "…around the pointer");
    // A high-resolution wheel (and Linux) splits a notch into small steps: still 1.25× a notch, not a pinch's rate.
    await page.keyboard.down("Control");
    for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -25);
    await page.keyboard.up("Control");
    await settle(page);
    const c3 = await cam();
    check(Math.abs(c3.zoom / c2.zoom - 1.25) < 0.01, `a notch in small steps zooms 1.25× too (${(c3.zoom / c2.zoom).toFixed(3)})`);
    // A pinch: ctrlKey set with no key down. It follows the fingers (10px ≈ 1.105×).
    await page
      .locator(".viewport")
      .evaluate((el) =>
        el.dispatchEvent(
          new WheelEvent("wheel", { deltaY: -10, ctrlKey: true, clientX: 600, clientY: 400, bubbles: true, cancelable: true }),
        ),
      );
    const c4 = await cam();
    check(Math.abs(c4.zoom / c3.zoom - Math.exp(0.1)) < 0.01, `a pinch follows the fingers (${(c4.zoom / c3.zoom).toFixed(3)})`);
    await page.getByRole("button", { name: /^Zoom/ }).click();
    await page.getByRole("menuitem", { name: "Zoom to fit" }).click();
    await settle(page);
  });

  await test.step("tooltips", async () => {
    const tooltip = page.locator(".tooltip");
    const hand = page.getByRole("button", { name: "Hand", exact: true });
    await hand.hover();
    await eventually(
      async () => (await tooltip.isVisible()) && (await tooltip.textContent()) === "HandH",
      "hovering a tool shows the editor's tooltip with its key cap",
    );
    check((await tooltip.locator("kbd").textContent()) === "H", "the shortcut shows as a key cap");
    check(
      (await hand.getAttribute("title")) === null && (await hand.getAttribute("data-tip")) === "Hand (H)",
      "the native title is gone (no browser tooltip)",
    );
    check((await hand.getAttribute("aria-label")) === "Hand", "the button keeps its accessible name");
    await page.screenshot({ path: join(out, "details-tooltip.png") });
    await page.getByRole("button", { name: "Frame", exact: true }).hover();
    await eventually(
      async () => (await tooltip.textContent())?.startsWith("Frame") ?? false,
      "moving to the next button shows its tooltip right away",
    );
    await page.keyboard.press("Escape");
    await eventually(async () => (await tooltip.count()) === 0, "Escape hides it");
    await page.mouse.move(700, 500);
    await page.getByRole("button", { name: "Hand", exact: true }).focus();
    await page.keyboard.press("Shift+Tab"); // to the toolbar's first tool, by keyboard
    await eventually(async () => (await tooltip.count()) === 1, "keyboard focus shows a tooltip too");
    const tipBox = await tooltip.boundingBox();
    check(!!tipBox && tipBox.x >= 0 && tipBox.x + tipBox.width <= 1400 && tipBox.y >= 0, "the tooltip stays inside the window");
    await page.mouse.click(700, 500);
  });

  await test.step("syntax highlighting", async () => {
    await page.locator(".layer-row", { hasText: "Title" }).first().click();
    await page.getByRole("tab", { name: "Code" }).click();
    const codePanel = page.locator(".code-panel");
    await eventually(async () => (await codePanel.locator(".hl-tag").count()) > 0, "the Code tab's HTML is highlighted (tags)");
    check(
      (await codePanel.locator(".hl-attr").count()) > 0 && (await codePanel.locator(".hl-string").count()) > 0,
      "…attributes and values",
    );
    await page.getByRole("radio", { name: "Inline" }).click();
    await eventually(
      async () => (await codePanel.locator(".hl-prop", { hasText: "font-size" }).count()) > 0,
      "inline styles are highlighted as CSS inside the HTML",
    );
    check((await codePanel.locator(".hl-var", { hasText: "--color-primary" }).count()) > 0, "token variables stand out");
    // Tailwind v4: the same HTML with Tailwind classes; the tokens they use come as @theme.
    const htmlCode = codePanel.getByRole("region", { name: "HTML code" });
    const cssCode = codePanel.getByRole("region", { name: "CSS code" });
    await page.getByRole("radio", { name: "Tailwind" }).click();
    await eventually(
      async () => /class="[^"]*\btext-primary\b/.test((await htmlCode.textContent()) ?? ""),
      "Tailwind: classes, with the color token as its theme name (text-primary)",
    );
    check(!/style=/.test((await htmlCode.textContent()) ?? ""), "…and no inline styles left");
    check(/@theme \{[\s\S]*--color-primary:/.test((await cssCode.textContent()) ?? ""), "…the token it uses is in @theme");
    await page.screenshot({ path: join(out, "details-code-tailwind.png") });
    await page.getByRole("tab", { name: "Design" }).click();
    await page.getByRole("tab", { name: "Code" }).click();
    check((await page.getByRole("radio", { name: "Tailwind" }).getAttribute("aria-checked")) === "true", "the code style is remembered");
    await page.getByRole("radio", { name: "CSS" }).click();
    await eventually(async () => (await codePanel.locator(".hl-selector").count()) > 0, "the CSS block is highlighted (selectors)");
    await page.screenshot({ path: join(out, "details-code.png") });

    await page.getByRole("tab", { name: "Design" }).click();
    const css = page.locator("section.prop-section", { has: page.locator("h3", { hasText: /^CSS$/ }) });
    await eventually(
      async () => (await css.locator(".kv-key.hl-prop").count()) > 0,
      "CSS property names in the properties panel are highlighted",
    );
    await eventually(
      async () => (await css.locator(".field-hl .hl-number", { hasText: "48px" }).count()) > 0,
      "…and their values, while not being edited",
    );
    const fontSize = css.locator(".kv-row", { has: page.locator(".kv-key", { hasText: "font-size" }) });
    const field = fontSize.locator("input");
    await field.click();
    await eventually(async () => (await fontSize.locator(".field-hl").isVisible()) === false, "editing shows the plain value");
    await field.fill("52px");
    await field.press("Enter");
    await eventually(
      async () => (await css.locator(".field-hl .hl-number", { hasText: "52px" }).count()) > 0,
      "…and the new value is highlighted after",
    );
    await page.locator(".layer-row", { hasText: "Body" }).first().click();
    await eventually(async () => (await css.locator(".field-hl .hl-color").count()) > 0, "colors get a swatch");
    await page.screenshot({ path: join(out, "details-css.png"), clip: { x: 1132, y: 0, width: 268, height: 860 } });

    await page.getByRole("tab", { name: "Variables" }).click();
    await page.getByRole("button", { name: "Edit as CSS" }).click();
    const editor = page.locator(".code-editor");
    await eventually(
      async () => (await editor.locator(".code-editor-under .hl-var").count()) > 5,
      "tokens.css is highlighted while editing it as CSS",
    );
    await editor.locator("textarea").click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("\n/* new */");
    await eventually(
      async () => (await editor.locator(".code-editor-under .hl-comment", { hasText: "/* new */" }).count()) === 1,
      "…and stays highlighted as you type",
    );
    const sizes = await editor.evaluate((el) => {
      const t = el.querySelector("textarea")!;
      const u = el.querySelector(".code-editor-under")!;
      return { lines: [t.scrollHeight, u.scrollHeight], widths: [t.scrollWidth, u.scrollWidth], bar: t.offsetWidth - t.clientWidth };
    });
    // Same line heights and text width. (A textarea's scrollWidth leaves out its right padding, 10px, and any scrollbar.)
    check(
      Math.abs(sizes.lines[0] - sizes.lines[1]) <= 2 && Math.abs(sizes.widths[1] - sizes.widths[0]) <= sizes.bar + 12,
      `the highlighting lines up with the text being typed (${JSON.stringify(sizes)})`,
    );

    await page.emulateMedia({ colorScheme: "dark" });
    await page.getByRole("tab", { name: "Design" }).click();
    await page.getByRole("tab", { name: "Code" }).click();
    await page.locator(".code-panel").waitFor();
    await settle(page);
    await page.screenshot({ path: join(out, "details-dark.png") });
  });

  check(errors.length === 0, `no page errors${errors.length ? `: ${errors[0]}` : ""}`);
});
