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
/** Name the open design, from the menu behind its name. */
const rename = async (page: Page, name: string) => {
  await page.getByRole("button", { name: /main menu/ }).tap();
  await page.getByRole("menuitem", { name: "Rename" }).tap();
  await page.getByRole("dialog", { name: "Rename design" }).getByLabel("Name").fill(name);
  await page.getByRole("button", { name: "Rename", exact: true }).tap();
  await page.getByRole("button", { name: `${name}, main menu` }).waitFor();
};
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
    check((await page.getByRole("region", { name: /^(Left|Right) panel$/ }).count()) === 0, "…and no side panels");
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
    await page.waitForTimeout(600);
    const high = async () => (await sheet(page).boundingBox())!.height;
    const small = await high();
    check(small < page.viewportSize()!.height * 0.4, `the design stays in view while you think of something to say (${small})`);
    check(await chat.getByRole("button", { name: "Try 3 variations" }).isVisible(), "…with ideas for the frame that's there");
    check((await chat.getByText("What should").count()) === 0, "…and no question about an empty design");
    await shot("chat-first");
    await box.fill("One\nTwo\nThree\nFour\nFive\nSix");
    await eventually(async () => (await high()) > small + 60, "the sheet grows with what you write");
    const send = (await chat.getByRole("button", { name: "Send" }).boundingBox())!;
    check(send.y + send.height <= page.viewportSize()!.height, "…with the send button still on it");
    await box.fill("Make a frame");
    await chat.getByRole("button", { name: "Send" }).tap();
    await eventually(() => chat.getByText("Made a frame").isVisible(), "a message is answered", 30_000);
    await eventually(async () => (await high()) > page.viewportSize()!.height * 0.45, "a conversation gets more room");
    await shot("chat");
    await page.getByRole("button", { name: "Close chat" }).tap();
  });

  await test.step("writing to it with the keyboard up", async () => {
    const full = page.viewportSize()!;
    // What a keyboard does to the page: it leaves the upper half.
    const keyboard = (up: boolean) => page.setViewportSize({ ...full, height: up ? 480 : full.height });
    const chat = page.locator(".chat-panel");
    const box = chat.locator(".chat-input textarea");
    const top = async () => (await sheet(page).boundingBox())!.y;
    const bar = (await page.locator(".file-header").boundingBox())!.height;
    /** How much of a frame can be seen between the top bar and the sheet. */
    const design = async () => {
      const end = await top();
      return page.evaluate(
        ([from, to]) =>
          Math.max(
            0,
            ...[...document.querySelectorAll(".frame-host")].map((f) => {
              const r = f.getBoundingClientRect();
              return r.right > 0 && r.left < innerWidth ? Math.min(r.bottom, to) - Math.max(r.top, from) : 0;
            }),
          ),
        [bar, end],
      );
    };
    const frame = async () => (await inFrames(page, '[data-name="Pricing"]'))!;
    await page.waitForTimeout(500);
    const before = await frame();

    await page.locator(".ask-field").tap();
    await box.waitFor();
    await keyboard(true);
    await eventually(async () => (await top()) > 480 * 0.6, "asked from the design, there's only the box to write in");
    await eventually(async () => (await design()) >= 10, "…with the design above it");
    await shot("keyboard-ask");
    await sheet(page).getByRole("button", { name: "Change the height" }).tap();
    await eventually(async () => (await top()) < bar, "pulled up, the conversation has all the room there is");
    check(await chat.getByText("Made a frame").isVisible(), "…at what was said last");
    await box.fill("One\nTwo\nThree\nFour\nFive\nSix\nSeven\nEight");
    await page.waitForTimeout(500);
    const send = (await chat.getByRole("button", { name: "Send" }).boundingBox())!;
    check(send.y + send.height <= 480, "a long message doesn't push the send button under the keyboard");
    await box.fill("");
    // Back puts the keyboard away; the field keeps its focus.
    await keyboard(false);
    await eventually(async () => (await top()) > full.height * 0.3, "without the keyboard the design is back in view");
    await box.tap();
    await keyboard(true);
    await eventually(async () => (await top()) < bar, "writing in the chat itself, it's the conversation that stays");
    const reply = (await chat.getByText("Made a frame").boundingBox())!;
    const input = (await chat.locator(".chat-input").boundingBox())!;
    check(reply.y > (await top()) && reply.y + reply.height <= input.y, "…with the last reply right above the box");
    await shot("keyboard-chat");
    await keyboard(false);
    await page.getByRole("button", { name: "Close chat" }).tap();
    await eventually(async () => {
      const now = await frame();
      return Math.abs(now.x - before.x) < 1 && Math.abs(now.y - before.y) < 1 && Math.abs(now.w - before.w) < 1;
    }, "afterwards the design is where it was");
  });

  await test.step("a comment to the AI reads like one", async () => {
    await page.waitForTimeout(500);
    await page.getByRole("button", { name: "Comments" }).tap();
    await sheet(page).getByRole("button", { name: "Close comments" }).waitFor();
    await page.waitForTimeout(500);
    await tapLayer(page, "Claude Code frame", 60, 5);
    await sheet(page).getByRole("textbox").fill("@AI can this be warmer?");
    await sheet(page)
      .getByRole("button", { name: /^(Post|Comment|Send)/ })
      .tap();
    const chat = page.locator(".chat-panel");
    const mine = chat.locator(".chat-msg.is-user").last();
    await eventually(async () => /can this be warmer\?/.test((await mine.textContent()) ?? ""), "it goes to the chat");
    check(!/Handle comment|resolve it/.test(await chat.innerText()), "…as you wrote it, without the instructions around it");
    await eventually(async () => (await chat.getByRole("button", { name: "Stop" }).count()) === 0, "it's answered", 30_000);
    await shot("chat-comment");
    await mine.getByRole("button", { name: "Comment" }).tap();
    await eventually(() => sheet(page).getByRole("button", { name: "Close comments" }).isVisible(), "its label leads to the thread");
    await sheet(page).getByRole("button", { name: "Close comments" }).tap();
    await page.waitForTimeout(400);
    await page.locator(".ask-field").tap();
    await chat.waitFor();
    await page.getByRole("button", { name: "Close chat" }).tap();
  });

  await test.step("layers, and what's behind the name", async () => {
    await page.waitForTimeout(500);
    await page.getByRole("button", { name: "Pages and layers" }).tap();
    await sheet(page).locator(".layer-row", { hasText: "Pricing" }).first().tap();
    await eventually(() => sheet(page).getByRole("button", { name: "Deselect" }).isVisible(), "a layer picked in the list is selected");
    await sheet(page).getByRole("button", { name: "Deselect" }).tap();
    await page.getByRole("button", { name: /main menu/ }).tap();
    await page.getByRole("menuitem", { name: "Design brief" }).tap();
    const brief = page.getByRole("dialog", { name: "Design brief" });
    await brief.waitFor();
    await page.waitForTimeout(400);
    const box = (await brief.boundingBox())!;
    check(box.x === 0 && Math.round(box.y + box.height) === page.viewportSize()!.height, "dialogs come from the bottom edge");
    await page.keyboard.press("Escape");
  });

  await test.step("layers are moved by their handles", async () => {
    await page.waitForTimeout(500);
    await page.getByRole("button", { name: "Pages and layers" }).tap();
    await page.waitForTimeout(600);
    const { take } = await finger(page);
    const row = (name: string) =>
      sheet(page).locator(".layer-row", { has: page.locator(".layer-name", { hasText: new RegExp(`^${name}$`) }) });
    if (!(await row("Title").count())) await row("Card").getByRole("button", { name: "Expand" }).tap();
    const middle = async (name: string) => {
      const r = (await row(name).locator(".layer-handle").boundingBox())!;
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, h: r.height };
    };
    const order = () =>
      inFrames(page, '[data-name="Card"]').then(() =>
        page.evaluate(() => {
          for (const f of document.querySelectorAll(".frame-host")) {
            const card = f.shadowRoot?.querySelector('[data-name="Card"]');
            if (card) return [...card.children].map((el) => el.getAttribute("data-name")).join(" ");
          }
          return "";
        }),
      );
    check((await order()) === "Title Text", "the title is above the text");
    const from = await middle("Text");
    const to = await middle("Title");
    const at = (await sheet(page).boundingBox())!.y;
    const drop = await take(from, { x: to.x, y: to.y - to.h * 0.35 });
    check(await page.locator(".layer-drag").isVisible(), "a layer's name comes along with the finger");
    check((await sheet(page).boundingBox())!.y === at, "…and the sheet stays where it is");
    await shot("layer-drag");
    await drop();
    await eventually(async () => (await order()) === "Text Title", "let go, it's where the line was");
    check((await page.locator(".layer-drag").count()) === 0 && (await page.getByRole("menu").count()) === 0, "…and nothing else opens");
    check(await sheet(page).getByRole("button", { name: "Search layers" }).isVisible(), "…nor is it picked");
    await page.getByRole("button", { name: "Undo" }).tap();
    await eventually(async () => (await order()) === "Title Text", "one Undo puts it back");
    await sheet(page).getByRole("button", { name: /Close/ }).tap();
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

  await test.step("a message that isn't sent yet", async () => {
    const chat = page.locator(".chat-panel");
    const box = chat.locator(".chat-input textarea");
    const ask = page.locator(".ask-field");
    const later = "Make the price larger, and the button green";
    await ask.tap();
    await box.fill(later);
    await page.getByRole("button", { name: "Close chat" }).tap();
    await eventually(async () => (await ask.innerText()) === later, "closing the chat leaves it on the bar");
    await page.waitForTimeout(400);
    await shot("chat-unsent");
    // As when the phone dropped the page in the meantime.
    await page.reload();
    await eventually(async () => (await ask.innerText()) === later, "…also after a reload");
    await ask.tap();
    await eventually(async () => (await box.inputValue()) === later, "…and in the chat again");
    await box.fill("");
    await page.waitForTimeout(600);
    await page.getByRole("button", { name: "Close chat" }).tap();
    await eventually(async () => (await sheet(page).count()) === 0, "the chat closes");
    check((await ask.innerText()) === "Ask for a change", "with nothing written it asks for something");
  });

  await test.step("how hard the AI thinks, in the menu of its models", async () => {
    const full = page.viewportSize()!;
    // A small phone: the levels start below its edge.
    await page.setViewportSize({ ...full, height: 560 });
    await page.locator(".ask-field").tap();
    await page.locator(".chat-model-btn").waitFor();
    await page.waitForTimeout(600);
    await page.locator(".chat-model-btn").tap();
    await page.getByRole("menuitem", { name: /^Thinking/ }).tap();
    const last = page.getByRole("menuitemcheckbox", { name: "Max", exact: true });
    await eventually(async () => {
      const box = await last.boundingBox();
      return !!box && box.y + box.height <= 560;
    }, "what unfolds at the end of a long menu comes into view");
    await shot("chat-thinking");
    await last.tap();
    await page.locator(".chat-model-btn").tap();
    const now = page.getByRole("menuitem", { name: /^Thinking/ });
    await eventually(async () => /Max/.test(await now.innerText()), "the menu says which it is");
    await page.keyboard.press("Escape");
    await eventually(async () => (await page.locator('[role^="menuitem"]').count()) === 0, "the menu closes");
    await page.setViewportSize(full);
    await page.getByRole("button", { name: "Close chat" }).tap();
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

/** What the app says about its updates (AppUpdates.kt). */
const STATUS = {
  current: "1.2.0",
  prefs: { channel: "canary", mode: "auto" },
  phase: "available",
  update: { version: "1.3.0", channel: "canary", page: "https://example.com/new" },
  progress: null,
  checkedAt: Date.now(),
  error: null,
  manual: null,
  waiting: false,
  asks: true,
};

/** What packages/android gives the page before its scripts run (Bridge.kt), and what the app does with it. */
async function inApp(ctx: BrowserContext) {
  await ctx.addInitScript((first) => {
    const status = JSON.parse(localStorage.getItem("test.updates") ?? "null") ?? first;
    type Message = { id: number; type: string };
    const w = window as unknown as Record<string, unknown>;
    const sent: Message[] = [];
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
    w.formaAppInfo = {
      version: status.current,
      device: "Pixel 9",
      dark: true,
      can: ["dictate", "share", "save", "back", "updates"],
    };
    w.sent = sent;
    w.fromApp = (event: object) => port.onmessage?.({ data: JSON.stringify(event) });
  }, STATUS);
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
    // An earlier app says which edge the finger came from: whichever it is, things go the way they came.
    for (const p of progress) await tell({ event: "back", phase: "move", progress: p, edge: "right" });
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
    const card = page.getByRole("region", { name: "Forma's own updates" });
    const update = card.getByRole("button", { name: "Update", exact: true });
    check((await card.innerText()).includes("Update available\n1.3.0"), "a new version is offered above the designs");
    await page.screenshot({ path: join(out, "designs.png") });
    await update.tap();
    check((await sent("installUpdate")).length === 1, "…and installed from there");
    const newer = { ...STATUS, phase: "downloading", progress: 0.42 };
    await tell({ event: "updates", status: newer });
    check((await card.innerText()).includes("Downloading… 42%") && (await update.count()) === 0, "it says how far it is");
    await tell({ event: "updates", status: { ...newer, phase: "installing", waiting: true } });
    check(await card.getByText("Waiting for the AI to finish").isVisible(), "…what it waits for");
    await tell({ event: "updates", status: { ...newer, phase: "installing" } });
    check(await card.getByText("Forma closes when it's done").isVisible(), "…what happens next");
    await tell({ event: "updates", status: { ...STATUS, error: "Check your connection" } });
    check(await card.getByRole("button", { name: "Try again" }).isVisible(), "…and when it didn't work");
    await tell({ event: "updates", status: { ...STATUS, phase: "ready" } });
    await eventually(async () => (await card.count()) === 0, "one that goes in by itself says nothing");
    await tell({ event: "updates", status: STATUS });
    await update.waitFor();

    const scheme = (dark: boolean) => tell({ event: "scheme", dark });
    const shown = () => page.locator("html").getAttribute("data-theme");
    await scheme(false);
    check((await shown()) === "light" && (await sent("theme")).at(-1)?.dark === false, "the page turns light with the app");
    await scheme(true);
    check((await shown()) === "dark", "…and dark again");

    await page.getByRole("button", { name: "Settings" }).tap();
    const pages = page.getByRole("navigation", { name: "Settings pages" });
    check((await pages.getByRole("button", { name: "Agents" }).count()) === 0, "Settings list their pages, but for a computer's");
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(out, "settings.png") });
    await pages.getByRole("button", { name: "Updates" }).tap();
    await expect.soft(page.getByText("Version 1.3.0")).toBeVisible();
    await expect.soft(page.getByText("You have 1.2.0")).toBeVisible();
    await expect.soft(page.getByRole("link", { name: "What's new" })).toHaveAttribute("href", "https://example.com/new");
    await page.getByRole("button", { name: "Update", exact: true }).tap();
    check((await sent("installUpdate")).length === 2, "an update is installed from Settings");
    await page.getByRole("radio", { name: "Stable" }).tap();
    check((await sent("updatePrefs"))[0]?.channel === "stable", "…where the channel is picked too");
    await page.screenshot({ path: join(out, "updates.png") });
    // An app from before 0.5.0 calls it nightly, and knows no other name.
    const earlier = (channel: string) =>
      tell({ event: "updates", status: { ...STATUS, current: "0.5.1-nightly.13", prefs: { channel, mode: "auto" } } });
    const canary = page.getByRole("radio", { name: "Canary" });
    await earlier("nightly");
    await expect.soft(canary).toBeChecked();
    await earlier("stable");
    await canary.tap();
    check((await sent("updatePrefs")).at(-1)?.channel === "nightly", "an earlier app gets the name it knows");
    await tell({ event: "updates", status: STATUS });
    const inside = async () => (await sent("back")).at(-1)?.inside;
    check((await inside()) === true, "with Settings open, Back is the page's");
    const title = page.getByRole("heading", { name: "Updates", exact: true });
    const was = (await title.boundingBox())!.x;
    await hold(0.4, 1);
    const along = ((await title.boundingBox())!.x - was) / page.viewportSize()!.width;
    check(along > 0.2 && along < 0.25, `a page slides a part of the way under the gesture (${along.toFixed(2)})`);
    check(await pages.isVisible(), "…with the list of them behind it");
    await page.screenshot({ path: join(out, "back-page.png") });
    check((await back()) === true, "let go, it goes the rest");
    await eventually(async () => (await title.count()) === 0, "from a page it goes to the list of them");
    check((await back()) === true, "without the gesture they slide away too");
    await eventually(async () => (await page.getByRole("dialog").count()) === 0, "…and are closed");
    await eventually(async () => (await inside()) === false, "…and then is Android's");
    check((await back()) === false, "there's nothing left to go back from");
    // The app was replaced, and opened again.
    await page.evaluate((now) => localStorage.setItem("test.updates", JSON.stringify(now)), {
      ...STATUS,
      current: "1.3.0",
      phase: "idle",
      update: null,
    });
    await page.reload();
    await card.getByText("Updated", { exact: true }).waitFor();
    check((await card.innerText()).includes("1.3.0"), "back as the newer version, it says so");
    check((await card.getByRole("link", { name: "What's new" }).getAttribute("href")) === "https://example.com/new", "…with what's new");
    await page.screenshot({ path: join(out, "updated.png") });
    await page.reload();
    await page.getByRole("heading", { name: "Designs" }).waitFor();
    await page.waitForTimeout(500);
    check((await card.count()) === 0, "…once");
    await page.getByRole("button", { name: "New design" }).tap();
    await page.waitForURL(/\/d\/\w+/);
    await page.waitForSelector(".status.is-on");
    check(await page.getByText("Untitled", { exact: true }).isVisible(), "a new design is there at once, without a question");
    await page.getByRole("button", { name: /main menu/ }).tap();
    await page.getByRole("menuitem", { name: "Rename" }).tap();
    const ask = page.getByRole("dialog", { name: "Rename design" });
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
    await eventually(async () => (await ask.count()) === 0, "…from where it was");

    await rename(page, "Pocket app");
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
    await tell({ event: "text", text: "Pricing that scales https://example.com/pricing." });
    const web = page.getByRole("dialog", { name: /Import/ });
    await eventually(
      async () => (await web.getByLabel("Address").inputValue()) === "https://example.com/pricing",
      "a link shared to the app is a page to import",
    );
    check(/Phone/.test(await web.getByRole("combobox").first().innerText()), "…as a phone sees it");
    await page.screenshot({ path: join(out, "shared-link.png") });
    await back();
    await eventually(async () => (await web.count()) === 0, "…or not");
    await tell({ event: "text", text: "Calm, like our spring campaign." });
    await eventually(
      async () => (await chat.locator(".chat-input textarea").inputValue()) === "Calm, like our spring campaign.",
      "other words are for the next message",
    );
    await back();
    await eventually(() => page.locator(".ask-bar").isVisible(), "…which can wait");

    await page
      .getByRole("button", { name: "Settings" })
      .or(page.getByRole("button", { name: /main menu/ }))
      .first()
      .tap();
    await page.getByRole("menuitem", { name: "Settings" }).tap();
    await pages.getByRole("button", { name: "Appearance" }).tap();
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
    check(
      await page.evaluate(
        () => document.querySelector("main")!.scrollWidth <= innerWidth && document.documentElement.scrollWidth <= innerWidth,
      ),
      "the list fits the screen",
    );
    check((await page.locator(".dash-card").count()) === 13, "…with every design in it");
    await page.screenshot({ path: join(out, "list.png") });
    const search = page.getByRole("searchbox", { name: "Search designs" });
    await search.fill("pocket");
    await eventually(async () => (await page.getByText(/^More \d+$/).count()) === 0, "with many designs they can be searched");
    check(await page.getByText("Pocket app").isVisible(), "…by name");
    await search.fill("nothing like it");
    check(await page.getByText(/No designs match/).isVisible(), "…and says so when there's none");
    await page.screenshot({ path: join(out, "search.png") });
    await search.fill("");
    await page.getByText("More 5").waitFor();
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
    await page.locator(".chat-setup, .chat-input").first().waitFor();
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
    check(moved > 5 && moved <= 32 && (await top()) === at, `the picker moves aside in its sheet (${moved})`);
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
    await rested();
    const at = (await menu.boundingBox())!.y;
    await hold(1);
    const down = (await menu.boundingBox())!.y - at;
    check(down > 15 && down <= 56, `a menu comes down a little too (${down})`);
    await shot("menu");
    await giveUp();
    await eventually(async () => (await menu.boundingBox())!.y === at, "…and goes back up");
    await page.getByRole("menuitem", { name: "Settings" }).tap();
    const settings = page.getByRole("dialog", { name: "Settings" });
    await settings.waitFor();
    await rested();
    await hold(0.2, 1);
    const { width: w, height: h } = page.viewportSize()!;
    const r = (await settings.boundingBox())!;
    check(r.x / w > 0.2 && r.x / w < 0.25, `Settings slide a part of the way (${(r.x / w).toFixed(2)})`);
    check(Math.round(r.width) === w && Math.round(r.height) === h, "…and stay as big as they are");
    const under = (await page.locator("#root").boundingBox())!.x;
    check(under < 0 && under > -w / 4, `the design comes along behind them (${under})`);
    await shot("settings");
    await giveUp();
    await eventually(async () => (await settings.boundingBox())!.x === 0, "given up, they slide back");
    await hold(1);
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
    await eventually(async () => (await page.locator("#root").boundingBox())!.x === 0, "the design is back in its place");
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
    const wide = (await sheet(page).boundingBox())!.width;
    check(moved / wide > 0.2 && moved / wide < 0.25, `the column slides a part of the way (${moved})`);
    await shot("sideways");
    await back();
    await eventually(async () => (await sheet(page).count()) === 0, "…and goes");
  });

  check(errors.length === 0, `no page errors (${errors.join("; ")})`);
  await ctx.close();
});

/** One finger, as the browser gets it from the screen (Chromium only). */
async function finger(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", at: { x: number; y: number }[], timestamp?: number) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at, timestamp });
  return {
    /** Down for long enough, and up again where it was. */
    async hold(x: number, y: number) {
      await touch("touchStart", [{ x, y }]);
      await page.waitForTimeout(900);
      await touch("touchEnd", []);
      await page.waitForTimeout(400);
    },
    /** From one place to another, step by step, and held there; `letGo` ends it. */
    async take(from: { x: number; y: number }, to: { x: number; y: number }) {
      await touch("touchStart", [from]);
      for (let i = 1; i <= 12; i++) {
        await touch("touchMove", [{ x: from.x + ((to.x - from.x) * i) / 12, y: from.y + ((to.y - from.y) * i) / 12 }]);
        await page.waitForTimeout(16);
      }
      return async () => {
        await touch("touchEnd", []);
        await page.waitForTimeout(400);
      };
    },
    /** Down the screen, by `by`: slowly and then still, or let go while it moves (`flick`). */
    async pull(x: number, y: number, by: number, flick = false) {
      const start = Date.now() / 1000;
      const at = (i: number) => (flick ? start + i * 0.012 : undefined);
      await touch("touchStart", [{ x, y }], at(0));
      for (let i = 1; i <= 8; i++) await touch("touchMove", [{ x, y: y + (by * i) / 8 }], at(i));
      if (!flick) await page.waitForTimeout(150);
      await touch("touchEnd", [], at(9));
      await page.waitForTimeout(400);
    },
  };
}

test("menus, lists and windows come from the bottom edge", async ({ browser, out }) => {
  const server = await start(join(scratchDir("forma-e2e-phone-sheets"), "data"));
  const ctx = await browser.newContext(PHONE);
  try {
    const { page, back } = await inApp(ctx);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const { hold, pull } = await finger(page);
    const shot = (name: string) => page.screenshot({ path: join(out, `sheet-${name}.png`) });
    const { width, height } = page.viewportSize()!;
    const menu = page.getByRole("menu");
    const closed = () => page.waitForTimeout(400);
    /** What's open stands at the bottom edge, as wide as the screen. */
    const atBottom = async (what: ReturnType<Page["locator"]>) => {
      await page.waitForTimeout(400);
      const r = (await what.boundingBox())!;
      return r.x === 0 && Math.round(r.width) === width && Math.round(r.y + r.height) === height;
    };
    await eventually(() => codeIn(server.log()), "the first start prints a code");
    await page.goto(`${server.url}/pair/${codeIn(server.log())}`);
    await page.getByRole("button", { name: "Connect" }).tap();
    await page.getByRole("button", { name: "New design" }).tap();
    await page.waitForURL(/\/d\/\w+/);
    await page.waitForSelector(".status.is-on");
    await rename(page, "Pocket app");
    const design = page.url();

    await test.step("a design in the list", async () => {
      await page.goto(server.url);
      const more = page.getByRole("button", { name: "More actions for Pocket app" });
      await more.tap();
      check(await atBottom(menu), "what you can do with it comes up from the bottom edge");
      check(await menu.getByText("Pocket app").isVisible(), "…and says which design it's about");
      const rows = await menu.getByRole("menuitem").evaluateAll((all) => all.map((el) => el.getBoundingClientRect().height));
      check(
        rows.every((h) => h >= 44),
        `every row is big enough for a finger (${rows.join(" ")})`,
      );
      await shot("card");
      const top = (await menu.boundingBox())!.y;
      await pull(200, top + 8, 40);
      check((await menu.boundingBox())?.y === top, "pulled down a little, it goes back up");
      await pull(200, top + 8, 60, true);
      await eventually(async () => (await menu.count()) === 0, "a flick down closes it");
      await more.tap();
      await atBottom(menu);
      await pull(200, (await menu.getByRole("menuitem").first().boundingBox())!.y + 20, 180);
      await eventually(async () => (await menu.count()) === 0, "…and so does pulling it down by its rows");
      await more.tap();
      await atBottom(menu);
      await page.touchscreen.tap(200, 60);
      await eventually(async () => (await menu.count()) === 0, "…and a tap beside it");
      const card = (await page.getByRole("link", { name: /Pocket app/ }).boundingBox())!;
      await hold(card.x + 60, card.y + 50);
      check(await menu.isVisible(), "holding the design opens the same");
      check(page.url() === `${server.url}/`, "…and letting go doesn't open the design");
      await back();
      await closed();
    });

    await test.step("a list to pick from, over Settings", async () => {
      await page.getByRole("button", { name: "Settings" }).tap();
      const settings = page.getByRole("dialog", { name: "Settings" });
      const pages = settings.getByRole("navigation", { name: "Settings pages" });
      await pages.getByRole("button", { name: "AI chat" }).tap();
      const provider = settings.getByRole("button", { name: /^Provider:/ });
      await provider.tap();
      check(await atBottom(menu), "the choices come up from the bottom edge");
      await shot("picker");
      await page.touchscreen.tap(200, 60);
      await eventually(async () => (await menu.count()) === 0, "a tap beside them closes the list");
      check(await provider.isVisible(), "…and not the page it's on");
      await provider.tap();
      await atBottom(menu);
      await back();
      await eventually(async () => (await menu.count()) === 0, "Back closes the list first");
      check(await provider.isVisible(), "…and stays on the page");
      await provider.tap();
      await menu.getByRole("menuitemcheckbox", { name: /OpenAI/ }).tap();
      await eventually(async () => /OpenAI/.test(await provider.innerText()), "a choice is one tap");
      await back();
      await back();
      await closed();
    });

    await test.step("a window is pulled down too", async () => {
      await page.getByRole("button", { name: "More actions for Pocket app" }).tap();
      await menu.getByRole("menuitem", { name: "Rename" }).tap();
      const ask = page.getByRole("dialog", { name: /Rename/ });
      check(await atBottom(ask), "it stands at the bottom edge");
      check((await ask.getByRole("button", { name: "Close" }).count()) === 0, "…with one way to say no");
      await pull(200, (await ask.boundingBox())!.y + 8, 80, true);
      await eventually(async () => (await ask.count()) === 0, "a flick down closes it");
    });

    await test.step("pages and layers", async () => {
      await page.goto(design);
      await page.waitForSelector(".status.is-on");
      await page.getByRole("button", { name: "Pages and layers" }).tap();
      await page.waitForTimeout(500);
      await sheet(page).getByRole("button", { name: "Add page" }).tap();
      await sheet(page).getByRole("button", { name: "More actions for Page 2" }).tap();
      check(await atBottom(menu), "what you can do with a page is behind a button");
      await shot("page");
      await menu.getByRole("menuitem", { name: "Rename" }).tap();
      const name = page.getByRole("dialog", { name: /Rename/ }).getByRole("textbox");
      await name.fill("Checkout");
      await page.keyboard.press("Enter");
      await eventually(() => sheet(page).getByText("Checkout").isVisible(), "a page gets its name");
      await closed();
      const row = (await sheet(page).getByText("Checkout").boundingBox())!;
      await hold(row.x + 20, row.y + 8);
      check(await menu.getByText("Checkout").isVisible(), "…and the same by holding it");
      await back();
      await closed();
      await back();
      await closed();
    });

    await test.step("a select, over a window", async () => {
      await page.getByRole("button", { name: /main menu/ }).tap();
      await menu.getByRole("menuitem", { name: "Import web page" }).tap();
      const from = page.getByRole("dialog", { name: /Import/ });
      const size = from.getByRole("combobox").first();
      const list = page.locator("[data-popup][data-open]");
      await size.tap();
      check(await atBottom(list), "a select's choices come from there too");
      await shot("select");
      await page.touchscreen.tap(200, 60);
      await eventually(async () => (await list.count()) === 0, "…and close with a tap beside them");
      check(await size.isVisible(), "…over the same window");
      await size.tap();
      await atBottom(list);
      await pull(200, (await list.boundingBox())!.y + 8, 60, true);
      await eventually(async () => (await list.count()) === 0, "…or with a flick down");
      check(await size.isVisible(), "…which leaves the window");
      await back();
      await closed();
    });

    await test.step("held sideways", async () => {
      await page.setViewportSize({ width: 892, height: 412 });
      await page.waitForTimeout(300);
      await page.getByRole("button", { name: /main menu/ }).tap();
      await page.waitForTimeout(400);
      const r = (await menu.boundingBox())!;
      check(
        Math.round(r.y + r.height) === 412 && Math.abs(r.x + r.width / 2 - 446) < 2 && r.width < 620,
        "it's a column in the middle of the bottom edge",
      );
      check(r.y > 0, "…all of it on the screen");
      await shot("sideways");
      await back();
    });
    check(errors.length === 0, `no page errors (${errors.join("; ")})`);
  } finally {
    await ctx.close();
    await server.stop();
  }
});

test("a finger leaves no ring and no tooltip behind", async ({ browser, out }) => {
  const server = await start(join(scratchDir("forma-e2e-phone-rings"), "data"));
  const ctx = await browser.newContext(PHONE);
  try {
    const { page, back } = await inApp(ctx);
    const { pull } = await finger(page);
    const menu = page.getByRole("menu");
    const tooltip = page.locator(".tooltip");
    type Control = ReturnType<Page["locator"]>;
    /** A ring around it, or around what's in it (a picker in Settings draws its own). */
    const ring = (el: Control) =>
      el.evaluate((e) => {
        const after = getComputedStyle(e, "::after");
        return getComputedStyle(e).outlineStyle !== "none" || (after.content !== "none" && after.borderTopWidth !== "0px");
      });
    const plain = async (el: Control, what: string) => {
      await eventually(
        async () => (await menu.count()) + (await page.getByRole("dialog", { name: /Rename/ }).count()) === 0,
        `${what}: it closes`,
      );
      await page.waitForTimeout(300);
      check(await el.evaluate((e) => e === document.activeElement), "…and the focus is back on its button");
      check(!(await ring(el)), "…without a ring");
      check((await tooltip.count()) === 0, "…or a tooltip");
    };
    await eventually(() => codeIn(server.log()), "the first start prints a code");
    await page.goto(`${server.url}/pair/${codeIn(server.log())}`);
    await page.getByRole("button", { name: "Connect" }).tap();
    await page.getByRole("button", { name: "New design" }).tap();
    await page.waitForURL(/\/d\/\w+/);
    await page.goto(server.url);
    const more = page.getByRole("button", { name: /^More actions for/ });

    await test.step("a menu", async () => {
      await more.tap();
      await menu.waitFor();
      await page.waitForTimeout(400);
      await back();
      await plain(more, "Back");
      await page.screenshot({ path: join(out, "ring-back.png") });
      await more.tap();
      await page.waitForTimeout(400);
      await pull(200, (await menu.boundingBox())!.y + 8, 60, true);
      await plain(more, "pulled down");
    });

    await test.step("a window you typed in", async () => {
      await more.tap();
      await menu.getByRole("menuitem", { name: "Rename" }).tap();
      const name = page.getByRole("dialog", { name: /Rename/ }).getByRole("textbox");
      await name.tap();
      await name.pressSequentially("Pocket app");
      check(
        (await name.evaluate((e) => getComputedStyle(e).borderTopColor)) !== "rgba(0, 0, 0, 0)",
        "the field you type in is still marked",
      );
      await back();
      await plain(more, "Back from a field");
    });

    await test.step("a list in Settings", async () => {
      await page.getByRole("button", { name: "Settings" }).tap();
      const settings = page.getByRole("dialog", { name: "Settings" });
      await settings.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "AI chat" }).tap();
      const provider = settings.getByRole("button", { name: /^Provider:/ });
      await provider.tap();
      await menu.waitFor();
      await page.waitForTimeout(400);
      await back();
      await plain(provider, "Back");
      await back();
      await back();
      await eventually(async () => (await settings.count()) === 0, "Settings close");
    });

    await test.step("a real keyboard still gets its ring", async () => {
      await page.waitForTimeout(400);
      await more.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      check(await ring(more), "Tab shows where it is");
      check((await tooltip.count()) === 0, "…with no tooltip on a phone");
      await more.tap();
      await menu.waitFor();
      await page.waitForTimeout(400);
      await back();
      await plain(more, "a finger again");
    });

    await test.step("a tablet: the same, and its keyboard gets tooltips", async () => {
      const wide = await browser.newContext({ ...PHONE, viewport: { width: 1100, height: 800 }, screen: { width: 1100, height: 800 } });
      await wide.addCookies(await ctx.cookies());
      const tablet = await wide.newPage();
      await tablet.goto(server.url);
      const dots = tablet.getByRole("button", { name: /^More actions for/ });
      await dots.tap();
      await tablet.getByRole("menu").waitFor();
      await tablet.evaluate(() => (window as unknown as { formaBack(): boolean }).formaBack());
      await eventually(async () => (await tablet.getByRole("menu").count()) === 0, "the menu closes");
      check(!(await ring(dots)) && (await tablet.locator(".tooltip").count()) === 0, "a finger leaves nothing behind there either");
      await tablet.keyboard.press("Shift+Tab");
      await tablet.keyboard.press("Tab");
      check(await ring(dots), "Tab shows where it is");
      await eventually(async () => (await tablet.locator(".tooltip").innerText()) === "More", "…and what it does");
      await wide.close();
    });
  } finally {
    await ctx.close();
    await server.stop();
  }
});

/** Opened while a tablet or a foldable still changes size: public/theme.js has measured by then, the editor hasn't. */
test("the layout fits a window that changes size while the page loads", async ({ call, server, browser, out }) => {
  await call("draw", { look: false, done: true, x: 0, y: 0, html: CARD });
  const phone = { width: 412, height: 915 };
  const tablet = { width: 800, height: 1280 };
  /** Open the design in one size; it's in the other before the editor's own script runs. */
  const opened = async (from: typeof phone, to: typeof phone) => {
    const ctx = await browser.newContext({ ...PHONE, viewport: from, screen: from });
    const page = await ctx.newPage();
    let go = () => {};
    const resized = new Promise<void>((done) => {
      go = done;
    });
    await page.route(/\/assets\/.*\.js/, async (route) => {
      await resized;
      await route.continue();
    });
    await page.goto(server.url, { waitUntil: "commit" });
    await page.locator("html[data-theme]").waitFor({ state: "attached" });
    const first = await page.locator("html").getAttribute("data-phone");
    await page.setViewportSize(to);
    await page.waitForFunction((w) => innerWidth === w, to.width);
    go();
    await page.waitForSelector(".status.is-on");
    await settle(page);
    return { ctx, page, first };
  };

  await test.step("to a tablet's", async () => {
    const { ctx, page, first } = await opened(phone, tablet);
    check(first === "portrait", "it starts out as a phone");
    const layers = page.getByRole("region", { name: "Left panel" });
    check(await layers.isVisible(), "a tablet has the side panels");
    check((await page.locator("html").getAttribute("data-phone")) === null, "…and none of a phone's styles");
    await page.evaluate(() => document.documentElement.style.setProperty("--safe-top", "55px"));
    const top = (await layers.boundingBox())!.y;
    check(top === 55, `…clear of the status bar: ${top}`);
    const actions = (await page.locator(".panel-actions").boundingBox())!;
    const last = (await page.getByRole("button", { name: "Show right panel" }).boundingBox())!;
    check(last.x + last.width <= actions.x + actions.width, "…with every action inside its bar");
    await page.screenshot({ path: join(out, "grown.png") });
    await ctx.close();
  });

  await test.step("to a phone's", async () => {
    const { ctx, page, first } = await opened(tablet, phone);
    check(first === null, "it starts out as a tablet");
    check((await page.locator("html").getAttribute("data-phone")) === "portrait", "a phone's styles are on");
    check(await page.locator(".ask-bar").isVisible(), "…with its layout");
    await ctx.close();
  });
});
