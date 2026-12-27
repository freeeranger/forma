/**
 * The editor on a phone (editor/src/app/phone/): the designs, the AI in a sheet, comments by a tap, small edits, the
 * layers, the preview; held upright and sideways; and in the Android app, whose bridge is stood in for here.
 */
import { join } from "node:path";
import { type BrowserContext, devices, type Page } from "@playwright/test";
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

/** What packages/android gives the page before its scripts run (Bridge.kt), and what the app does with it. */
async function inApp(ctx: BrowserContext) {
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
    w.formaAppInfo = { version: "1.2.0", device: "Pixel 9", dark: true, can: ["dictate", "share", "save", "back", "updates"] };
    w.sent = sent;
    w.fromApp = (event: object) => port.onmessage?.({ data: JSON.stringify(event) });
  });
  const page = await ctx.newPage();
  /** What the page told the app. */
  const sent = (type: string) =>
    page.evaluate((t) => (window as unknown as { sent: { type: string }[] }).sent.filter((m) => m.type === t), type) as Promise<
      Record<string, unknown>[]
    >;
  const tell = (event: object) => page.evaluate((e) => (window as unknown as { fromApp(e: object): void }).fromApp(e), event);
  /** The Back button, and the end of the gesture. */
  const back = () => page.evaluate(() => (window as unknown as { formaBack(): boolean }).formaBack());
  /** The gesture, held: how far the finger is. */
  const hold = async (...progress: number[]) => {
    await tell({ event: "back", phase: "start" });
    for (const p of progress) await tell({ event: "back", phase: "move", progress: p, edge: "left" });
  };
  const giveUp = () => tell({ event: "back", phase: "cancel" });
  return { page, sent, tell, back, hold, giveUp };
}

test("a personal server in the Android app", async ({ browser, out }) => {
  const server = await start(join(scratchDir("forma-e2e-phone-data"), "data"));
  const ctx = await browser.newContext(PHONE);
  try {
    const { page, sent, tell, back, hold, giveUp } = await inApp(ctx);
    await eventually(() => codeIn(server.log()), "the first start prints a code");
    await page.goto(`${server.url}/pair/${codeIn(server.log())}`);
    await page.getByRole("button", { name: "Connect" }).tap();
    await page.getByRole("heading", { name: "Designs" }).waitFor();
    await eventually(async () => (await sent("ready"))[0]?.page === "start", "the list of designs tells the app it's up");
    check((await sent("theme")).at(-1)?.dark === true, "…and which theme it's in");
    await page.getByRole("button", { name: /Switch server/ }).tap();
    check((await sent("servers")).length === 1, "the server's name opens the app's list of servers");
    check(await page.getByText("Version 1.3.0 is out").isVisible(), "a new version is offered above the designs");
    await page.screenshot({ path: join(out, "designs.png") });

    const scheme = (dark: boolean) => tell({ event: "scheme", dark });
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
    const inside = async () => (await sent("back")).at(-1)?.inside;
    check((await inside()) === true, "with Settings open, Back is the page's");
    check((await back()) === true && (await page.getByRole("dialog").count()) === 0, "it closes them");
    await eventually(async () => (await inside()) === false, "…and then is Android's");
    check((await back()) === false, "there's nothing left to go back from");
    await page.getByRole("button", { name: "New design" }).tap();
    const ask = page.getByRole("dialog", { name: "New design" });
    await page.waitForTimeout(400);
    const top = (await ask.boundingBox())!.y;
    await hold(0.3, 1);
    const down = (await ask.boundingBox())!.y - top;
    check(down > 15 && down <= 56, `a dialog at the bottom comes down a little under the gesture (${down})`);
    await page.screenshot({ path: join(out, "back-dialog.png") });
    await giveUp();
    await eventually(async () => (await ask.boundingBox())!.y === top, "…and goes back up when it's given up");
    await hold(1);
    check((await back()) === true, "the end of the gesture closes it");
    await eventually(async () => (await ask.count()) === 0 && (await inside()) === false, "…from where it was");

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
    const data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    await tell({ event: "attach", files: [{ name: "shot.png", type: "image/png", data }] });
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

    // More designs than fit: back from one of them, the list is where it was.
    const urls = await page.evaluate(() =>
      Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          fetch("/api/files", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: `More ${i}` }),
          }),
        ),
      ).then((all) => all.map((r) => r.status)),
    );
    check(
      urls.every((status) => status < 300),
      `there are more designs (${urls.join(" ")})`,
    );
    await page.goto(server.url);
    await page.getByText("More 0").waitFor();
    const list = page.locator("main");
    await list.evaluate((el) => el.scrollTo(0, 300));
    await page.waitForTimeout(400);
    await page.getByText("More 5").tap();
    await page.waitForURL(/\/d\/\w+/);
    await page.waitForSelector(".status.is-on");
    await page.goBack();
    await page.getByText("More 5").waitFor();
    check((await list.evaluate((el) => el.scrollTop)) === 300, "back from a design, the list is where it was");
  } finally {
    await ctx.close();
    await server.stop();
  }
});

test("the Back gesture in the Android app", async ({ call, server, browser, out }) => {
  await call("draw", { look: false, done: true, x: 0, y: 0, html: CARD });
  const ctx = await browser.newContext(PHONE);
  const { page, sent, back, hold, giveUp } = await inApp(ctx);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const shot = (name: string) => page.screenshot({ path: join(out, `back-${name}.png`) });
  const top = async () => Math.round((await sheet(page).boundingBox())!.y);
  const inside = async () => (await sent("back")).at(-1)?.inside;
  const rested = () => page.waitForTimeout(500);
  await page.goto(server.url);
  await page.waitForSelector(".status.is-on");
  await settle(page);

  await test.step("nothing open: the design is the app's to move", async () => {
    await hold(0.5);
    check((await inside()) === false, "the page says there's nothing to close in it");
    await giveUp();
    check((await back()) === false, "Back leaves the design");
  });

  await test.step("a sheet comes down a little, and no more", async () => {
    await page.locator(".ask-field").tap();
    await page.locator(".chat-panel").waitFor();
    await rested();
    const at = await top();
    await hold(0.1);
    check((await inside()) === true, "with the chat open Back is the page's");
    const early = (await top()) - at;
    await hold(0.1, 0.5, 1);
    const most = (await top()) - at;
    check(early > 5 && most > early && most <= 56, `it follows the finger, a little (${early}, then ${most})`);
    await shot("chat");
    await giveUp();
    await eventually(async () => (await top()) === at, "given up, it goes back up");
    await hold(1);
    check((await back()) === true, "let go, it closes");
    await eventually(async () => (await sheet(page).count()) === 0, "…all the way");
  });

  await test.step("in a sheet: the color picker, then the selection", async () => {
    await tapLayer(page, "Card");
    await sheet(page).getByRole("button", { name: "Deselect" }).waitFor();
    await rested();
    await sheet(page)
      .getByRole("button", { name: /^Another/ })
      .first()
      .tap();
    const picker = page.locator(".react-colorful");
    await picker.waitFor();
    await rested();
    const at = await top();
    const left = (await picker.boundingBox())!.x;
    await hold(1);
    const moved = (await picker.boundingBox())!.x - left;
    check(moved > 5 && moved <= 20 && (await top()) === at, `the picker moves aside in its sheet (${moved})`);
    await shot("picker");
    await back();
    await eventually(async () => (await picker.count()) === 0, "it's back to what's selected");
    check(await sheet(page).getByRole("button", { name: "Deselect" }).isVisible(), "…which stays selected");
    await rested();
    await hold(1);
    await shot("selection");
    await back();
    await eventually(async () => (await sheet(page).count()) === 0, "then that's let go of");
  });

  await test.step("a thread goes back to the list", async () => {
    await page.getByRole("button", { name: "Comments" }).tap();
    await sheet(page).getByRole("button", { name: "Close comments" }).waitFor();
    await rested();
    await tapLayer(page, "Card", 60, 40);
    await sheet(page).getByRole("textbox").fill("Too dark?");
    await sheet(page)
      .getByRole("button", { name: /^(Post|Comment|Send)/ })
      .tap();
    await sheet(page).getByRole("button", { name: "All comments" }).waitFor();
    await rested();
    await hold(1);
    await back();
    await eventually(() => sheet(page).getByRole("heading", { name: "Comments" }).isVisible(), "the list is there again");
    await hold(1);
    await back();
    await eventually(async () => (await sheet(page).count()) === 0, "…and closes next");
  });

  await test.step("a menu, and a full screen", async () => {
    await page.getByRole("button", { name: /main menu/ }).tap();
    const menu = page.getByRole("menu").first();
    await menu.waitFor();
    await page.waitForTimeout(250);
    const width = (await menu.boundingBox())!.width;
    await hold(1);
    const smaller = (await menu.boundingBox())!.width / width;
    check(smaller < 0.97 && smaller > 0.9, `a menu shrinks slightly (${smaller.toFixed(3)})`);
    await shot("menu");
    await giveUp();
    await eventually(async () => (await menu.boundingBox())!.width === width, "…and is itself again");
    await page.getByRole("menuitem", { name: "Settings…" }).tap();
    const settings = page.getByRole("dialog", { name: "Settings" });
    await settings.waitFor();
    await rested();
    await hold(0.2, 1);
    const r = (await settings.boundingBox())!;
    const { width: w, height: h } = page.viewportSize()!;
    check(r.width / w > 0.9 && r.width / w < 0.95 && r.x > 0 && r.x + r.width < w, "Settings draw back from the edges");
    check(r.height / h > 0.9, "…and still fill most of the screen");
    await shot("settings");
    await page.locator(".settings-page-menu").waitFor();
    check((await back()) === true, "they close");
    await eventually(async () => (await settings.count()) === 0, "…when the finger lifts");
    await page.getByRole("button", { name: "Preview" }).tap();
    await page.getByRole("button", { name: "Close preview" }).waitFor();
    await rested();
    await hold(1);
    await shot("preview");
    // Twice in a row: the second one doesn't wait for the first to be gone.
    check((await back()) === true && (await back()) === false, "Back twice closes the preview, then leaves the design");
    await eventually(async () => (await page.getByRole("dialog").count()) === 0, "nothing stays behind");
  });

  await test.step("without motion", async () => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.getByRole("button", { name: "Pages and layers" }).tap();
    await page.waitForTimeout(200);
    const at = await top();
    await hold(1);
    check((await top()) === at, "nothing moves under the gesture");
    await back();
    await eventually(async () => (await sheet(page).count()) === 0, "it still closes");
  });

  await test.step("held sideways", async () => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.setViewportSize({ width: 892, height: 412 });
    await page.getByRole("button", { name: "Pages and layers" }).tap();
    await rested();
    const x = (await sheet(page).boundingBox())!.x;
    await hold(1);
    const moved = (await sheet(page).boundingBox())!.x - x;
    check(moved > 5 && moved <= 20, `the column moves aside (${moved})`);
    await shot("sideways");
    await back();
    await eventually(async () => (await sheet(page).count()) === 0, "…and goes");
  });

  check(errors.length === 0, `no page errors (${errors.join("; ")})`);
  await ctx.close();
});
