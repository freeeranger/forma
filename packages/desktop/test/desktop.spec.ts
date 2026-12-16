/**
 * The desktop app end to end: a design opens in its window from the app's server, agents reach it over
 * MCP and get pictures from the bundled headless Chromium, menu commands run in the editor, the open
 * designs come back after a restart, the start window lists recent, pinned and example designs and opens them. On Linux
 * with xdotool, real key presses check that a shortcut runs once and that typing isn't swallowed.
 *
 * Runs the built app (dist/) or a packaged one (DESIGN_DESKTOP_EXE=path to the executable).
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron as electron, type ElectronApplication, expect, type Page, test } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const APP_DIR = resolve(import.meta.dirname, "..");
const FAKE_CLAUDE = resolve(import.meta.dirname, "../../../e2e/fixtures/fake-claude.mjs");
const scratch = (name: string) => mkdtempSync(join(tmpdir(), `design-desktop-${name}-`));

function launch(data: string, args: string[] = []): Promise<ElectronApplication> {
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    DESIGN_DESKTOP_DATA: data,
    DESIGN_CONFIG_DIR: join(data, "config"),
    DESIGN_NO_UPDATE_CHECK: "1",
    DESIGN_CLAUDE_BIN: FAKE_CLAUDE,
  };
  // CI machines and containers often block the user namespaces Chromium's sandbox needs.
  if (process.platform === "linux") env.ELECTRON_DISABLE_SANDBOX = "1";
  // On X, so xdotool and xclip reach the app (in a Wayland session it would open there instead).
  const flags = process.platform === "linux" && process.env.DISPLAY ? ["--ozone-platform=x11"] : [];
  const exe = process.env.DESIGN_DESKTOP_EXE;
  return electron.launch(exe ? { executablePath: exe, args: [...flags, ...args], env } : { args: [...flags, APP_DIR, ...args], env });
}

/** The window showing a design (its page is /d/<id>/), once the editor is connected. */
async function designWindow(app: ElectronApplication): Promise<Page> {
  let page: Page | undefined;
  await expect
    .poll(
      () => {
        page = app.windows().find((w) => /\/d\/[\w-]+\/$/.test(w.url()));
        return !!page;
      },
      { timeout: 60_000 },
    )
    .toBe(true);
  await page!.waitForSelector(".status.is-on", { timeout: 60_000 });
  return page!;
}

async function mcp(page: Page): Promise<Client> {
  const client = new Client({ name: "desktop-test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL("mcp", page.url())));
  return client;
}

type ToolResult = { content: { type: string; text?: string; data?: string }[]; isError?: boolean };
const call = async (client: Client, name: string, args: Record<string, unknown>) =>
  (await client.callTool({ name, arguments: args })) as ToolResult;

/** Click a menu item by id, as if chosen from the menu. */
async function menu(app: ElectronApplication, id: string) {
  await app.evaluate(({ BrowserWindow, Menu }, id) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("/d/"));
    win?.focus();
    const item = Menu.getApplicationMenu()?.getMenuItemById(id);
    if (!item) throw new Error(`no menu item ${id}`);
    item.click({ triggeredByAccelerator: false }, win, win?.webContents);
  }, id);
}

const labels = (page: Page) => page.locator(".frame-label").allTextContents();

test("a design in its window: MCP, pictures, menus, restart, the start window", async () => {
  const data = scratch("data");
  const design = join(scratch("designs"), "Landing.design");

  // A new folder name ending in .design: the app makes the design.
  let app = await launch(data, [design]);
  let page = await designWindow(app);
  expect(await page.evaluate(() => document.documentElement.dataset.desktop)).toBe(process.platform);
  expect(existsSync(join(design, "design.json"))).toBe(true);
  expect(existsSync(join(design, ".design-lock.json"))).toBe(true);

  // An agent draws over the design's MCP endpoint, and gets a picture (the headless Chromium works).
  const client = await mcp(page);
  const drawn = await call(client, "draw", {
    html: '<div data-name="Home" style="width: 480px; height: 320px; background: #fde68a"><h1>Hi</h1></div>',
    look: false,
  });
  expect(drawn.isError).toBeFalsy();
  const id = /#([\w-]+)/.exec(drawn.content.map((c) => c.text ?? "").join(" "))![1];
  const picture = await call(client, "render", { id });
  expect(picture.isError, picture.content.map((c) => c.text).join("\n")).toBeFalsy();
  expect(picture.content.some((c) => c.type === "image" && (c.data?.length ?? 0) > 1000)).toBe(true);
  await client.close();
  await expect.poll(() => labels(page)).toEqual(["Home"]);

  // Menu commands run in the editor: select the frame, then Duplicate and Undo from the menu.
  await page.locator(".frame-label", { hasText: "Home" }).click();
  await menu(app, "edit.duplicate");
  await expect.poll(async () => (await labels(page)).length).toBe(2);
  await menu(app, "edit.undo");
  await expect.poll(async () => (await labels(page)).length).toBe(1);
  await menu(app, "file.settings");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");

  // Quitting keeps the session: the design comes back next time, at the same address.
  const url = page.url();
  await app.evaluate(({ app }) => app.quit());
  await app.close();
  expect(existsSync(join(design, ".design-lock.json"))).toBe(false);

  app = await launch(data);
  page = await designWindow(app);
  expect(page.url().replace(/:\d+\//, ":PORT/")).toBe(url.replace(/:\d+\//, ":PORT/"));
  await expect.poll(() => labels(page)).toEqual(["Home"]);

  // Closing the design's window closes the design (and on Windows and Linux, the app).
  if (process.platform === "darwin") {
    await page.close();
    await app.evaluate(({ app }) => app.quit());
  } else {
    await Promise.all([app.waitForEvent("close"), page.close()]);
  }
  await app.close();
  expect(existsSync(join(design, ".design-lock.json"))).toBe(false);

  // Nothing open last time: the start window, with the design in its recent list and its thumbnail.
  app = await launch(data);
  const start = await app.firstWindow();
  await expect(start.locator(".start-open")).toHaveText(["Landing"]);
  await expect(start.locator(".start-item iframe.is-ready")).toHaveCount(1);
  await expect(start.locator(".start-version")).toHaveText(/^Version \d+\.\d+\.\d+/);
  // Pinned from its menu, it's on the Pinned list too.
  await start.locator(".start-item").hover();
  await start.locator(".start-more").click();
  await start.getByRole("menuitem", { name: "Pin" }).click();
  await start.getByRole("button", { name: /^Pinned/ }).click();
  await expect(start.locator(".start-open")).toHaveText(["Landing"]);
  // The examples that ship with the app, with their thumbnails.
  await start.getByRole("button", { name: "Examples" }).click();
  await expect(start.locator(".start-open")).toHaveText(["Dashboard", "Landing page", "Mobile onboarding", "Pricing"]);
  await expect(start.locator(".start-item iframe.is-ready")).toHaveCount(4);
  await start.getByRole("button", { name: "Recent" }).click();
  await start.locator(".start-open").click();
  page = await designWindow(app);
  await expect.poll(() => labels(page)).toEqual(["Home"]);
  // Opening a design closes the start window.
  await expect.poll(() => app.windows().length).toBe(1);
  await app.evaluate(({ app }) => app.quit());
  await app.close();
});

// Real key presses (not the ones Playwright sends to the page): they go through the app's menu too.
const xdotool =
  process.platform === "linux" &&
  !!process.env.DISPLAY &&
  (() => {
    try {
      execFileSync("xdotool", ["version"], { stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  })();

test("keys: a shortcut runs once, typing isn't swallowed, the menu's own shortcuts work", async () => {
  test.skip(!xdotool, "needs Linux with X and xdotool");
  const data = scratch("keys");
  const design = join(scratch("designs"), "Keys.design");
  const app = await launch(data, [design]);
  const page = await designWindow(app);
  const client = await mcp(page);
  await call(client, "draw", {
    html: '<div data-name="Card" style="width: 320px; height: 200px; background: #bfdbfe"></div>',
    look: false,
  });
  await client.close();
  await expect.poll(() => labels(page)).toEqual(["Card"]);

  const press = (keys: string) => execFileSync("xdotool", ["key", "--clearmodifiers", keys]);
  const type = (text: string) => execFileSync("xdotool", ["type", "--delay", "40", text]);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].focus());
  await page.locator(".frame-label", { hasText: "Card" }).click();

  // Ctrl+D: the editor duplicates; the menu (which shows Ctrl+D too) must not do it again.
  press("ctrl+d");
  await expect.poll(async () => (await labels(page)).length).toBe(2);
  await page.waitForTimeout(500);
  expect((await labels(page)).length).toBe(2);

  // Ctrl+, has no shortcut in the page: the app's (hidden) menu opens Settings.
  press("ctrl+comma");
  await expect(page.getByRole("dialog")).toBeVisible();
  press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();

  // Typing "!" (Shift+1 is zoom to fit on the canvas) into a field types it.
  press("ctrl+k");
  const field = page.getByPlaceholder("Search commands, pages and frames");
  await expect(field).toBeFocused();
  type("Hi!");
  await expect(field).toHaveValue("Hi!");
  press("Escape");
  await app.evaluate(({ app }) => app.quit());
  await app.close();
});

test("a middle click doesn't paste the primary selection (the last text selected anywhere)", async () => {
  test.skip(!xdotool, "needs Linux with X and xdotool");
  // xclip stays on to serve the selection, so it mustn't hold our pipes open.
  execFileSync("xclip", ["-selection", "primary"], { input: "pasted", stdio: ["pipe", "ignore", "ignore"] });
  const data = scratch("middle");
  const app = await launch(data, [join(scratch("designs"), "Middle.design")]);
  const page = await designWindow(app);
  await page.keyboard.press("Control+k");
  const field = page.getByPlaceholder("Search commands, pages and frames");
  await expect(field).toBeFocused();
  const box = (await field.boundingBox())!;
  const at = await page.evaluate(() => ({ x: window.screenX, y: window.screenY }));
  const [x, y] = [at.x + box.x + 20, at.y + box.y + box.height / 2].map((n) => String(Math.round(n)));
  execFileSync("xdotool", ["mousemove", "--sync", x, y, "click", "2"]);
  await page.waitForTimeout(500);
  await expect(field).toHaveValue("");
  await app.evaluate(({ app }) => app.quit());
  await app.close();
});
