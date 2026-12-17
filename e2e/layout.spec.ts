/**
 * Workspace layout and Follow AI: the properties panel and the AI chat stay open together; when
 * the canvas gets tight the left panel collapses to a rail (whose tabs open as flyouts) and comes
 * back when there's room; Mod+L opens the chat at its message box. Follow AI (on by default) moves
 * the view to what agents change (other pages too), pauses while you move the view, never touches
 * the selection, and is remembered. Right-click offers "Ask AI", and the Design tab shows the
 * design brief when nothing is selected.
 */
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { check, eventually, openEditor, settle, test } from "./support/fixtures";

test.use({ viewport: { width: 1280, height: 800 } });

/**
 * Follow AI gathers an agent's changes for a moment (150ms, canvas/follow.ts) before it moves the
 * view, so `settle` alone can return before a move starts. Where a test checks that the view
 * did NOT move, give it that moment first.
 */
async function pastFollowBatch(page: Page) {
  await settle(page);
  await page.waitForTimeout(400);
  await settle(page);
}

test("chat beside properties, the left rail and Follow AI @browsers", async ({ call, page, server, out }) => {
  await call("draw", {
    look: false,
    done: true,
    x: 0,
    y: 0,
    html: `<div data-name="Home" style="width: 800px; height: 600px; background: #fef3c7"><p data-name="Hello">Hello</p></div>`,
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await openEditor(page, server.url);

  const rail = page.getByRole("navigation", { name: "Pages and layers" });
  const props = page.getByRole("tab", { name: "Design" });
  const canvasWidth = async () => (await page.locator(".viewport").boundingBox())!.width;

  await test.step("chat and properties together; the left panel makes room", async () => {
    check((await page.locator(".layer-row").first().isVisible()) && (await rail.count()) === 0, "at 1280px the full left panel shows");
    await page.keyboard.press("Control+l");
    // A fresh design: the chat asks to be set up first, so focus goes to its setup card.
    await eventually(
      () => page.evaluate(() => !!document.activeElement?.closest(".chat-setup")),
      "Mod+L opens the chat and focuses it (here: its setup card)",
    );
    await eventually(async () => (await rail.count()) === 1, "opening the chat collapses the left panel to a rail");
    await settle(page);
    check(await props.isVisible(), "…and the properties panel stays open next to the chat");
    check((await canvasWidth()) >= 540, `…and the canvas keeps room (${Math.round(await canvasWidth())}px)`);
    await page.screenshot({ path: join(out, "layout-chat-and-properties.png") });
  });

  await test.step("the rail's flyouts", async () => {
    await rail.getByRole("button", { name: "Layers" }).click();
    const flyout = page.getByRole("region", { name: "Layers" });
    await eventually(
      async () => (await flyout.locator(".layer-row", { hasText: "Hello" }).count()) === 1,
      "a rail button opens its tab as a flyout",
    );
    await flyout.locator(".layer-row", { hasText: "Hello" }).click();
    await eventually(
      async () => (await page.locator(".layer-row.is-selected", { hasText: "Hello" }).count()) === 1,
      "layers can be selected from the flyout",
    );
    await page.screenshot({ path: join(out, "layout-rail-flyout.png") });
    await page.keyboard.press("Escape");
    await eventually(async () => (await flyout.count()) === 0, "Escape closes the flyout");
    check(
      await rail.getByRole("button", { name: "Layers" }).evaluate((el) => el === document.activeElement),
      "…and focus goes back to the rail button",
    );
  });

  await test.step("room comes back", async () => {
    await page.getByRole("button", { name: "Close chat" }).click();
    await eventually(
      async () => (await rail.count()) === 0 && (await page.locator(".layer-row").first().isVisible()),
      "closing the chat brings the full left panel back",
    );
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.keyboard.press("Control+l");
    await page.locator(".chat-panel").waitFor();
    await settle(page);
    check((await rail.count()) === 0, "on a wide window, left panel, canvas, properties and chat all fit");
    await page.setViewportSize({ width: 1280, height: 800 });
    await eventually(async () => (await rail.count()) === 1, "narrowing the window collapses it again");
  });

  await test.step("Follow AI", async () => {
    const camera = () => page.evaluate(() => (document.querySelector(".world") as HTMLElement).style.transform);
    // A frame is in view when its name label is inside the canvas viewport.
    const inView = (name: string) =>
      page.evaluate((n) => {
        const label = [...document.querySelectorAll<HTMLElement>(".frame-label")].find((l) => l.textContent?.trim() === n);
        const vp = document.querySelector(".viewport")!.getBoundingClientRect();
        const r = label?.getBoundingClientRect();
        return !!r && r.left >= vp.left && r.right <= vp.right && r.top >= vp.top && r.bottom <= vp.bottom;
      }, name);
    const follow = page.getByRole("button", { name: "Follow AI" });
    const indicator = page.locator(".follow-indicator");
    check((await follow.getAttribute("aria-pressed")) === "true", "Follow AI is on by default");
    await follow.click();
    check((await follow.getAttribute("aria-pressed")) === "false", "the chat header toggles it");
    await settle(page);
    let before = await camera();
    await call("draw", {
      look: false,
      x: 9000,
      y: 6000,
      context: "Off-screen work",
      html: `<div data-name="Far away" style="width: 400px; height: 300px; background: #dbeafe"></div>`,
    });
    await pastFollowBatch(page);
    check((await camera()) === before && !(await inView("Far away")), "with Follow AI off, agent edits elsewhere don't move the view");

    await follow.click();
    check((await follow.getAttribute("aria-pressed")) === "true", "…and back on");
    await call("draw", {
      look: false,
      x: 14000,
      y: -3000,
      context: "Off-screen work",
      html: `<div data-name="Further" style="width: 400px; height: 300px; background: #dcfce7"></div>`,
    });
    await eventually(() => inView("Further"), "with Follow AI on, the view glides to what the agent drew");
    check((await page.locator(".layer-header input").first().inputValue()) === "Hello", "…without changing the selection");
    await eventually(async () => (await indicator.count()) === 1, "the canvas shows it's following the AI");
    await settle(page);
    await page.screenshot({ path: join(out, "layout-following.png") });

    // Moving the view yourself pauses following for a few seconds.
    await page.mouse.move(500, 400);
    await page.mouse.wheel(0, 400);
    await settle(page); // the wheel glide settles
    await eventually(async () => /paused/.test((await indicator.textContent()) ?? ""), "moving the view yourself pauses following");
    before = await camera();
    await call("draw", {
      look: false,
      x: -9000,
      y: 9000,
      context: "Off-screen work",
      html: `<div data-name="Paused one" style="width: 400px; height: 300px; background: #fee2e2"></div>`,
    });
    await pastFollowBatch(page);
    check((await camera()) === before, "…so agent edits don't pull the view away meanwhile");
    // The pause lasts a few seconds (4s, canvas/follow.ts): wait until the indicator says it's following again.
    await indicator.filter({ hasText: "Following AI" }).waitFor({ timeout: 15_000 });
    await call("edit", {
      context: "Off-screen work",
      changes: [
        { id: /"Paused one" #(\w+)/.exec(await call("search", { query: "Paused one" }))?.[1] ?? "", style: { background: "#fecaca" } },
      ],
      look: false,
    });
    await eventually(() => inView("Paused one"), "…and it resumes after a moment");

    // Other pages: follow switches to the page the agent works on.
    const created = await call("edit_pages", { create: ["Second"] });
    const second = /Created "Second" #(\w+)/.exec(created)![1];
    await call("draw", {
      look: false,
      page: second,
      context: "Off-screen work",
      html: `<div data-name="On page two" style="width: 300px; height: 200px; background: #ede9fe"></div>`,
    });
    await eventually(
      async () => (await page.locator(".frame-label", { hasText: "On page two" }).count()) === 1,
      "following switches to the page the agent is drawing on",
    );

    await page.getByRole("button", { name: "Stop", exact: true }).click();
    check((await follow.getAttribute("aria-pressed")) === "false", "Stop on the canvas indicator turns Follow AI off");
    await page.reload();
    await page.waitForSelector(".status.is-on");
    await settle(page);
    await page.keyboard.press("Control+l");
    await eventually(
      async () => (await page.getByRole("button", { name: "Follow AI" }).getAttribute("aria-pressed")) === "false",
      "turning it off is remembered after a reload",
    );
    await call("finish", { summary: "Done" });
    await eventually(async () => (await indicator.count()) === 0, "the indicator goes away when the agent is done");
  });

  await test.step("Ask AI from the canvas, and the brief from the chat", async () => {
    await page.keyboard.press("Escape");
    await page.mouse.click(400, 700);
    await page.keyboard.press("Escape");
    await page.locator(".chat-head").getByRole("button", { name: "Design brief" }).click();
    await eventually(
      async () => (await page.getByRole("dialog", { name: "Design brief" }).count()) === 1,
      "the AI chat's header opens the design brief",
    );
    await page.keyboard.press("Escape");
    await settle(page);
    const host = (await page.locator(".frame-host").first().boundingBox())!;
    await page.mouse.click(host.x + host.width / 2, host.y + host.height / 2);
    await eventually(async () => await page.locator(".ask-ai").isVisible(), "a selection gets an Ask AI button on the canvas");
    const chatBefore = await page.locator(".chat-panel").count();
    await page.locator(".ask-ai").click();
    const quick = page.getByRole("textbox", { name: "Ask AI about the selection" });
    await eventually(
      async () => await quick.evaluate((el) => el === document.activeElement),
      "…which opens a quick ask under the selection",
    );
    check((await page.locator(".chat-panel").count()) === chatBefore, "…and leaves the AI chat as it was");
    await page.keyboard.press("Escape");
    await eventually(async () => (await quick.count()) === 0, "Escape puts the quick ask away");
    await page.keyboard.press("ControlOrMeta+Enter");
    await eventually(async () => (await quick.count()) === 1, "Mod+Enter opens it too");
    await page.keyboard.press("Escape");
    await page.mouse.click(host.x + host.width / 2, host.y + host.height / 2, { button: "right" });
    await eventually(
      async () => (await page.getByRole("menuitem", { name: /^Ask AI about this/ }).count()) === 1,
      "right-clicking a layer offers Ask AI first",
    );
    await page.getByRole("menuitem", { name: /^Ask AI about this/ }).click();
    await eventually(() => page.evaluate(() => !!document.activeElement?.closest(".chat-panel")), "…which takes you to the chat");
  });

  check(errors.length === 0, `no page errors${errors.length ? `: ${errors[0]}` : ""}`);
});
