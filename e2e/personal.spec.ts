/**
 * A personal server (`forma serve --personal`), from source, on a fresh data folder: devices connect with a
 * code instead of an account, the chat uses the Claude Code on the server's machine (the fake one), devices
 * can be added and removed, and `--tailscale` puts it on the tailnet (a fake `tailscale`).
 */
import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type BrowserContext, devices, type Page } from "@playwright/test";
import { check, eventually, expect, settle, test } from "./support/fixtures";
import { cli, codeIn, start } from "./support/personal";
import { freePort, scratchDir } from "./support/server";

test("personal server: pairing, Claude Code, devices", async ({ browser, out }) => {
  const data = join(scratchDir("forma-e2e-personal-data"), "data");
  const server = await start(data);
  const base = server.url;
  const contexts: BrowserContext[] = [];
  const errors: string[] = [];
  async function newPage(options: Parameters<typeof browser.newContext>[0] = {}) {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 }, colorScheme: "dark", ...options });
    contexts.push(ctx);
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    return page;
  }

  try {
    await eventually(() => codeIn(server.log()), "the first start prints a code");
    const first = codeIn(server.log());
    check(/only|can't reach/i.test(server.log()) && !server.log().includes("█"), "on localhost there's a link and no QR code for a phone");
    const a = await newPage();

    await test.step("pairing", async () => {
      await a.goto(base);
      await a.waitForURL(/\/pair/);
      check(true, "a new device is asked for a code, not an account");
      await a.goto(`${base}/signup`);
      check(a.url().includes("/pair"), "there's no sign-up");
      await a.getByLabel("Code").fill("ABCD-2345");
      await a.getByRole("button", { name: "Connect" }).click();
      await expect.soft(a.getByRole("alert")).toContainText("That code doesn't work");
      await a.screenshot({ path: join(out, "pair-wrong.png") });

      // Opening the link (as a chat app's preview would) doesn't use the code up.
      await fetch(`${base}/pair/${first}`);
      await a.goto(`${base}/pair/${first}`);
      await expect.soft(a.getByLabel("Code")).toHaveValue(first);
      await a.getByRole("button", { name: "Connect" }).click();
      await a.getByRole("heading", { name: "Designs" }).waitFor();
      check(true, "the code from the link connects the device");
      const again = await fetch(`${base}/pair`, { method: "POST", body: new URLSearchParams({ code: first }), redirect: "manual" });
      check(again.status === 401, "a code works once");
      check(!readFileSync(join(data, "pairing.json"), "utf8").includes(first.replace("-", "")), "codes aren't stored as they are");
      check((await fetch(`${base}/api/files`)).status === 401, "other visitors get nothing");
      const update = await fetch(`${base}/api/claude-code/update`, { method: "POST", headers: { origin: base } });
      check(update.status === 401, "…and can't update Claude Code");
      check((await fetch(`${base}/login`, { method: "POST", redirect: "manual" })).status === 404, "there's no password sign-in");
    });

    const fileUrl = await test.step("the chat uses the server's Claude Code", async () => {
      await a.getByRole("button", { name: "Settings" }).click();
      const settings = a.getByRole("dialog", { name: "Settings" });
      await settings.getByRole("button", { name: "AI chat" }).click();
      await settings.locator("#settings-provider").click();
      await a.getByRole("menuitemcheckbox", { name: /Claude Code/ }).click();
      await eventually(() => settings.getByText("Claude plan · v9.9.9").isVisible(), "Settings finds the Claude Code on the server");
      check((await settings.locator("#settings-access").count()) === 0, "full access isn't offered without --full-access");
      const refused = await a.request.put(`${base}/api/settings`, { data: { ai: { access: "all" } }, headers: { origin: base } });
      check(refused.status() === 403, "…nor accepted");
      check((await settings.getByText("Environment variables").count()) === 0, "nor is what Claude Code is started with");
      const env = { "claude-code": { NODE_OPTIONS: "--require /tmp/x.js" } };
      const run = await a.request.put(`${base}/api/settings`, { data: { ai: { env } }, headers: { origin: base } });
      check(run.status() === 403, "…nor accepted");
      await a.keyboard.press("Escape");

      await a.getByRole("button", { name: "New design" }).click();
      await a.waitForURL(/\/d\/\w+/);
      await a.waitForSelector(".status.is-on");
      await a.getByRole("button", { name: "Untitled, main menu" }).click();
      await a.getByRole("menuitem", { name: /^Rename/ }).click();
      await a.getByRole("dialog", { name: "Rename design" }).getByLabel("Name").fill("Pocket app");
      await a.getByRole("button", { name: "Rename", exact: true }).click();
      await a.getByRole("button", { name: "Pocket app, main menu" }).waitFor();
      const chat = a.locator(".chat-panel");
      const reply = () => chat.locator(".chat-msg.is-assistant").last().innerText();
      await a.getByLabel("Describe a design").fill("Make a frame");
      await a.getByLabel("Describe a design").press("Enter");
      const frames = join(data, "files", `${/\/d\/(\w+)/.exec(a.url())![1]}.forma`, "frames");
      await eventually(
        () => readdirSync(frames).some((f) => readFileSync(join(frames, f), "utf8").includes('data-name="Claude Code frame"')),
        "Claude Code draws in the design",
        20_000,
      );
      const idle = () => eventually(async () => (await chat.getByRole("button", { name: "Stop" }).count()) === 0, "the reply ends", 15_000);
      await idle();
      await chat.getByLabel("Message").fill("SHOW-ARGS");
      await chat.getByLabel("Message").press("Enter");
      await eventually(
        async () => /strict=true/.test(await reply()) && /tools=""/.test(await reply()),
        "…with the design's tools only",
        15_000,
      );
      await idle();
      await a.screenshot({ path: join(out, "chat.png") });
      return a.url();
    });

    await test.step("sharing is view links only", async () => {
      const id = /\/d\/(\w+)/.exec(fileUrl)![1];
      await a.getByRole("button", { name: "Share", exact: true }).click();
      const share = a.getByRole("dialog", { name: /Share/ });
      await share.getByRole("button", { name: "New view link" }).waitFor();
      check((await share.getByRole("button", { name: "New edit link" }).count()) === 0, "no edit links");
      check((await share.getByPlaceholder("Add by email").count()) === 0, "no inviting by email");
      await share.getByRole("button", { name: "New view link" }).click();
      const url = await share.locator(".share-url").first().innerText();
      await a.screenshot({ path: join(out, "share.png") });
      const edit = await a.request.post(`${base}/api/files/${id}/shares`, { data: { role: "edit" }, headers: { origin: base } });
      check(edit.status() === 400, "the server makes no edit links either");
      const guest = await newPage();
      await guest.goto(url);
      await guest.waitForSelector(".status.is-on");
      await eventually(() => guest.getByText("View only", { exact: true }).isVisible(), "a view link opens without a code, read-only");
      const chat = await guest.request.post(`${base}/d/${id}/api/chat`, { data: { message: "hi" }, headers: { origin: base } });
      check(chat.status() === 403, "a guest can't use the owner's Claude Code");
      // Neither the design's nor the owner's settings, and nothing that goes with them.
      const answers: string[] = [];
      for (const at of [`${base}/d/${id}/api`, `${base}/api`]) {
        for (const path of ["settings", "models?provider=anthropic", "chat/claude-code", "claude-code/update"])
          answers.push(`${path} ${(await guest.request.get(`${at}/${path}`)).status()}`);
        for (const [method, path, data] of [
          ["PUT", "settings", { ai: { provider: "local" } }],
          ["PUT", "settings/profile", { id: "default" }],
          ["POST", "profiles", { name: "Theirs" }],
          ["PUT", "profiles/default", { name: "Theirs" }],
          ["DELETE", "profiles/default", undefined],
          ["POST", "claude-code/update", undefined],
        ] as const)
          answers.push(
            `${method} ${path} ${(await guest.request.fetch(`${at}/${path}`, { method, data, headers: { origin: base } })).status()}`,
          );
      }
      const answered = answers.filter((a) => !a.endsWith(" 401"));
      check(answers.length === 20 && !answered.length, `…or see or change any settings: ${answered.join(", ")}`);
    });

    /** Settings › Devices, on the files page. */
    const openDevices = async (page: Page) => {
      await page.goto(base);
      await page.getByRole("button", { name: "Settings" }).click();
      const dialog = page.getByRole("dialog", { name: "Settings" });
      await dialog.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Devices" }).click();
      await dialog.getByText("This device").waitFor();
      return dialog;
    };

    await test.step("adding and removing a device", async () => {
      const devices = await openDevices(a);
      await a.screenshot({ path: join(out, "devices-one.png") });
      await devices.getByRole("button", { name: "Add device" }).click();
      await devices.getByRole("img", { name: /QR code/ }).waitFor();
      const code = codeIn(await devices.innerText());
      await a.screenshot({ path: join(out, "add-device.png") });
      const phone = await newPage({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
        userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
      });
      await phone.goto(`${base}/pair/${code}?next=${encodeURIComponent(new URL(fileUrl).pathname)}`);
      await phone.screenshot({ path: join(out, "phone-pair.png") });
      await phone.getByRole("button", { name: "Connect" }).tap();
      await phone.waitForURL(/\/d\/\w+/);
      await phone.waitForSelector(".status.is-on", { state: "attached" });
      check(true, "the phone goes on to the page it asked for");
      const remove = devices.getByRole("button", { name: "Remove Chrome on Android" });
      await eventually(() => remove.isVisible(), "the device shows up in the list by name", 8000);
      check((await devices.getByRole("img", { name: /QR code/ }).count()) === 0, "…and the used code goes away");
      check((await devices.getByRole("status").allTextContents()).includes("Chrome on Android connected"), "…which is announced");
      await a.screenshot({ path: join(out, "devices.png") });

      // The same pages on the phone.
      const dash = await phone.context().newPage();
      await dash.goto(base);
      await dash.getByRole("button", { name: "More actions for Pocket app" }).waitFor();
      const fits = () => dash.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
      check(await fits(), "the files page fits a phone");
      await dash.screenshot({ path: join(out, "phone-files.png") });
      await dash.getByRole("button", { name: "Settings" }).tap();
      const settings = dash.getByRole("dialog", { name: "Settings" });
      await settings.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Devices" }).tap();
      await settings.getByText("This device").waitFor();
      check((await settings.boundingBox())?.width === 390 && (await fits()), "Settings fills a phone's screen, one page at a time");
      await dash.screenshot({ path: join(out, "phone-devices.png") });
      await dash.close();

      await remove.click();
      await a.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
      await eventually(async () => (await remove.count()) === 0, "a removed device leaves the list");
      await eventually(() => phone.url().includes("/pair"), "…and what it has open is cut off", 8000);
      check((await phone.request.get(`${base}/api/files`)).status() === 401, "…and gets nothing more");
    });

    await test.step("a phone with the Android app", async () => {
      const code = codeIn(cli(["pair", "--data", data]).text);
      const phone = await newPage({ ...devices["Pixel 7"], colorScheme: "dark" });
      await phone.goto(`${base}/pair/${code}`);
      const link = await phone.getByRole("link", { name: "Open in the app" }).getAttribute("href");
      check(
        /^intent:\/\/pair\?link=/.test(link!) && link!.includes(encodeURIComponent(`${base}/pair/${code.replace("-", "")}`)),
        "the link opens in the app",
      );
      await phone.screenshot({ path: join(out, "phone-open-in-app.png") });
      await phone.goto(`${base}/pair/${code}?app=no`);
      check((await phone.getByRole("link", { name: "Open in the app" }).count()) === 0, "…unless the phone came back without one");
      await a.goto(`${base}/pair/${code}`);
      check((await a.getByRole("link", { name: "Open in the app" }).count()) === 0, "computers don't get the link");
      // As the app does it (packages/android, Connect.kt).
      const paired = await fetch(`${base}/pair`, {
        method: "POST",
        body: new URLSearchParams({ code, device: "  Studio\nphone " }),
        redirect: "manual",
      });
      check(paired.status === 303 && /design_session=/.test(paired.headers.get("set-cookie") ?? ""), "the app connects with the code");
      const devicesPage = await openDevices(a);
      check(await devicesPage.getByText("Studio phone").isVisible(), "…under the phone's own name");
      const cookie = paired.headers.get("set-cookie")!.split(";")[0];
      const out_ = await fetch(`${base}/logout`, { method: "POST", headers: { cookie }, redirect: "manual" });
      check(out_.status === 303, "removing the server in the app ends its session");
      check((await fetch(`${base}/api/files`, { headers: { cookie } })).status === 401, "…for good");
    });

    await test.step("other agents", async () => {
      const settings = await openDevices(a);
      await settings.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Agents" }).click();
      check(await settings.getByText(`${base}/mcp`, { exact: true }).isVisible(), "the address for other agents is in Settings");
      check((await settings.getByText("Not connected").count()) === 0, "…which doesn't claim to know who's connected");
      await a.screenshot({ path: join(out, "agents.png") });
    });

    await test.step("forma pair, and signing out", async () => {
      const made = cli(["pair", "--data", data]);
      const code = codeIn(made.text);
      check(made.ok && !!code, "forma pair makes a code while the server runs");
      const b = await newPage();
      await b.goto(`${base}/pair`);
      await b.getByLabel("Code").fill(code.toLowerCase().replace("-", " "));
      await b.getByRole("button", { name: "Connect" }).click();
      await b.getByRole("heading", { name: "Designs" }).waitFor();
      check(true, "a typed code works in lower case and without the dash");
      await (await openDevices(b)).getByRole("button", { name: "Sign out" }).click();
      await b.waitForURL(/\/pair/);
      check(true, "signing out leads back to the code");
      check((await a.request.get(`${base}/api/files`)).ok(), "…for that device only");
    });
    await settle(a);
    check(errors.length === 0, `no page errors (${errors.join("; ")})`);
  } finally {
    for (const c of contexts) await c.close();
    await server.stop();
  }
  check(!cli(["pair", "--data", data]).ok, "forma pair needs a running server");
  const team = cli(["serve", "--data", data, "--port", String(await freePort())]);
  check(!team.ok && team.text.includes("personal server"), "a server with accounts won't open a personal server's folder");
});

test("personal server: full access is chosen at start", async ({ browser }) => {
  const data = join(scratchDir("forma-e2e-personal-data"), "data");
  const server = await start(data, { args: ["--full-access"] });
  const ctx = await browser.newContext();
  try {
    await eventually(() => codeIn(server.log()), "the first start prints a code");
    const page = await ctx.newPage();
    await page.goto(`${server.url}/pair/${codeIn(server.log())}`);
    await page.getByRole("button", { name: "Connect" }).click();
    await page.getByRole("heading", { name: "Designs" }).waitFor();
    const saved = await page.request.put(`${server.url}/api/settings`, {
      data: { ai: { provider: "claude-code", access: "ask" } },
      headers: { origin: server.url },
    });
    check(saved.ok(), "with --full-access the owner can turn it on");
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name: "AI chat" }).click();
    await expect.soft(page.locator("#settings-access")).toContainText("Full, ask first");
    await expect.soft(page.getByRole("button", { name: "Add variable" })).toBeVisible();
  } finally {
    await ctx.close();
    await server.stop();
  }
});

test("personal server: --tailscale", async ({ browser, out }) => {
  const dir = scratchDir("forma-e2e-tailscale");
  const bin = join(dir, "tailscale");
  const state = join(dir, "state.json");
  const calls = join(dir, "calls.txt");
  // Answers like the real one; `serve --bg` is only written down.
  writeFileSync(
    bin,
    `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
const s = JSON.parse(fs.readFileSync(${JSON.stringify(state)}, "utf8"));
if (args[0] === "status") console.log(JSON.stringify(s.status));
else if (args[0] === "whois") {
  const user = s.users?.[args[2]];
  if (!user) { console.error("peer not found"); process.exit(1); }
  console.log(JSON.stringify({ Node: { User: user } }));
}
else if (args[1] === "status") console.log(JSON.stringify(s.serve ?? {}));
else if (s.denied) { console.error("Access denied: serve config denied"); process.exit(1); }
else fs.appendFileSync(${JSON.stringify(calls)}, args.join(" ") + "\\n");
`,
  );
  chmodSync(bin, 0o755);
  const env = { FORMA_TAILSCALE_BIN: bin };
  // 127.0.0.2 is this machine on the network, and 127.0.0.1 another device there.
  const address = "127.0.0.2";
  const status = {
    BackendState: "Running",
    Self: { DNSName: "box.example.ts.net.", TailscaleIPs: [address, "::2"], UserID: 7 },
    CertDomains: ["box.example.ts.net"],
    CurrentTailnet: { MagicDNSEnabled: true },
  };
  const set = (s: object) => writeFileSync(state, JSON.stringify(s));
  const data = join(dir, "data");
  const port = await freePort();
  const run = (args: string[] = []) => start(data, { args: ["--tailscale", ...args], env, port, host: address });
  const pair = (url: string, body: Record<string, string>, headers: Record<string, string> = {}) =>
    fetch(`${url}/pair`, { method: "POST", body: new URLSearchParams(body), headers, redirect: "manual" });
  const cookie = (r: Response) => r.headers.get("set-cookie") ?? "";

  set({ status: { ...status, BackendState: "Stopped" } });
  const stopped = cli(["serve", "--personal", "--tailscale", "--data", data, "--port", String(port)], env);
  check(/tailscale up/.test(stopped.text), "says when Tailscale isn't connected");

  /** Browsers have no clipboard for scripts over plain http. (Here they would: it's this computer.) */
  async function copying(url: string) {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 }, colorScheme: "dark" });
    await ctx.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, "clipboard", { value: undefined, configurable: true });
      delete (window as { ClipboardItem?: unknown }).ClipboardItem;
    });
    const page = await ctx.newPage();
    await page.goto(url);
    await page.getByRole("button", { name: "Connect" }).click();
    await page.getByRole("button", { name: "Settings" }).click();
    const settings = page.getByRole("dialog", { name: "Settings" });
    await settings.getByRole("button", { name: "Devices" }).click();
    await settings.getByRole("button", { name: "Add device" }).click();
    await settings.getByRole("img", { name: /QR code/ }).waitFor();
    check(/type box, or scan this/.test(await settings.innerText()), "Settings says what to type on a phone");
    await page.screenshot({ path: join(out, "tailscale-add-device.png") });
    const link = await settings.locator(".settings-add-device code").first().innerText();
    await settings.getByRole("button", { name: "Copy the link" }).click();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "New design" }).click();
    await page.waitForSelector(".status.is-on");
    const field = page.getByLabel("Describe a design");
    await field.press("ControlOrMeta+V");
    check((await field.inputValue()) === link && link.includes("/pair/"), "copying works over plain http");
    await field.fill("");
    await field.blur();
    const boxes = page.locator("[data-name=Card]");
    await page.evaluate(() => {
      const html = '<div data-name="Card" style="width: 200px; height: 100px; background: #3391f5"></div>';
      return navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html]), "text/plain": html })]);
    });
    await page.keyboard.press("ControlOrMeta+V");
    await eventually(async () => (await boxes.count()) >= 1, "…of layers too");
    const before = await boxes.count();
    await boxes.first().click({ button: "right" });
    await page
      .getByRole("menuitem", { name: /^Copy(?! as| style)/ })
      .first()
      .click();
    await page.getByRole("menu").waitFor({ state: "detached" });
    await page.keyboard.press("ControlOrMeta+V");
    await eventually(async () => (await boxes.count()) > before, "…from the menu");
    await page.screenshot({ path: join(out, "tailscale-copies.png") });
    await ctx.close();
  }

  await test.step("without HTTPS certificates", async () => {
    set({ status: { ...status, CertDomains: null }, users: { "127.0.0.1": 7 } });
    const server = await run();
    const ctx = await browser.newContext({ ...devices["Pixel 7"], colorScheme: "dark" });
    try {
      await eventually(() => /type box\b/.test(server.log()), "says what to type on the phone");
      check(/HTTPS Certificates/.test(server.log()), "…and how to get https");
      check(!existsSync(calls), "nothing in Tailscale is changed");
      const info = async (host: string) => (await (await fetch(`${server.url}/api/info`, { headers: { host } })).json()).publicUrl;
      // fetch doesn't let its Host be changed: the number it was asked at, then.
      check((await info(`box:${port}`)) === `http://${address}:${port}`, "it's at whichever address you have it");

      // The app: an address, and that's it.
      const known = await pair(server.url, { device: "Studio phone" });
      check(
        known.status === 303 && /design_session=/.test(cookie(known)) && !/Secure/.test(cookie(known)),
        "your own device needs no code",
      );
      check((await pair(server.url, {}, { origin: "http://evil.example" })).status === 403, "…but another site can't ask for it");

      const phone = await ctx.newPage();
      await phone.goto(server.url);
      await phone.waitForURL(/\/pair/);
      check((await phone.getByLabel("Code").count()) === 0, "a browser isn't asked for one either");
      const link = await phone.getByRole("link", { name: "Open in the app" }).getAttribute("href");
      check(link!.includes(`link=${encodeURIComponent(`http://${address}:${port}/pair`)}#`), "…and can hand over to the app");
      await phone.screenshot({ path: join(out, "tailscale-known.png") });
      await phone.getByRole("button", { name: "Connect" }).tap();
      await phone.getByRole("heading", { name: "Designs" }).waitFor();
      check(true, "one press connects it");
      const meta = await (await fetch(`${server.url}/.well-known/oauth-authorization-server`)).json();
      check(meta.issuer === `http://box.example.ts.net:${port}/`, "agents can sign in, without https too");

      await copying(server.url);

      set({ status: { ...status, CertDomains: null }, users: { "127.0.0.1": 8 } });
      check((await pair(server.url, {})).status === 401, "someone else's device on the network needs a code");
      await phone.context().clearCookies();
      await phone.goto(server.url);
      await phone.getByLabel("Code").waitFor();
      check(true, "…and is asked for one");
      check(
        (await pair(server.url, { code: codeIn(cli(["pair", "--data", data], env).text) })).status === 303,
        "…which forma pair still makes",
      );
      set({ status: { ...status, CertDomains: null }, users: { "100.64.0.9": 7 } });
      check((await pair(server.url, {})).status === 401, "so does one Tailscale doesn't know");
      check((await pair(server.url, {}, { "x-forwarded-for": "100.64.0.9" })).status === 401, "…whoever it says it is");
    } finally {
      await ctx.close();
      await server.stop();
    }
  });

  await test.step("with full access", async () => {
    set({ status: { ...status, CertDomains: null }, users: { "127.0.0.1": 7 } });
    const server = await run(["--full-access"]);
    try {
      check((await pair(server.url, {})).status === 401, "with full access every device needs a code");
    } finally {
      await server.stop();
    }
  });

  await test.step("not allowed to use tailscale serve", async () => {
    set({ status, denied: true });
    const server = await run();
    try {
      await eventually(() => /--operator/.test(server.log()), "says how to allow it, and starts without");
    } finally {
      await server.stop();
    }
  });

  await test.step("over HTTPS", async () => {
    // Something else already has 443.
    set({
      status,
      users: { "100.64.0.9": 7 },
      serve: {
        TCP: { 443: { HTTPS: true } },
        Web: { "box.example.ts.net:443": { Handlers: { "/": { Proxy: "http://127.0.0.1:3000" } } } },
      },
    });
    const server = await start(data, { args: ["--tailscale"], env, port });
    const https = "https://box.example.ts.net:8443";
    try {
      check(
        existsSync(calls) && readFileSync(calls, "utf8").trim() === `serve --bg --https=8443 http://127.0.0.1:${port}`,
        "serves on the next free port, leaving what's there alone",
      );
      await eventually(() => server.log().includes(https), "prints the address");
      const code = codeIn(cli(["pair", "--data", data], env).text);
      const r = await pair(server.url, { code }, { origin: https });
      check(r.status === 303 && /; Secure/.test(cookie(r)), "over HTTPS the session cookie is Secure");
      // What's typed is the machine's name, which has no https of its own.
      const typed = `http://${address}:${port}`;
      check((await (await fetch(`${typed}/api/info`)).json()).publicUrl === https, "the plain address says where it is");
      const moved = await fetch(`${typed}/pair`, { redirect: "manual" });
      check(moved.status === 302 && moved.headers.get("location") === `${https}/pair`, "…and leads there");
      check((await pair(server.url, {}, { "x-forwarded-for": "100.64.0.9" })).status === 401, "who's asking is taken from Tailscale only");
    } finally {
      await server.stop();
    }
  });
});
