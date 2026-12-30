/**
 * The desktop app end to end: a design opens in its window from the app's server, agents reach it over
 * MCP and get pictures from the bundled headless Chromium, menu commands run in the editor, the open
 * designs come back after a restart, the start window lists recent, pinned and example designs and opens them, and
 * on Windows and Linux the title bar holds the menus, the theme and the interface scale, Settings › Updates
 * shows what each channel offers (from a feed of the test's own) and keeps your choices. On Linux
 * with xdotool, real key presses check that a shortcut runs once and that typing isn't swallowed.
 *
 * Runs the built app (dist/) or a packaged one (FORMA_DESKTOP_EXE=path to the executable).
 */
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron as electron, type ElectronApplication, expect, type Page, test } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const APP_DIR = resolve(import.meta.dirname, "..");
const FAKE_CLAUDE = resolve(import.meta.dirname, "../../../e2e/fixtures/fake-claude.mjs");
const scratch = (name: string) => mkdtempSync(join(tmpdir(), `forma-desktop-${name}-`));

function launch(data: string, args: string[] = [], extra: Record<string, string> = {}): Promise<ElectronApplication> {
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    ...extra,
    FORMA_DESKTOP_DATA: data,
    FORMA_CONFIG_DIR: join(data, "config"),
    FORMA_NO_UPDATE_CHECK: "1",
    FORMA_CLAUDE_BIN: FAKE_CLAUDE,
  };
  // CI machines and containers often block the user namespaces Chromium's sandbox needs.
  if (process.platform === "linux") env.ELECTRON_DISABLE_SANDBOX = "1";
  // On X, so xdotool and xclip reach the app (in a Wayland session it would open there instead).
  const flags = process.platform === "linux" && process.env.DISPLAY ? ["--ozone-platform=x11"] : [];
  const exe = process.env.FORMA_DESKTOP_EXE;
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
  const design = join(scratch("designs"), "Landing.forma");

  // A new folder name ending in .forma: the app makes the design.
  let app = await launch(data, [design]);
  let page = await designWindow(app);
  expect(await page.evaluate(() => document.documentElement.dataset.desktop)).toBe(process.platform);
  expect(existsSync(join(design, "forma.json"))).toBe(true);
  expect(existsSync(join(design, ".forma-lock.json"))).toBe(true);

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
  expect(existsSync(join(design, ".forma-lock.json"))).toBe(false);

  app = await launch(data);
  page = await designWindow(app);
  expect(page.url().replace(/:\d+\//, ":PORT/")).toBe(url.replace(/:\d+\//, ":PORT/"));
  await expect.poll(() => labels(page)).toEqual(["Home"]);

  // Closing the last design's window closes the design and brings the start window back.
  await page.close();
  await expect.poll(() => app.windows().map((w) => new URL(w.url()).pathname)).toEqual(["/start"]);
  await expect.poll(() => existsSync(join(design, ".forma-lock.json"))).toBe(false);
  // Closing that one quits (on Windows and Linux; a Mac app stays running).
  if (process.platform === "darwin") {
    await app.windows()[0].close();
    await app.evaluate(({ app }) => app.quit());
  } else {
    await Promise.all([app.waitForEvent("close"), app.windows()[0].close()]);
  }
  await app.close();

  // Nothing open last time: the start window, with the design in its recent list and its thumbnail.
  app = await launch(data);
  const start = await app.firstWindow();
  await expect(start.locator(".start-open")).toHaveText(["Landing"]);
  await expect(start.locator(".start-item iframe.is-ready")).toHaveCount(1);
  // The logo's menu: the version, and Settings (the same dialog as in a design).
  await start.getByRole("button", { name: "Forma menu" }).click();
  await expect(start.locator(".menu").getByText(/^Version \d+\.\d+\.\d+/)).toBeVisible();
  await start.getByRole("menuitem", { name: /^Settings…/ }).click();
  await expect(start.getByRole("dialog", { name: "Settings" })).toBeVisible();
  await start.keyboard.press("Escape");
  await expect(start.getByRole("dialog")).toHaveCount(0);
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

/** The start window, once it lists its designs. */
async function startWindow(app: ElectronApplication): Promise<Page> {
  let page: Page | undefined;
  await expect
    .poll(() => {
      page = app.windows().find((w) => w.url().endsWith("/start"));
      return !!page;
    })
    .toBe(true);
  await page!.waitForSelector(".start-nav");
  return page!;
}

/** Pick an item from the design's menu (its name, top left: in the title bar on Windows and Linux),
 *  through a submenu first if one is named. */
async function mainMenu(page: Page, item: string, submenu?: string) {
  await page
    .getByRole("button", { name: /, (main|design) menu$/ })
    .first()
    .click();
  if (submenu) await page.getByRole("menuitem", { name: submenu, exact: true }).click();
  // An item's name ends with its shortcut, if it has one.
  await page.getByRole("menuitem", { name: new RegExp(`^${item}`) }).click();
}

/** Pick an item from a design's menu on the start page. */
async function startMenu(start: Page, name: string, item: string) {
  const card = start.locator(".start-item", { has: start.locator(".start-open", { hasText: new RegExp(`^${name}$`) }) });
  await card.hover();
  await card.locator(".start-more").click();
  await start.getByRole("menuitem", { name: item, exact: true }).click();
}

async function answer(page: Page, value: string) {
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").fill(value);
  await dialog.getByRole("button", { name: "Rename" }).click();
  await expect(dialog).toBeHidden();
}

const leftovers: string[] = [];
test.afterAll(() => {
  for (const dir of leftovers) rmSync(dir, { recursive: true, force: true });
});

test("designs: back to the start window, rename, duplicate, move to the trash, close", async () => {
  const data = scratch("manage");
  // Linux won't trash from /tmp (a system mount): there the designs sit in the home folder, with a trash
  // of the test's own (XDG_DATA_HOME), so the real one stays as it is.
  const linux = process.platform === "linux";
  const home = linux ? join(homedir(), ".cache") : tmpdir();
  mkdirSync(home, { recursive: true });
  const folder = mkdtempSync(join(home, "forma-desktop-manage-"));
  leftovers.push(folder);
  const env: Record<string, string> = linux ? { XDG_DATA_HOME: join(folder, ".local") } : {};
  const app = await launch(data, [join(folder, "Draft.forma")], env);
  let page = await designWindow(app);
  const client = await mcp(page);
  await call(client, "draw", {
    html: '<div data-name="Home" style="width: 320px; height: 200px; background: #fde68a"></div>',
    look: false,
  });
  await client.close();
  await expect.poll(() => labels(page)).toEqual(["Home"]);
  // Something the editor keeps per design in the browser, by its address; and a chat, which the app keeps.
  await page.evaluate(() => localStorage.setItem(`forma-test:${location.pathname}`, "kept"));
  const chats = [{ id: "kept-chat", at: Date.now(), items: [{ id: "a", role: "user", text: "Make it warmer" }] }];
  expect(
    await page.evaluate(
      async (body) =>
        (await fetch(`${location.pathname}api/chats/import`, { method: "POST", headers: { "content-type": "application/json" }, body }))
          .status,
      JSON.stringify({ chats }),
    ),
  ).toBeLessThan(300);
  const oldPath = new URL(page.url()).pathname;

  // All designs: the start window, with the design still open.
  await mainMenu(page, "All designs", "File");
  const start = await startWindow(app);
  await expect(start.locator(".start-open")).toHaveText(["Draft"]);
  expect(app.windows()).toHaveLength(2);

  // Rename from the editor: the folder is renamed and the window opens it from there.
  await mainMenu(page, "Rename…");
  await answer(page, "Final");
  await expect.poll(() => existsSync(join(folder, "Final.forma", "forma.json"))).toBe(true);
  expect(existsSync(join(folder, "Draft.forma"))).toBe(false);
  page = await designWindow(app);
  expect(new URL(page.url()).pathname).not.toBe(oldPath);
  await expect.poll(() => labels(page)).toEqual(["Home"]);
  await expect(page.getByRole("button", { name: /, (main|design) menu$/ }).first()).toHaveAccessibleName(/^Final, /);
  expect(await page.evaluate(() => localStorage.getItem(`forma-test:${location.pathname}`))).toBe("kept");
  expect(await page.evaluate(async () => await (await fetch(`${location.pathname}api/chats`)).text())).toContain("Make it warmer");
  await expect(start.locator(".start-open")).toHaveText(["Final"]);

  // A name that can't be a folder name is caught in the dialog.
  await mainMenu(page, "Rename…");
  await page.getByRole("dialog").getByRole("textbox").fill("a/b");
  await page.getByRole("dialog").getByRole("button", { name: "Rename" }).click();
  await expect(page.getByRole("dialog")).toContainText("can't have");
  await page.keyboard.press("Escape");

  // Duplicate from the start window: a copy next to it, without the open design's lock.
  await startMenu(start, "Final", "Duplicate");
  await expect(start.locator(".start-open")).toHaveText(["Final copy", "Final"]);
  expect(existsSync(join(folder, "Final copy.forma", "forma.json"))).toBe(true);
  expect(existsSync(join(folder, "Final copy.forma", ".forma-lock.json"))).toBe(false);

  // Rename from the start window (F2 on a design), then move it to the trash.
  await start.locator(".start-open", { hasText: "Final copy" }).focus();
  await start.keyboard.press("F2");
  await answer(start, "Spare");
  await expect(start.locator(".start-open")).toHaveText(["Spare", "Final"]);
  expect(existsSync(join(folder, "Spare.forma", "forma.json"))).toBe(true);
  await startMenu(start, "Spare", `Move to ${process.platform === "win32" ? "Recycle Bin" : "Trash"}`);
  await start
    .getByRole("alertdialog")
    .getByRole("button", { name: /^Move to/ })
    .click();
  await expect(start.locator(".start-open")).toHaveText(["Final"]);
  expect(existsSync(join(folder, "Spare.forma"))).toBe(false);

  // Close design: its window closes; the start window stays.
  await mainMenu(page, "Close design", "File");
  await expect.poll(() => app.windows().map((w) => new URL(w.url()).pathname)).toEqual(["/start"]);
  // The design closes after its window does: pending writes finish, then its folder is unlocked.
  await expect.poll(() => existsSync(join(folder, "Final.forma", ".forma-lock.json"))).toBe(false);
  await app.evaluate(({ app }) => app.quit());
  await app.close();
});

test("title bar: its menus, the theme and the interface scale", async () => {
  test.skip(process.platform === "darwin", "a Mac keeps its own title bar");
  const data = scratch("look");
  const design = join(scratch("designs"), "Look.forma");
  let app = await launch(data, [design]);
  let page = await designWindow(app);
  const bar = page.locator("header.titlebar");
  await expect(bar.getByRole("button", { name: "Look, design menu" })).toBeVisible();

  // The menu bar: File has the app's items, the design's own are under its name.
  await bar.getByRole("menuitem", { name: "File" }).click();
  await expect(page.getByRole("menuitem", { name: /^Settings…/ })).toBeVisible();
  await page.keyboard.press("Escape");

  // Help › About: the app's own dialog, in its theme, with the version.
  await bar.getByRole("menuitem", { name: "Help" }).click();
  await page.getByRole("menuitem", { name: "About Forma" }).click();
  const about = page.getByRole("dialog", { name: "About Forma" });
  await expect(about).toContainText(/Version \d+\.\d+\.\d+/);
  // Escape closes it, even while the menu it came from is still going away.
  await page.keyboard.press("Escape");
  await expect(about).toHaveCount(0);
  // It takes the focus, and keeps it once that menu is gone.
  await bar.getByRole("menuitem", { name: "Help" }).click();
  await page.getByRole("menuitem", { name: "About Forma" }).click();
  await expect(page.locator(".menu")).toHaveCount(0);
  await expect(about.getByRole("button", { name: "Copy version" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(about).toHaveCount(0);

  // Holding Alt underlines each menu's access key; Alt+letter opens that menu, as on Windows.
  await page.keyboard.down("Alt");
  await expect(bar.getByRole("menuitem", { name: "View" }).locator("span.underline")).toHaveText("i");
  await page.keyboard.press("o");
  await page.keyboard.up("Alt");
  await expect(page.getByRole("menuitem", { name: /^Flip horizontal/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(bar.locator("span.underline")).toHaveCount(0);

  // View › Theme › Light: the editor turns light, and stays light.
  await bar.getByRole("menuitem", { name: "View" }).click();
  // By keyboard: the pointer's hover-to-open timing made this flaky on CI runners.
  const theme = page.getByRole("menuitem", { name: /^Theme/ });
  await theme.focus();
  await page.keyboard.press("ArrowRight");
  const light = page.getByRole("menuitemcheckbox", { name: "Light" });
  await expect(light).toBeVisible();
  await light.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  // Settings › Appearance: an interface scale of 110%, in every window.
  await page.keyboard.press("Control+,");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Appearance" }).click();
  await expect(dialog.getByRole("radio", { name: "Light" })).toBeChecked();
  const scale = dialog.getByLabel("Interface scale");
  await expect(scale).toHaveAccessibleName("Interface scale: 100%");
  await scale.click();
  await page.getByRole("menuitemcheckbox", { name: "110%" }).click();
  await expect(scale).toHaveAccessibleName("Interface scale: 110%");
  const zoom = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.webContents.getZoomFactor()));
  await expect.poll(zoom).toEqual([1.1]);
  await page.keyboard.press("Escape");

  // Both come back after a restart.
  await app.evaluate(({ app }) => app.quit());
  await app.close();
  app = await launch(data);
  page = await designWindow(app);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect.poll(zoom).toEqual([1.1]);
  await app.evaluate(({ app }) => app.quit());
  await app.close();
});

test("updates: what each channel offers, how they install, kept after a restart", async () => {
  // A feed of our own: the app asks it instead of GitHub.
  const feeds: Record<string, object> = {
    stable: { version: "9.0.0", page: "https://example.com/stable", files: [] },
    canary: { version: "9.1.0-canary.3", page: "https://example.com/canary", files: [] },
  };
  const server = createServer((req, res) => {
    const m = /^\/(stable|canary)\.json$/.exec(req.url ?? "");
    if (!m) res.writeHead(404).end();
    else res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(feeds[m[1]]));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const env = {
    FORMA_UPDATE_FEED: `http://127.0.0.1:${(server.address() as AddressInfo).port}/{channel}.json`,
    // A copy that can't install updates itself: it offers the download page (nothing is installed here).
    FORMA_UPDATE_MANUAL: "This is a test build.",
  };
  const data = scratch("updates");
  const design = join(scratch("designs"), "Updates.forma");
  const updatesPage = async (page: Page) => {
    await menu(app, "file.settings");
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Updates" }).click();
    return dialog;
  };
  let app = await launch(data, [design], env);
  let page = await designWindow(app);
  let dialog = await updatesPage(page);
  await expect(dialog).toContainText(/Version \d+\.\d+\.\d+/);
  // A canary build starts on the canary channel, a release on stable.
  const canaryBuild = (await app.evaluate(({ app }) => app.getVersion())).includes("-canary");
  await expect(dialog.getByRole("radio", { name: canaryBuild ? "Canary" : "Stable" })).toBeChecked();
  const mode = dialog.getByLabel("Install updates");
  await expect(mode).toHaveAccessibleName("Install updates: Automatically");

  // Stable: its release. (Switching channel looks at once, so a canary build just switches.)
  if (canaryBuild) await dialog.getByRole("radio", { name: "Stable" }).click();
  else await dialog.getByRole("button", { name: "Check for updates" }).click();
  await expect(dialog).toContainText("Update available");
  await expect(dialog).toContainText("Version 9.0.0");
  await expect(dialog).toContainText("This is a test build.");
  await expect(dialog.getByRole("button", { name: "Download" })).toBeVisible();

  // Canary: looks at once, and offers the newest of both.
  await dialog.getByRole("radio", { name: "Canary" }).click();
  await expect(dialog).toContainText("Version 9.1.0-canary.3");
  // The app's menu says so too.
  const labels = () =>
    app.evaluate(({ Menu }) => {
      const all: string[] = [];
      const walk = (items: Electron.MenuItem[]) => {
        for (const i of items) {
          all.push(i.label);
          if (i.submenu) walk(i.submenu.items);
        }
      };
      walk(Menu.getApplicationMenu()?.items ?? []);
      return all;
    });
  await expect.poll(labels).toContain("Download Forma 9.1.0-canary.3…");

  // Ask first.
  await mode.click();
  await page.getByRole("menuitemcheckbox", { name: "Ask first" }).click();
  await expect(mode).toHaveAccessibleName("Install updates: Ask first");
  await expect(dialog).toContainText("Lets you know when there's a new version.");

  // Both are kept, also from before 0.5.0, when canary was called nightly. Nothing newer now: up to date.
  feeds.stable = { version: "0.0.1", files: [] };
  feeds.canary = { version: "0.0.1-canary.1", files: [] };
  await app.evaluate(({ app }) => app.quit());
  await app.close();
  const state = join(data, "state.json");
  const saved = JSON.parse(readFileSync(state, "utf8"));
  expect(saved.updates).toEqual({ channel: "canary", mode: "ask" });
  writeFileSync(state, JSON.stringify({ ...saved, updates: { ...saved.updates, channel: "nightly" } }));
  app = await launch(data, [], env);
  page = await designWindow(app);
  dialog = await updatesPage(page);
  await expect(dialog.getByRole("radio", { name: "Canary" })).toBeChecked();
  await expect(dialog.getByLabel("Install updates")).toHaveAccessibleName("Install updates: Ask first");
  await dialog.getByRole("button", { name: "Check for updates" }).click();
  await expect(dialog).toContainText("Up to date");
  await expect.poll(labels).toContain("Check for Updates…");
  await app.evaluate(({ app }) => app.quit());
  await app.close();
  server.close();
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
  const design = join(scratch("designs"), "Keys.forma");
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

  // Ctrl+, (the page's shortcut and the app's hidden menu's) opens Settings.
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
  const app = await launch(data, [join(scratch("designs"), "Middle.forma")]);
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
