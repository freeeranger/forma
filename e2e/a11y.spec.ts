/**
 * Accessibility audit of the editor chrome with axe-core, in light and dark, across its panels,
 * menus and dialogs (design content on the canvas is the user's and is left out). Fails on
 * serious or critical violations; lists everything it finds (attached to the test as "axe").
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { check, expect, settle, test } from "./support/fixtures";
import { SERVER_PKG } from "./support/server";

const axeSource = readFileSync(createRequire(join(SERVER_PKG, "package.json")).resolve("axe-core/axe.min.js"), "utf8");

type Violation = { id: string; impact: string | null; help: string; nodes: { target: string[] }[] };

/** Wait until the editor is settled and every finite animation and transition is done (axe reads a half-faded menu as low contrast). */
async function still(page: Page) {
  await settle(page);
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.playState === "running" && Number.isFinite(Number(a.effect?.getComputedTiming().endTime)))
        .map((a) => a.finished.catch(() => {})),
    ),
  );
}

test("accessibility of the editor chrome (axe), light and dark", async ({ mcp, browser, server }, testInfo) => {
  const tool = (name: string, args: Record<string, unknown> = {}) => mcp.raw(name, args);
  const text = (r: Awaited<ReturnType<typeof tool>>) => r.content.map((c) => c.text ?? "").join("\n");

  await test.step("a design to audit", async () => {
    const drawn = await tool("draw", {
      html: `<div data-name="Home" style="width: 600px"><section data-name="Hero" style="display: flex; flex-direction: column; gap: 12px; padding: 32px">
    <h1 data-name="Title" style="margin: 0">Hello</h1><a data-name="Link" href="https://example.com/">Link</a>
    <img data-name="Photo" alt="" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" style="width: 80px; height: 60px"></section></div>`,
      look: false,
    });
    if (drawn.isError) throw new Error(`draw failed: ${JSON.stringify(drawn.content)}`);
    // A component set with properties and an instance of it, for the component panels.
    const kit = text(
      await tool("draw", {
        html:
          `<div data-name="Kit" style="width: 400px; display: flex; gap: 8px; padding: 16px"><button data-name="Small"><span data-name="Label">Go</span></button>` +
          `<button data-name="Large" style="padding: 12px"><span data-name="Label">Go</span></button><div data-name="Slot"></div></div>`,
        x: 0,
        y: 700,
        look: false,
      }),
    );
    const kitIds = Object.fromEntries(
      [...text(await tool("outline", { id: /"Kit" #(\w+)/.exec(kit)![1] })).matchAll(/"(\w+)" #(\w+)/g)].map((m) => [m[1], m[2]]),
    );
    const set = /Component set "Button" #(\w+)/.exec(
      text(await tool("make_component", { name: "Button", variants: { [kitIds.Small]: "Size=Small", [kitIds.Large]: "Size=Large" } })),
    )![1];
    await tool("edit", { changes: [{ id: kitIds.Label, bind: { text: "Label" } }], look: false });
    await tool("draw", { html: `<div data-instance="${set}"></div>`, parent: kitIds.Slot, look: false, done: true });
  });

  const found = new Map<string, { v: Violation; states: Set<string> }>();
  async function audit(page: Page, state: string) {
    await still(page);
    const result = await page.evaluate(async (src) => {
      if (!(window as unknown as { axe?: unknown }).axe) new Function(src)();
      const axe = (window as unknown as { axe: { run: (ctx: unknown, opts: unknown) => Promise<{ violations: Violation[] }> } }).axe;
      // Base UI's focus guards (invisible spans beside a menu's trigger that keep the tab order around portaled popups) are
      // focusable and aria-hidden by design; axe's aria-hidden-focus flags them.
      return axe.run({ exclude: [[".frame-host"], [".world"], ["[data-base-ui-focus-guard]"]] }, { resultTypes: ["violations"] });
    }, axeSource);
    for (const v of result.violations) {
      const key = `${v.id}|${v.nodes
        .map((n) => n.target.join(" "))
        .slice(0, 3)
        .join(", ")}`;
      const entry = found.get(key) ?? { v, states: new Set<string>() };
      entry.states.add(state);
      found.set(key, entry);
    }
  }

  for (const scheme of ["light", "dark"] as const) {
    await test.step(`${scheme} mode`, async () => {
      // bypassCSP: axe is injected with new Function, which the editor's CSP rightly forbids.
      const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 }, colorScheme: scheme, bypassCSP: true });
      try {
        const page = await ctx.newPage();
        await page.goto(server.url);
        await page.waitForSelector(".status.is-on");
        const s = (name: string) => `${scheme}: ${name}`;
        const esc = () => page.keyboard.press("Escape");

        await audit(page, s("nothing selected"));
        await page
          .locator(".layer-row", { hasText: "Title" })
          .first()
          .click()
          .catch(async () => {
            await page.locator(".layer-row", { hasText: "Home" }).first().click();
          });
        await audit(page, s("layer selected"));
        await page.locator(".layer-row", { hasText: "Home" }).first().click();
        await audit(page, s("frame selected"));
        for (const tab of ["Prototype", "Code", "Design"]) {
          await page.getByRole("tab", { name: tab }).click();
          await audit(page, s(`${tab} tab`));
        }
        for (const tab of ["Assets", "Variables", "Layers"]) {
          await page.getByRole("tab", { name: tab }).click();
          await audit(page, s(`${tab} tab`));
        }
        // Components: a set, one of its variants, an instance with variant and property fields; Assets with the set open.
        await page.getByRole("tab", { name: "Assets" }).click();
        await page.getByRole("button", { name: "Show Button variants" }).click();
        await audit(page, s("assets with a component set"));
        await page
          .locator(".asset-row", { hasText: /^Button/ })
          .locator("xpath=..")
          .getByRole("button", { name: "Main" })
          .click();
        await audit(page, s("component set selected"));
        await page
          .locator(".prop-section li")
          .getByRole("button", { name: /Size=Small/ })
          .click();
        await audit(page, s("variant selected"));
        await page.getByRole("button", { name: "Select instances" }).click();
        await audit(page, s("instance selected"));
        await page.getByRole("tab", { name: "Layers" }).click();
        await page.getByRole("button", { name: "Main menu" }).click();
        await page.getByRole("menuitem").first().waitFor();
        await audit(page, s("main menu"));
        await esc();
        await page.getByRole("button", { name: /^Zoom/ }).click();
        await page.getByRole("menuitem").first().waitFor();
        await audit(page, s("zoom menu"));
        await esc();
        const vp = (await page.locator(".viewport").boundingBox())!;
        await page.mouse.click(vp.x + vp.width - 30, vp.y + vp.height - 30, { button: "right" });
        await page.getByRole("menuitem").first().waitFor();
        await audit(page, s("canvas menu"));
        await esc();
        for (const [key, name] of [
          ["?", "shortcuts"],
          ["Control+k", "quick actions"],
        ] as const) {
          await page.locator(".viewport").click({ position: { x: 5, y: 5 } });
          await page.keyboard.press(key);
          await page.getByRole("dialog").first().waitFor();
          await audit(page, s(name));
          await esc();
        }
        for (const path of [["Version history…"], ["Settings…"], ["File", "Import", "Web page…"]]) {
          const item = path.join(" › ");
          await page.getByRole("button", { name: "Main menu" }).click();
          for (const sub of path.slice(0, -1)) await page.getByRole("menuitem", { name: sub, exact: true }).hover();
          await page.getByRole("menuitem", { name: path[path.length - 1] }).click();
          await page.getByRole("dialog").first().waitFor();
          await audit(page, s(item));
          await esc();
        }
        // The comment tool shows the comments in the right panel; leaving it brings Design back.
        await page.keyboard.press("c");
        await page.getByRole("complementary", { name: "Comments" }).waitFor();
        await audit(page, s("comments"));
        await page.keyboard.press("v");
        await page.getByRole("complementary", { name: "Comments" }).waitFor({ state: "detached" });
        if (await page.getByRole("button", { name: "AI chat" }).count()) {
          await page.getByRole("button", { name: "AI chat" }).click();
          const chat = page.locator(".chat-panel");
          await chat.locator(".chat-setup, .chat-input").first().waitFor();
          await audit(page, s("chat")); // (the empty state fades in: audit waits for it)
          // With the (fake) Claude Code set up: images in the message box, a reply with its steps and follow-ups, past chats.
          if (await chat.getByRole("button", { name: "Use Claude Code" }).count()) {
            await chat.getByRole("button", { name: "Use Claude Code" }).click();
            await chat.getByLabel("Message").waitFor();
          }
          check(await chat.getByLabel("Message").count(), `${scheme}: the chat is ready with the fake Claude Code`);
          if (await chat.getByLabel("Message").count()) {
            const dot = Buffer.from(
              "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
              "base64",
            );
            await chat.locator(".chat-input input[type=file]").setInputFiles([
              { name: "a.png", mimeType: "image/png", buffer: dot },
              { name: "b.gif", mimeType: "image/gif", buffer: dot },
            ]);
            await chat.locator(".chat-attachment").first().waitFor();
            await audit(page, s("chat with an image attached"));
            await chat.getByLabel("Message").fill("Make a frame");
            await chat.getByLabel("Message").press("Enter");
            await chat.locator(".chat-followups").waitFor({ timeout: 15_000 });
            // The canvas highlight of the AI's edit fades out and goes (axe reads a half-faded tag as low contrast).
            await expect(page.locator(".agent-box")).toHaveCount(0, { timeout: 15_000 });
            await audit(page, s("chat reply with follow-ups"));
            await chat.getByRole("button", { name: "Chat history" }).click();
            await page.locator(".chat-history").waitFor();
            await audit(page, s("chat history"));
            await esc();
          }
          await page.getByRole("button", { name: "AI chat" }).click();
        }
        await page.getByRole("button", { name: "Preview" }).click();
        await page.getByRole("dialog", { name: "Preview" }).waitFor();
        await audit(page, s("preview"));
        await esc();
      } finally {
        await ctx.close();
      }
    });
  }

  const lines: string[] = [];
  for (const { v, states } of found.values()) {
    const bad = v.impact === "serious" || v.impact === "critical";
    const where = v.nodes
      .slice(0, 4)
      .map((n) => n.target.join(" "))
      .join("\n    ");
    const inStates = `${[...states].slice(0, 4).join("; ")}${states.size > 4 ? ` (+${states.size - 4})` : ""}`;
    lines.push(`${bad ? "✘" : "·"} [${v.impact}] ${v.id}: ${v.help}\n    ${where}\n    in: ${inStates}`);
    check(
      !bad,
      `no serious or critical axe violations: [${v.impact}] ${v.id}: ${v.help} (${where.replace(/\n\s*/g, ", ")}; in: ${inStates})`,
    );
  }
  const report = lines.length ? lines.join("\n") : "no accessibility violations found";
  console.log(report);
  await testInfo.attach("axe", { body: report, contentType: "text/plain" });
});
