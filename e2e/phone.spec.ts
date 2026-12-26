/**
 * The editor on a phone (editor/src/app/phone/): the designs, the AI in a sheet, comments by a tap, small edits, the
 * layers, the preview; held upright and sideways; and in the Android app, whose bridge is stood in for here.
 */
import { join } from "node:path";
import { devices, type Page } from "@playwright/test";
import { check, eventually, expect, inFrames, settle, test } from "./support/fixtures";
import { codeIn, start } from "./support/personal";
import { scratchDir } from "./support/server";

const PHONE = { ...devices["Pixel 7"], colorScheme: "dark" as const };

const CARD = `<div data-name="Pricing" style="width: 390px; height: 700px; background: #fff; position: relative">
  <div data-name="Card" style="position: absolute; left: 25px; top: 100px; width: 340px; display: flex; flex-direction: column; gap: 12px; padding: 24px; border-radius: 20px; background: #1c1917">
    <h2 data-name="Title" style="margin: 0; font-size: 28px; color: #ffffff">Pro</h2>
    <p data-name="Text" style="margin: 0; font-size: 18px; color: #a8a29e">For growing teams</p>
  </div>
</div>`;

const sheet = (page: Page) => page.locator(".sheet");
const overflows = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
/** Tap a layer on the canvas, `dx`, `dy` from its corner. */
const tapLayer = async (page: Page, name: string, dx = 8, dy = 8) => {
  const r = (await inFrames(page, `[data-name="${name}"]`))!;
  await page.touchscreen.tap(r.x + dx, r.y + dy);
};

test("the editor on a phone", async ({ call, server, browser, out }) => {
  await call("draw", { look: false, done: true, x: 0, y: 0, html: CARD });
  const ctx = await browser.newContext(PHONE);
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const shot = (name: string) => page.screenshot({ path: join(out, `${name}.png`) });
  const style = async (name: string) => (await inFrames(page, `[data-name="${name}"]`))!.style;

  await test.step("one bar at the top, one at the bottom", async () => {
    await page.goto(server.url);
    await page.waitForSelector(".status.is-on");
    await settle(page);
    check((await page.locator("html").getAttribute("data-phone")) === "portrait", "a phone gets its own layout");
    check(await page.locator(".ask-bar").isVisible(), "…with the bar to ask from");
    check((await page.locator(".left-panel, .right-panel").count()) === 0, "…and no side panels");
    check(!(await overflows(page)), "nothing sticks out sideways");
    const frame = (await inFrames(page, '[data-name="Pricing"]'))!;
    check(frame.x >= 0 && frame.x + frame.w <= 412, "the design fits the screen");
    await shot("canvas");
  });

  await test.step("tap a layer: its few controls slide up", async () => {
    await tapLayer(page, "Card");
    await sheet(page).getByRole("button", { name: "Deselect" }).waitFor();
    await eventually(async () => /Card/.test(await sheet(page).innerText()), "the sheet says what's selected");
    await page.waitForTimeout(600);
    await shot("edit");
    const corners = sheet(page).getByRole("slider", { name: "Corners" });
    const before = await style("Card");
    await corners.focus();
    await page.keyboard.press("ArrowRight");
    await eventually(async () => (await style("Card")) !== before, "the corners slider changes the layer");
    await page.getByRole("button", { name: "Undo" }).tap();
    await eventually(async () => /border-radius: 20px/.test(await style("Card")), "undo is in the top bar");
    await sheet(page).getByRole("button", { name: "Deselect" }).tap();
    await eventually(async () => await page.locator(".ask-bar").isVisible(), "closing the sheet lets go of the layer");
  });

  await test.step("text: twice on it, or Edit text", async () => {
    await page.waitForTimeout(500);
    await tapLayer(page, "Title");
    await page.waitForTimeout(80);
    await tapLayer(page, "Title");
    await page.getByRole("button", { name: "Done" }).waitFor();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Team");
    await page.getByRole("button", { name: "Done" }).tap();
    await eventually(
      () => page.evaluate(() => [...document.querySelectorAll(".frame-host")].some((f) => /Team/.test(f.shadowRoot?.textContent ?? ""))),
      "the text typed is in the design",
    );
    const close = sheet(page).getByRole("button", { name: "Deselect" });
    if (await close.isVisible()) await close.tap();
  });

  await test.step("comments: tap the design and write", async () => {
    await page.waitForTimeout(500);
    await page.getByRole("button", { name: "Comments" }).tap();
    await sheet(page).getByRole("button", { name: "Close comments" }).waitFor();
    await page.waitForTimeout(500);
    await tapLayer(page, "Card", 60, 40);
    await sheet(page).getByRole("textbox").fill("Too dark?");
    await sheet(page)
      .getByRole("button", { name: /^(Post|Comment|Send)/ })
      .tap();
    await eventually(async () => (await page.locator(".comment-pin").count()) === 1, "the comment gets its pin");
    check(await sheet(page).getByText("Too dark?").isVisible(), "…and stays open");
    await shot("comment");
    await sheet(page).getByRole("button", { name: "Close comments" }).tap();
    await page.waitForTimeout(400);
    await page.locator(".comment-pin").tap();
    await eventually(() => sheet(page).getByText("Too dark?").isVisible(), "tapping the pin opens it again");
    await sheet(page).getByRole("button", { name: "Close comments" }).tap();
  });

  await test.step("the AI, one tap away", async () => {
    await page.locator(".ask-field").tap();
    const chat = page.locator(".chat-panel");
    await chat.locator(".chat-setup, .chat-input").first().waitFor();
    const use = page.getByRole("button", { name: "Use Claude Code" });
    if (await use.isVisible()) await use.tap();
    const box = chat.locator(".chat-input textarea");
    await box.waitFor();
    check(
      await box.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize) >= 16),
      "text big enough that no browser zooms in on it",
    );
    await box.fill("Make a frame");
    await chat.getByRole("button", { name: "Send" }).tap();
    await eventually(() => chat.getByText("Made a frame").isVisible(), "a message is answered", 30_000);
    await shot("chat");
    await page.getByRole("button", { name: "Close chat" }).tap();
  });

  await test.step("layers, and what's behind the name", async () => {
    await page.waitForTimeout(500);
    await page.getByRole("button", { name: "Pages and layers" }).tap();
    await sheet(page).locator(".layer-row", { hasText: "Pricing" }).first().tap();
    await eventually(() => sheet(page).getByRole("button", { name: "Deselect" }).isVisible(), "a layer picked in the list is selected");
    await sheet(page).getByRole("button", { name: "Deselect" }).tap();
    await page.getByRole("button", { name: /main menu/ }).tap();
    await page.getByRole("menuitem", { name: "Design brief…" }).tap();
    const brief = page.getByRole("dialog", { name: "Design brief" });
    await brief.waitFor();
    await page.waitForTimeout(400);
    const box = (await brief.boundingBox())!;
    check(box.x === 0 && Math.round(box.y + box.height) === page.viewportSize()!.height, "dialogs come from the bottom edge");
    await page.keyboard.press("Escape");
  });

  await test.step("the preview fills the screen", async () => {
    await page.getByRole("button", { name: "Preview" }).tap();
    const close = page.getByRole("button", { name: "Close preview" });
    await close.waitFor();
    const frame = (await page.locator("iframe").first().boundingBox())!;
    check(Math.round(frame.width) >= 410, "edge to edge");
    await shot("preview");
    await close.tap();
    await page.locator(".ask-bar").waitFor();
  });

  await test.step("held sideways, the sheet is a column", async () => {
    // The design up under the top bar, out of the middle.
    const bottom = async () => {
      const r = (await inFrames(page, '[data-name="Pricing"]'))!;
      return r.y + r.h;
    };
    await page.mouse.move(200, 400);
    for (let i = 0; i < 40 && (await bottom()) > 200; i++) {
      await page.mouse.wheel(0, 40);
      await page.waitForTimeout(50);
    }
    check((await bottom()) <= 200 && (await bottom()) > 60, "the design moves up");
    await page.setViewportSize({ width: 892, height: 412 });
    await eventually(
      async () => (await page.locator("html").getAttribute("data-phone")) === "landscape",
      "the layout turns with the phone",
    );
    await page.waitForTimeout(300);
    check((await bottom()) > 180 && (await bottom()) < 412, "what could be seen of the design still can");
    await page.getByRole("button", { name: "Pages and layers" }).tap();
    await page.waitForTimeout(600);
    const box = (await sheet(page).boundingBox())!;
    check(box.x > 350 && Math.round(box.x + box.width) === 892, "it opens at the right");
    await shot("sideways");
  });

  await settle(page);
  check(errors.length === 0, `no page errors (${errors.join("; ")})`);
  await ctx.close();
});

test("a personal server in the Android app", async ({ browser, out }) => {
  const server = await start(join(scratchDir("forma-e2e-phone-data"), "data"));
  const ctx = await browser.newContext(PHONE);
  try {
    // What packages/android gives the page before its scripts run (Bridge.kt).
    await ctx.addInitScript(() => {
      type Message = { id: number; type: string };
      const w = window as unknown as Record<string, unknown>;
      const sent: Message[] = [];
      const status = {
        current: "1.2.0",
        prefs: { channel: "nightly", mode: "auto" },
        phase: "available",
        update: { version: "1.3.0", channel: "nightly", commit: null, date: null, page: null },
        progress: null,
        checkedAt: Date.now(),
        error: null,
        manual: null,
      };
      const port = {
        onmessage: null as ((e: { data: string }) => void) | null,
        postMessage(text: string) {
          const m = JSON.parse(text) as Message;
          sent.push(m);
          const value = m.type === "updates" ? status : null;
          queueMicrotask(() => port.onmessage?.({ data: JSON.stringify({ id: m.id, value }) }));
        },
      };
      w.formaApp = port;
      w.formaAppInfo = { version: "1.2.0", device: "Pixel 9", dark: true, can: ["dictate", "share", "save", "updates"] };
      w.sent = sent;
      w.fromApp = (event: object) => port.onmessage?.({ data: JSON.stringify(event) });
    });
    const page = await ctx.newPage();
    const sent = (type: string) =>
      page.evaluate((t) => (window as unknown as { sent: { type: string }[] }).sent.filter((m) => m.type === t), type) as Promise<
        Record<string, unknown>[]
      >;
    const back = () => page.evaluate(() => (window as unknown as { formaBack(): boolean }).formaBack());

    await eventually(() => codeIn(server.log()), "the first start prints a code");
    await page.goto(`${server.url}/pair/${codeIn(server.log())}`);
    await page.getByRole("button", { name: "Connect" }).tap();
    await page.getByRole("heading", { name: "Designs" }).waitFor();
    check((await sent("ready"))[0]?.page === "start", "the list of designs tells the app it's up");
    check((await sent("theme")).at(-1)?.dark === true, "…and which theme it's in");
    await page.getByRole("button", { name: /Switch server/ }).tap();
    check((await sent("servers")).length === 1, "the server's name opens the app's list of servers");
    check(await page.getByText("Version 1.3.0 is out").isVisible(), "a new version is offered above the designs");
    await page.screenshot({ path: join(out, "designs.png") });

    const scheme = (dark: boolean) =>
      page.evaluate((d) => (window as unknown as { fromApp(e: object): void }).fromApp({ event: "scheme", dark: d }), dark);
    const shown = () => page.locator("html").getAttribute("data-theme");
    await scheme(false);
    check((await shown()) === "light" && (await sent("theme")).at(-1)?.dark === false, "the page turns light with the app");
    await scheme(true);
    check((await shown()) === "dark", "…and dark again");

    await page.getByRole("button", { name: "Settings" }).tap();
    await page.locator(".settings-page-menu").tap();
    await page.getByRole("menuitemcheckbox", { name: "Updates" }).tap();
    await expect.soft(page.getByText("1.3.0 is available")).toBeVisible();
    await page.getByRole("button", { name: "Update", exact: true }).tap();
    check((await sent("installUpdate")).length === 1, "an update is installed from Settings");
    await page.getByRole("radio", { name: "Stable" }).tap();
    check((await sent("updatePrefs"))[0]?.channel === "stable", "…where the channel is picked too");
    await page.screenshot({ path: join(out, "updates.png") });
    check((await back()) === true && (await page.getByRole("dialog").count()) === 0, "the phone's Back closes Settings");
    check((await back()) === false, "…and then is the app's");

    await page.getByRole("button", { name: "New design" }).tap();
    await page.getByRole("dialog", { name: "New design" }).getByLabel("Name").fill("Pocket app");
    await page.getByRole("button", { name: "Create" }).tap();
    await page.waitForURL(/\/d\/\w+/);
    await page.waitForSelector(".status.is-on");
    check((await sent("ready"))[0]?.page === "design", "a design tells the app it's up");
    await page.locator(".ask-field").tap();
    const chat = page.locator(".chat-panel");
    await page.getByRole("button", { name: "Use Claude Code" }).tap();
    await chat.locator(".chat-input textarea").fill("Make a frame");
    await chat.getByRole("button", { name: "Send" }).tap();
    await eventually(async () => (await sent("watchChat"))[0]?.name === "Pocket app", "a reply under way is the app's to watch");
    await eventually(() => chat.getByText("Made a frame").isVisible(), "…and is answered", 30_000);
    await page.evaluate(() => {
      const data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
      (window as unknown as { fromApp(e: object): void }).fromApp({
        event: "attach",
        files: [{ name: "shot.png", type: "image/png", data }],
      });
    });
    await eventually(
      async () => (await chat.locator(".chat-input img").count()) === 1,
      "a picture shared to the app is on the next message",
    );
    check((await back()) === true, "Back closes the chat");
    await eventually(() => page.locator(".ask-bar").isVisible(), "…and shows the design");

    await page
      .getByRole("button", { name: "Settings" })
      .or(page.getByRole("button", { name: /main menu/ }))
      .first()
      .tap();
    await page.getByRole("menuitem", { name: "Settings…" }).tap();
    await page.getByRole("radio", { name: "Light" }).tap();
    check((await sent("pickTheme")).at(-1)?.theme === "light", "a picked theme is the app's too");
  } finally {
    await ctx.close();
    await server.stop();
  }
});
