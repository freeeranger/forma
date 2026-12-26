/**
 * A personal server (`forma serve --personal`), from source, on a fresh data folder: devices connect with a
 * code instead of an account, the chat uses the Claude Code on the server's machine (the fake one), devices
 * can be added and removed, and `--tailscale` puts it on the tailnet (a fake `tailscale`).
 */
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { BrowserContext, Page } from "@playwright/test";
import { check, eventually, expect, settle, test } from "./support/fixtures";
import { FAKE_CLAUDE, freePort, scratchDir, SERVER_PKG } from "./support/server";

const tsx = createRequire(join(SERVER_PKG, "package.json")).resolve("tsx/cli");
const CLI = [tsx, join(SERVER_PKG, "src/cli.ts")];
const environment = (config: string, more: Record<string, string> = {}) => ({
  ...process.env,
  FORMA_CONFIG_DIR: config,
  FORMA_CLAUDE_BIN: FAKE_CLAUDE,
  ...more,
});

async function start(data: string, { args = [] as string[], env = {} as Record<string, string>, port = 0 } = {}) {
  port ||= await freePort();
  const config = join(scratchDir("forma-e2e-personal"), "cfg");
  mkdirSync(config, { recursive: true });
  const child = spawn(process.execPath, [...CLI, "serve", "--personal", "--data", data, "--port", String(port), ...args], {
    env: environment(config, env),
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (d) => (output += String(d)));
  child.stderr.on("data", (d) => (output += String(d)));
  const url = `http://localhost:${port}`;
  const ready = () =>
    fetch(`${url}/pair`).then(
      (r) => r.ok,
      () => false,
    );
  for (const end = Date.now() + 30_000; !(await ready()); ) {
    if (child.exitCode !== null || Date.now() > end) {
      child.kill("SIGKILL");
      throw new Error(`personal server didn't start (${child.exitCode}):\n${output}`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return {
    port,
    url,
    log: () => output,
    stop: () =>
      new Promise<void>((done) => {
        if (child.exitCode !== null) return done();
        child.once("exit", () => done());
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), 5000).unref();
      }),
  };
}

/** Run a command to its end, without a server. */
const cli = (args: string[], env: Record<string, string> = {}) => {
  const r = spawnSync(process.execPath, [...CLI, ...args], {
    env: environment(scratchDir("forma-e2e-personal-cli"), env),
    encoding: "utf8",
    timeout: 30_000,
  });
  return { ok: r.status === 0, text: `${r.stdout}${r.stderr}` };
};

const codeIn = (text: string) => /[2-9A-Z]{4}-[2-9A-Z]{4}/.exec(text)?.[0] ?? "";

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
      await a.getByRole("heading", { name: "Files" }).waitFor();
      check(true, "the code from the link connects the device");
      const again = await fetch(`${base}/pair`, { method: "POST", body: new URLSearchParams({ code: first }), redirect: "manual" });
      check(again.status === 401, "a code works once");
      check(!readFileSync(join(data, "pairing.json"), "utf8").includes(first.replace("-", "")), "codes aren't stored as they are");
      check((await fetch(`${base}/api/files`)).status === 401, "other visitors get nothing");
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
      await a.keyboard.press("Escape");

      await a.getByRole("button", { name: "New file" }).click();
      await a.getByRole("dialog", { name: "New file" }).getByLabel("Name").fill("Pocket app");
      await a.getByRole("button", { name: "Create" }).click();
      await a.waitForURL(/\/d\/\w+/);
      await a.waitForSelector(".status.is-on");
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
      check((await guest.request.get(`${base}/d/${id}/api/chat/claude-code`)).status() === 403, "…or ask about it");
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
      await dash.locator(".settings-page-menu").tap();
      await dash.getByRole("menuitemcheckbox", { name: "Devices" }).tap();
      const settings = dash.getByRole("dialog", { name: "Settings" });
      await settings.getByText("This device").waitFor();
      check(
        (await settings.boundingBox())?.width === 390 && (await fits()),
        "Settings fills a phone's screen, with its pages in the title",
      );
      await dash.screenshot({ path: join(out, "phone-devices.png") });
      await dash.close();

      await remove.click();
      await a.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
      await eventually(async () => (await remove.count()) === 0, "a removed device leaves the list");
      await eventually(() => phone.url().includes("/pair"), "…and what it has open is cut off", 8000);
      check((await phone.request.get(`${base}/api/files`)).status() === 401, "…and gets nothing more");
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
      await b.getByRole("heading", { name: "Files" }).waitFor();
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
    await page.getByRole("heading", { name: "Files" }).waitFor();
    const saved = await page.request.put(`${server.url}/api/settings`, {
      data: { ai: { provider: "claude-code", access: "ask" } },
      headers: { origin: server.url },
    });
    check(saved.ok(), "with --full-access the owner can turn it on");
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name: "AI chat" }).click();
    await expect.soft(page.locator("#settings-access")).toContainText("Full, ask first");
  } finally {
    await ctx.close();
    await server.stop();
  }
});

test("personal server: --tailscale", async () => {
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
else if (args[1] === "status") console.log(JSON.stringify(s.serve ?? {}));
else if (s.denied) { console.error("Access denied: serve config denied"); process.exit(1); }
else fs.appendFileSync(${JSON.stringify(calls)}, args.join(" ") + "\\n");
`,
  );
  chmodSync(bin, 0o755);
  const env = { FORMA_TAILSCALE_BIN: bin };
  const status = { BackendState: "Running", Self: { DNSName: "box.example.ts.net." }, CertDomains: ["box.example.ts.net"] };
  const set = (s: object) => writeFileSync(state, JSON.stringify(s));
  const data = join(dir, "data");
  const port = await freePort();
  const attempt = () => cli(["serve", "--personal", "--tailscale", "--data", data, "--port", String(port)], env);

  set({ status: { ...status, BackendState: "Stopped" } });
  check(/tailscale up/.test(attempt().text), "says when Tailscale isn't connected");
  set({ status: { ...status, CertDomains: null } });
  check(/HTTPS certificates/.test(attempt().text), "says when the network has no HTTPS certificates");
  set({ status, denied: true });
  check(/--operator/.test(attempt().text), "says how to let it use tailscale serve");
  check(!existsSync(calls), "…and changes nothing in those cases");

  // Something else already has 443.
  set({
    status,
    serve: { TCP: { 443: { HTTPS: true } }, Web: { "box.example.ts.net:443": { Handlers: { "/": { Proxy: "http://127.0.0.1:3000" } } } } },
  });
  const server = await start(data, { args: ["--tailscale"], env, port });
  try {
    check(
      existsSync(calls) && readFileSync(calls, "utf8").trim() === `serve --bg --https=8443 http://127.0.0.1:${port}`,
      "serves on the next free port, leaving what's there alone",
    );
    await eventually(() => server.log().includes("https://box.example.ts.net:8443/pair/"), "prints the address for the phone");
    check(/[█▀▄]/.test(server.log()), "…as a QR code too");
    const r = await fetch(`${server.url}/pair`, {
      method: "POST",
      body: new URLSearchParams({ code: codeIn(server.log()) }),
      headers: { origin: "https://box.example.ts.net:8443" },
      redirect: "manual",
    });
    check(r.status === 303 && /; Secure/.test(r.headers.get("set-cookie") ?? ""), "over HTTPS the session cookie is Secure");
  } finally {
    await server.stop();
  }
});
