/**
 * Environment variables for the chat's providers, in Settings › AI chat: adding, changing and removing them, that Claude
 * Code (the fake one) is started with them, and that OpenAI is asked where they say.
 */
import { homedir } from "node:os";
import { readFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { check, eventually, openEditor, test } from "./support/fixtures";
import { startServer, type DesignServer } from "./support/server";

const savedIn = (server: DesignServer) => JSON.parse(readFileSync(join(server.config, "settings.json"), "utf8")).ai.env;
const openSettings = async (page: Page) => {
  await page.locator(".chat-model-btn").click();
  await page.getByRole("menuitem", { name: /^Providers and keys/ }).click();
  return page.locator(".dialog");
};

test("environment variables: Claude Code is started with them", async ({ page, out }) => {
  const server = await startServer({ fromSource: true });
  try {
    await page.request.put(`${server.url}/api/settings`, { data: { ai: { provider: "claude-code" } } });
    await openEditor(page, server.url);
    await page.getByRole("button", { name: "AI chat" }).click();
    const chat = page.locator(".chat-panel");
    const given = async (name: string) => {
      await chat.getByLabel("Message").fill(`SHOW-ENV ${name}`);
      await chat.getByLabel("Message").press("Enter");
      const reply = chat.locator(".chat-msg.is-assistant").last();
      await reply.getByText(`${name}=`).waitFor();
      return /=(.*)/.exec(await reply.innerText())?.[1];
    };
    const dialog = await openSettings(page);
    const add = dialog.getByRole("button", { name: "Add variable" });
    const name = dialog.getByLabel("Name", { exact: true });
    const row = (n: string) => dialog.getByLabel(n, { exact: true });

    await test.step("one that's suggested, with the keyboard", async () => {
      await add.click();
      await eventually(async () => (await page.getByRole("option").count()) > 10, "what Claude Code listens to is suggested at once");
      await page.keyboard.type("sign-in");
      await eventually(async () => (await page.getByRole("option").count()) === 1, "what it's for finds it too");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await eventually(() => dialog.getByLabel("Value").evaluate((e) => e === document.activeElement), "then the value is next");
      await page.keyboard.type("~/.claude-work");
      await page.keyboard.press("Enter");
      await row("CLAUDE_CONFIG_DIR").waitFor();
      check((await row("CLAUDE_CONFIG_DIR").inputValue()) === "~/.claude-work", "it's in the list, with its value");
      check(savedIn(server)["claude-code"].CLAUDE_CONFIG_DIR === "~/.claude-work", "…and saved");
      await eventually(() => add.evaluate((e) => e === document.activeElement), "the keyboard is back at the button");
    });

    await test.step("a key isn't shown again", async () => {
      await add.click();
      await name.fill("MY_API_KEY");
      await name.press("Enter");
      check((await dialog.getByLabel("Value").getAttribute("type")) === "password", "it's hidden as it's typed");
      await page.keyboard.type("sk-hidden");
      // Leaving it is enough.
      await dialog.getByRole("heading", { name: "AI chat" }).click();
      await row("MY_API_KEY").waitFor();
      check((await row("MY_API_KEY").inputValue()) === "", "once saved it's only known to be there");
      const settings = await (await page.request.get(`${server.url}/api/settings`)).text();
      check(!settings.includes("sk-hidden") && settings.includes("MY_API_KEY"), "the server doesn't give it back");
    });

    await test.step("a name that can't work says why", async () => {
      await add.click();
      await name.fill("MY_API_KEY");
      await name.press("Enter");
      await page.keyboard.type("again");
      await page.keyboard.press("Enter");
      await eventually(() => dialog.getByText("It's in the list already.").isVisible(), "one that's there already");
      await name.fill("MY-KEY");
      await dialog.getByLabel("Value").press("Enter");
      await eventually(() => dialog.getByText("Use letters, numbers and _ for the name.").isVisible(), "one that isn't a name");
      await dialog.screenshot({ path: join(out, "env-problem.png") });
      await dialog.getByRole("button", { name: "Cancel" }).click();
      check(Object.keys(savedIn(server)["claude-code"]).length === 2, "nothing of it is saved");
    });

    await test.step("the status is of the Claude Code it now is", async () => {
      await dialog.getByText("Claude plan ·").waitFor();
      await add.click();
      await name.fill("FAKE_CLAUDE_SIGNED_OUT");
      await name.press("Enter");
      await page.keyboard.type("1");
      await page.keyboard.press("Enter");
      await eventually(() => dialog.getByText("Not signed in").isVisible(), "a folder without a sign-in says so");
      await eventually(
        () => dialog.getByText("CLAUDE_CONFIG_DIR=~/.claude-work claude auth login").isVisible(),
        "…and how to sign in there",
      );
      await dialog.screenshot({ path: join(out, "env-signed-out.png") });
      await dialog.getByRole("button", { name: "Remove FAKE_CLAUDE_SIGNED_OUT" }).click();
      await eventually(() => dialog.getByText("Claude plan ·").isVisible(), "without it, it's signed in again");
      check((await row("FAKE_CLAUDE_SIGNED_OUT").count()) === 0, "it's gone from the list");
    });

    await test.step("replies have them", async () => {
      await dialog.getByRole("button", { name: "Close" }).click();
      check((await given("CLAUDE_CONFIG_DIR")) === join(homedir(), ".claude-work"), "with ~ as the home folder");
      check((await given("MY_API_KEY")) === "sk-hidden", "also the hidden one");
      await openSettings(page);
      await row("CLAUDE_CONFIG_DIR").fill("");
      await row("CLAUDE_CONFIG_DIR").press("Enter");
      await eventually(() => savedIn(server)["claude-code"].CLAUDE_CONFIG_DIR === "", "a value can be emptied");
      await dialog.getByRole("button", { name: "Close" }).click();
      check((await given("CLAUDE_CONFIG_DIR")) === "(none)", "…which leaves out the one Forma was started with");
    });
  } finally {
    await server.stop();
  }
});

test("environment variables: OpenAI through a gateway", async ({ page, out }) => {
  const asked: { url: string; headers: IncomingHttpHeaders }[] = [];
  const gateway = createServer((req, res) => {
    asked.push({ url: `${req.method} ${req.url}`, headers: req.headers });
    if (req.method === "GET") return void res.end(JSON.stringify({ data: [{ id: "team-designer" }] }));
    const item = { type: "message", id: "m1", role: "assistant", content: [{ type: "output_text", text: "Hello.", annotations: [] }] };
    const events = [
      { type: "response.output_text.delta", delta: "Hello from the gateway." },
      { type: "response.output_item.done", item },
      { type: "response.completed", response: {} },
    ];
    res.writeHead(200, { "content-type": "text/event-stream" }).end(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""));
  });
  await new Promise<void>((ok) => gateway.listen(0, "127.0.0.1", ok));
  const url = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}/v1`;
  const server = await startServer({ fromSource: true });
  try {
    const ai = { provider: "openai", keys: { openai: "sk-1" }, env: { openai: { OPENAI_PROJECT_ID: "proj-1" } } };
    await page.request.put(`${server.url}/api/settings`, { data: { ai } });
    await openEditor(page, server.url);
    await page.getByRole("button", { name: "AI chat" }).click();
    const dialog = await openSettings(page);
    await dialog.getByRole("button", { name: "Add variable" }).click();
    await eventually(async () => (await page.getByRole("option").count()) === 3, "only what's used is suggested, and not what's set");
    await dialog.getByLabel("Name", { exact: true }).fill("OPENAI_BASE_URL");
    await dialog.getByLabel("Value").fill("gateway");
    await dialog.getByLabel("Value").press("Enter");
    await eventually(() => dialog.getByText("The URL must start with http:// or https://.").isVisible(), "an address has to be one");
    await dialog.getByLabel("Value").fill(url);
    await dialog.getByLabel("Value").press("Enter");
    const model = dialog.locator("#settings-model");
    await eventually(async () => (await model.textContent())?.includes("team-designer") === true, "the gateway's models are offered");
    await dialog.screenshot({ path: join(out, "env-gateway.png") });
    await dialog.getByRole("button", { name: "Close" }).click();
    const chat = page.locator(".chat-panel");
    await chat.getByLabel("Message").fill("Hi");
    await chat.getByLabel("Message").press("Enter");
    await eventually(() => chat.getByText("Hello from the gateway.").isVisible(), "it answers", 20_000);
    const last = asked.at(-1)!;
    check(last.url === "POST /v1/responses" && last.headers["openai-project"] === "proj-1", "asked with the project in the variables");
  } finally {
    await server.stop();
    gateway.close();
  }
});
