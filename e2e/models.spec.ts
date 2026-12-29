/**
 * Where the chat's models come from, and keeping Claude Code up to date: the lists in the model menu and in Settings are
 * the ones Claude Code (the fake one), Anthropic, OpenAI and OpenRouter (stand-ins) give, and Settings says when a
 * newer Claude Code is out and updates it, once the reply that's running is done.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { check, eventually, openEditor, test } from "./support/fixtures";
import { scratchDir, startServer, type DesignServer } from "./support/server";

/** A server for a test, and its address. */
async function listen(handler: (req: IncomingMessage, res: ServerResponse) => void) {
  const server = createServer(handler);
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() };
}

const savedIn = (server: DesignServer) => {
  const file = join(server.config, "settings.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).ai : {};
};
/** What an open menu offers, in order. */
const menu = async (page: Page) => {
  const items = page.locator('[role^="menuitem"]');
  await items.first().waitFor();
  return items.evaluateAll((all) =>
    all.map((i) =>
      [...i.childNodes]
        .map((n) => n.textContent)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim(),
    ),
  );
};
const openSettings = async (page: Page) => {
  await page.locator(".chat-model-btn").click();
  await page.getByRole("menuitem", { name: /^Providers and keys/ }).click();
  return page.locator(".dialog");
};

test("Claude Code: its models, and updating it", async ({ page, out }) => {
  const releases = await listen((req, res) => void res.writeHead(req.url === "/latest" ? 200 : 404).end("9.9.10\n"));
  const state = join(scratchDir(), "claude.json");
  const claude = (o: object) => writeFileSync(state, JSON.stringify({ version: "9.9.9", newest: "9.9.10", ...o }));
  claude({ fail: "The disk is full." });
  const server = await startServer({ fromSource: true, env: { FAKE_CLAUDE_STATE: state, FORMA_CLAUDE_RELEASES: releases.url } });
  try {
    await page.request.put(`${server.url}/api/settings`, { data: { ai: { provider: "claude-code" } } });
    await openEditor(page, server.url);
    await page.getByRole("button", { name: "AI chat" }).click();
    const button = page.locator(".chat-model-btn");
    const shows = (name: string) =>
      eventually(async () => (await button.textContent())?.trim() === name, `the chat's model button says “${name}”`, 15_000);

    await test.step("the model menu is Claude Code's own list", async () => {
      await shows("Opus 9.1"); // the default, by its name
      await button.click();
      await eventually(
        async () =>
          JSON.stringify(await menu(page)) ===
          JSON.stringify([
            "Default Opus 9.1",
            "Opus 9.1",
            "Sonnet 9.1",
            "Haiku 9",
            "Opus 9.5 Needs an update",
            "More models",
            "Thinking Default",
            "Providers and keys…",
          ]),
        "the menu has the newest of each family, one that needs an update, and the older ones apart",
      );
      await page.screenshot({ path: join(out, "models-menu.png") });
      await page.getByRole("menuitemcheckbox", { name: "Sonnet 9.1" }).click();
      await shows("Sonnet 9.1");
      check(savedIn(server).models["claude-code"] === "sonnet", "picking one saves its family, so it moves to newer ones by itself");
      await button.click();
      await page.getByRole("menuitem", { name: "More models" }).hover();
      await page.getByRole("menuitemcheckbox", { name: "Opus 9", exact: true }).click();
      await shows("Opus 9");
      check(savedIn(server).models["claude-code"] === "claude-opus-9", "an older version is saved as exactly that one");
    });

    await test.step("how hard it thinks", async () => {
      const chat = page.locator(".chat-panel");
      const think = async (level: string) => {
        await button.click();
        await page.getByRole("menuitem", { name: /^Thinking/ }).hover();
        await page.getByRole("menuitemcheckbox", { name: level, exact: true }).click();
      };
      const told = async (effort: string, what: string) => {
        await chat.getByLabel("Message").fill("SHOW-ARGS");
        await chat.getByLabel("Message").press("Enter");
        await eventually(() => chat.getByText(`effort=${effort}`).isVisible(), what, 20_000);
      };
      await told("none", "it's up to Claude Code until something is chosen");
      await button.click();
      await page.getByRole("menuitem", { name: /^Thinking/ }).hover();
      await page.getByRole("menuitemcheckbox", { name: "Extra high" }).waitFor();
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(out, "models-thinking.png") });
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await think("Low");
      await eventually(() => savedIn(server).efforts["claude-code"] === "low", "the chosen level is saved");
      await told("low", "…and Claude Code is told");
      await think("Default");
      await eventually(() => !savedIn(server).efforts["claude-code"], "“Default” leaves it to Claude Code again");
      await button.click();
      await page.getByRole("menuitemcheckbox", { name: "Haiku 9" }).click();
      await shows("Haiku 9");
      await button.click();
      check(!(await menu(page)).some((m) => m.startsWith("Thinking")), "a model that can't be told has no choice");
      await page.keyboard.press("Escape");
    });

    const dialog = await openSettings(page);
    const says = (text: string, what: string) => eventually(() => dialog.getByText(text, { exact: true }).isVisible(), what, 15_000);

    await test.step("Settings picks from the same list, or any id", async () => {
      await dialog.locator("#settings-model").click();
      check(
        (await menu(page)).slice(0, 5).join("|") === "Default Opus 9.1|Opus 9.1|Sonnet 9.1|Haiku 9|Opus 9.5 Needs an update",
        "the same models",
      );
      await page.getByRole("menuitemcheckbox", { name: "Custom…" }).click();
      await dialog.getByLabel("Model id").fill("claude-opus-8-2");
      await dialog.getByLabel("Model id").press("Enter");
      await eventually(() => savedIn(server).models["claude-code"] === "claude-opus-8-2", "a typed id is saved as it is");
      await dialog.locator("#settings-model").click();
      await page.getByRole("menuitemcheckbox", { name: "Opus 9.1", exact: true }).click();
      await eventually(() => savedIn(server).models["claude-code"] === "opus", "back to the newest Opus");
    });

    await test.step("an update that fails says why", async () => {
      await says("Claude plan · v9.9.9", "the status has the installed version");
      await says("Version 9.9.10 is out", "…and a newer one is out");
      await dialog.screenshot({ path: join(out, "models-update.png") });
      await dialog.getByRole("button", { name: "Update" }).click();
      await eventually(
        () => dialog.getByText("Claude Code couldn't update: The disk is full.").isVisible(),
        "what Claude Code said is shown",
        15_000,
      );
      await says("Claude plan · v9.9.9", "the installed one stays");
      await dialog.screenshot({ path: join(out, "models-update-failed.png") });
    });

    await test.step("an update waits for the reply that's running", async () => {
      claude({ slow: 2500 });
      const chat = page.locator(".chat-panel");
      const settings = dialog.getByRole("button", { name: "Close" });
      await settings.click();
      await chat.getByLabel("Message").fill("STEER");
      await chat.getByLabel("Message").press("Enter");
      await chat.getByRole("button", { name: "Stop" }).waitFor();
      await openSettings(page);
      await dialog.getByRole("button", { name: "Try again" }).click();
      await eventually(() => dialog.getByRole("button", { name: "Waiting…" }).isDisabled(), "it waits, and says so");
      await dialog.screenshot({ path: join(out, "models-update-waiting.png") });
      await settings.click();
      await chat.getByRole("button", { name: "Stop" }).click();
      await openSettings(page);
      await says("Updating…", "then it updates");
      await dialog.screenshot({ path: join(out, "models-updating.png") });
      await says("Claude plan · v9.9.10", "the new version is there");
      await eventually(async () => (await dialog.getByRole("button", { name: "Update" }).count()) === 0, "…with nothing left to update");
      await settings.click();
      await shows("Opus 9.5"); // the newest Opus moved on by itself
      await button.click();
      check(!(await menu(page)).some((m) => m.includes("Needs an update")), "every model works now");
      await page.keyboard.press("Escape");
    });
  } finally {
    await server.stop();
    releases.close();
  }
});

test("the models of Anthropic, OpenAI and OpenRouter", async ({ page, out }) => {
  const capabilities = { thinking: { types: { adaptive: { supported: true } } }, effort: {} as Record<string, object> };
  for (const e of ["low", "medium", "high", "xhigh", "max"]) capabilities.effort[e] = { supported: true };
  const claude = (id: string, display_name: string, line: string) => ({
    type: "model",
    id,
    display_name,
    line,
    lifecycle: "active",
    max_tokens: 128_000,
    allowed_fallback_models: null,
    capabilities,
  });
  const lists: Record<string, object[]> = {
    // One stand-in for all: told apart by what they're asked with.
    "sk-ant": [
      claude("claude-sonnet-9-1", "Claude Sonnet 9.1", "sonnet"),
      claude("claude-opus-9-1", "Claude Opus 9.1", "opus"),
      claude("claude-opus-9", "Claude Opus 9", "opus"),
    ],
    "sk-openai": ["gpt-5.5", "gpt-6.3-astra", "gpt-6.2-sol", "gpt-6-luna", "gpt-image-2", "text-embedding-3-small"].map((id) => ({ id })),
    "": [
      { id: "qwen/qwen9-32b", name: "Qwen: Qwen9 32B", supported_parameters: ["tools"] },
      { id: "mistral/large-9", name: "Mistral: Large 9", supported_parameters: ["tools"] },
      { id: "draws/pictures", name: "Draws: Pictures", supported_parameters: [] },
    ],
  };
  /** What OpenAI's model answers: it draws a frame, and says so once it has seen it. */
  const asked: {
    model: string;
    reasoning?: { effort?: string };
    input: { type?: string; output?: { type: string; image_url?: string }[] }[];
  }[] = [];
  const reply = (res: ServerResponse, body: string) => {
    asked.push(JSON.parse(body));
    const seen = asked.at(-1)!.input.some((i) => i.type === "function_call_output");
    const html = `<div data-name="Hello" style="width: 320px; padding: 24px; background: #fff"><p>Hello</p></div>`;
    const thought = "**Placing the card**\n\nA card of 320 pixels, with room around the text.";
    const item = seen
      ? { type: "message", id: "msg_1", role: "assistant", content: [{ type: "output_text", text: "The card is there.", annotations: [] }] }
      : { type: "function_call", id: "fc_1", call_id: "call_1", name: "draw", arguments: JSON.stringify({ html }) };
    const events = [
      ...(seen ? [] : [{ type: "response.reasoning_summary_text.delta", delta: thought }]),
      { type: "response.output_item.added", item },
      ...(seen ? [{ type: "response.output_text.delta", delta: "The card is there." }] : []),
      { type: "response.output_item.done", item },
      { type: "response.completed", response: {} },
    ];
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""));
  };
  const api = await listen(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    if (req.method === "POST" && req.url === "/responses") return reply(res, body);
    const key = String(req.headers["x-api-key"] ?? req.headers.authorization?.replace("Bearer ", "") ?? "");
    const data = lists[key];
    res.writeHead(data ? 200 : 401, { "content-type": "application/json" });
    res.end(JSON.stringify(data ? { data, has_more: false } : { error: { message: "no" } }));
  });
  const env = { ANTHROPIC_BASE_URL: api.url, FORMA_OPENAI_URL: api.url, FORMA_OPENROUTER_URL: api.url };
  const server = await startServer({ fromSource: true, env });
  try {
    await page.request.put(`${server.url}/api/settings`, { data: { ai: { provider: "claude-code" } } });
    await openEditor(page, server.url);
    await page.getByRole("button", { name: "AI chat" }).click();
    const dialog = await openSettings(page);
    const model = dialog.locator("#settings-model");
    const provider = async (name: RegExp) => {
      await dialog.getByLabel("Provider").click();
      await page.getByRole("menuitemcheckbox", { name }).click();
    };
    const key = async (value: string) => {
      await dialog.locator("#settings-key").fill(value);
      await dialog.locator("#settings-key").press("Enter");
    };

    await test.step("a key brings the provider's models", async () => {
      await provider(/^Anthropic/);
      await dialog.locator("#settings-key").waitFor();
      check((await model.count()) === 0, "without a key there's nothing to choose from");
      await key("sk-wrong");
      await eventually(() => dialog.getByText("Anthropic doesn't accept this API key.").isVisible(), "a key that doesn't work says so");
      await dialog.screenshot({ path: join(out, "models-wrong-key.png") });
      await key("sk-ant");
      await eventually(async () => (await model.textContent())?.includes("Opus 9.1") === true, "the newest Opus is chosen to begin with");
      await model.click();
      check((await menu(page)).join("|") === "Opus 9.1|Sonnet 9.1|More models|Custom…", "Anthropic's own list, the older ones apart");
      await page.getByRole("menuitemcheckbox", { name: "Sonnet 9.1" }).click();
      await eventually(() => savedIn(server).models.anthropic === "claude-sonnet-9-1", "a model that's paid for is saved exactly");
      const thinking = dialog.locator("#settings-thinking");
      check((await thinking.textContent())?.trim() === "High", "how hard it thinks is under it");
      await thinking.click();
      check((await menu(page)).join("|") === "Low|Medium|High|Extra high|Max", "…with every level the model has");
      await page.getByRole("menuitemcheckbox", { name: "Max" }).click();
      await eventually(() => savedIn(server).efforts.anthropic === "max", "another one is saved");
      await dialog.screenshot({ path: join(out, "models-settings-thinking.png") });
    });

    await test.step("OpenAI: the ones that can design", async () => {
      await provider(/^OpenAI/);
      await key("sk-openai");
      await eventually(async () => (await model.textContent())?.includes("GPT-6.2 Sol") === true, "the newest Sol is chosen to begin with");
      await model.click();
      check(
        (await menu(page)).join("|") === "GPT-6.2 Sol|GPT-6.3 Astra|GPT-6 Luna|More models|Custom…",
        "the newest of each line, and nothing for pictures or embeddings",
      );
      await page.keyboard.press("Escape");
    });

    await test.step("OpenRouter: hundreds, found by typing", async () => {
      await provider(/^OpenRouter/);
      await model.click();
      await eventually(async () => (await page.getByRole("option").count()) === 2, "it suggests the models that work with tools");
      await model.fill("large mis");
      await eventually(async () => (await page.getByRole("option").count()) === 1, "words of the name find it, in any order");
      await dialog.screenshot({ path: join(out, "models-openrouter.png") });
      await page.getByRole("option").click();
      await eventually(() => savedIn(server).models.openrouter === "mistral/large-9", "picking one saves it");
      check(await dialog.isVisible(), "…and Settings stays open");
      await key("sk-router");
      await eventually(() => !!savedIn(server).keys.openrouter, "its key is saved");
    });

    await dialog.getByRole("button", { name: "Close" }).click();
    await page.locator(".chat-model-btn").click();
    const all = await menu(page);
    check(
      ["Sonnet 9.1", "GPT-6.2 Sol"].every((m) => all.includes(m)),
      `the chat's menu has the models of each provider with a key (${all.join("|")})`,
    );
    await page.screenshot({ path: join(out, "models-providers.png") });

    await test.step("OpenAI's model draws, and sees what it drew", async () => {
      await page.getByRole("menuitemcheckbox", { name: "GPT-6.2 Sol" }).click();
      await page.locator(".chat-model-btn", { hasText: "GPT-6.2 Sol" }).click();
      check((await menu(page)).includes("Thinking Medium"), "it thinks as OpenAI's do by themselves");
      await page.getByRole("menuitem", { name: /^Thinking/ }).hover();
      await page.getByRole("menuitemcheckbox", { name: "Low" }).click();
      await eventually(() => savedIn(server).efforts.openai === "low", "until less is chosen");
      check(savedIn(server).efforts.anthropic === "max", "…for OpenAI's only");
      const chat = page.locator(".chat-panel");
      await chat.getByLabel("Message").fill("A card that says hello");
      await chat.getByLabel("Message").press("Enter");
      await eventually(() => chat.getByText("The card is there.").isVisible(), "the reply is in the chat", 30_000);
      check(asked.length === 2 && asked[0].model === "gpt-6.2-sol", "the chosen model was asked, and again with the result");
      check(
        asked.every((a) => a.reasoning?.effort === "low"),
        "…to think as little as chosen",
      );
      const result = asked[1].input.find((i) => i.type === "function_call_output");
      check(!!result?.output?.some((o) => o.image_url?.startsWith("data:image/png;base64,")), "the result has a picture of the frame");
      check((await page.locator(".layer-row", { hasText: "Hello" }).count()) > 0, "the frame is in the design");
      await chat.getByRole("button", { name: /^Thought for/ }).click();
      await eventually(() => chat.getByText("Placing the card").isVisible(), "its thinking can be read");
      await page.screenshot({ path: join(out, "models-openai-reply.png") });
    });
  } finally {
    await server.stop();
    api.close();
  }
});

test("a local model's name can be typed while the list of models comes", async ({ page }) => {
  const api = await listen((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "qwen9:32b" }] }));
  });
  const server = await startServer({ fromSource: true });
  let come = () => {};
  const slow = new Promise<void>((resolve) => {
    come = resolve;
  });
  try {
    await page.request.put(`${server.url}/api/settings`, { data: { ai: { provider: "local", localUrl: `${api.url}/v1` } } });
    await page.route("**/api/models?provider=local*", async (route) => {
      await slow;
      await route.continue();
    });
    await openEditor(page, server.url);
    await page.getByRole("button", { name: "AI chat" }).click();
    const model = page.locator(".chat-setup").getByLabel("Model", { exact: true });
    await model.click();
    await page.keyboard.type("qwen9");
    const listed = page.waitForResponse(/models\?provider=local/);
    come();
    await listed;
    await eventually(async () => (await page.getByRole("option").count()) === 1, "the list opens under what's typed so far");
    await page.keyboard.type(":32b");
    check((await model.inputValue()) === "qwen9:32b", "the rest is typed into the same field");
    await page.keyboard.press("Enter");
    await eventually(() => savedIn(server).models.local === "qwen9:32b", "…and saved");
  } finally {
    come();
    await server.stop();
    api.close();
  }
});
