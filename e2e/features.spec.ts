/**
 * Features in local mode, starting from the smoke card: pages, variables, components, comments +
 * @ai, agent highlight and undo, the built-in chat (against a fake OpenAI-compatible model server),
 * preview and prototype links, code export, container queries, versions, plugins, and MCP
 * resources. Checks read saved files from disk where it matters.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { check, eventually, isError, openEditor, settle, test } from "./support/fixtures";
import { seedSmokeCard } from "./support/seed";

test.use({ viewport: { width: 1440, height: 900 } });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// A fake OpenAI-compatible model: first it calls draw (after a pause, so the chat shows it's
// working), then it answers in Markdown, streamed in pieces that split a bold run and a code fence.
// The key "bad-key" is rejected like a provider would. A message with images gets "Got N images."
// (or, with NOVISION in it, the refusal of a model without vision); a retried one "Trying again.".
const ANSWER = [
  "Done: added a frame.\n\n- one\n- **t",
  "wo**\n\n```html\n<p>Made",
  " in chat</p>\n```\n\n[unsafe link](javascript:alert(1)) and [a safe one](https://example.com)",
];
async function fakeModel(): Promise<{ server: Server; port: number }> {
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    if (req.headers.authorization === "Bearer bad-key") {
      res.writeHead(401, { "content-type": "application/json" });
      return void res.end(JSON.stringify({ error: { message: "Invalid API key" } }));
    }
    // The models it has, for the settings to suggest.
    if (req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      return void res.end(JSON.stringify({ data: [{ id: "fake" }] }));
    }
    const { messages } = JSON.parse(body) as { messages: { role: string; content?: unknown }[] };
    const last = messages[messages.length - 1];
    const parts =
      last.role === "user" && Array.isArray(last.content)
        ? (last.content as { type: string; text?: string; image_url?: { url: string } }[])
        : null;
    if (parts?.some((p) => p.text?.includes("NOVISION"))) {
      res.writeHead(400, { "content-type": "application/json" });
      return void res.end(JSON.stringify({ error: { message: "This model does not support image input." } }));
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (delta: object, finish: string | null = null) =>
      res.write(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\n`);
    if (parts) {
      send(
        { content: `Got ${parts.filter((p) => p.type === "image_url" && p.image_url?.url.startsWith("data:image/")).length} images.` },
        "stop",
      );
    } else if (last.role === "user" && String(last.content).includes("discarded your previous reply")) {
      send({ content: "Trying again." }, "stop");
    } else if (!messages.some((m) => m.role === "tool")) {
      await sleep(600); // part of the fake: a pause before the first token, so the chat shows it's working
      send({ content: "Creating it. " });
      send({ tool_calls: [{ index: 0, id: "call_1", function: { name: "draw", arguments: "" } }] });
      send(
        {
          tool_calls: [
            {
              index: 0,
              function: {
                arguments: JSON.stringify({ html: `<div data-name="Chat frame" style="width: 400px"><p>Made in chat</p></div>` }),
              },
            },
          ],
        },
        "tool_calls",
      );
    } else {
      for (const [i, content] of ANSWER.entries()) {
        send({ content }, i === ANSWER.length - 1 ? "stop" : null);
        await sleep(40); // streamed in pieces
      }
    }
    res.end("data: [DONE]\n\n");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  return { server, port: (server.address() as { port: number }).port };
}

test("pages, variables, components, comments, chat, preview, versions, plugins @browsers", async ({
  server,
  mcp,
  page,
  browser,
  browserName,
  out,
}) => {
  await seedSmokeCard(mcp.raw);
  const base = server.url;
  const dir = server.design;
  const read = (rel: string) => (existsSync(join(dir, rel)) ? readFileSync(join(dir, rel), "utf8") : "");
  const frameFiles = () =>
    readdirSync(join(dir, "frames"))
      .map((f) => read(`frames/${f}`))
      .join("\n");
  const tool = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await mcp.raw(name, args);
    const text = r.content.map((c) => c.text ?? "").join("\n");
    if (r.isError) throw new Error(`${name}: ${text}`);
    return text;
  };
  const idOf = (text: string) => /Drew \d+ frames?: "[^"]*" #(\w+)/.exec(text)![1];
  const fake = await fakeModel();

  try {
    // Reading the clipboard back needs Chromium's permission (the names exist in Chromium only).
    if (browserName === "chromium") await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => isError(m) && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
    await openEditor(page, base);
    const shot = (name: string) => page.screenshot({ path: join(out, `features-${name}.png`) });

    let pages: { id: string; name: string }[] = [];
    let phone = "";
    await test.step("pages", async () => {
      await page.getByRole("button", { name: "Add page" }).click();
      await eventually(() => /"name": "Page 2"/.test(read("forma.json")), "add page saves a second page to forma.json");
      pages = JSON.parse(read("forma.json")).pages;
      const created = await tool("draw", {
        page: pages[1].id,
        html:
          `<div data-name="Phone" style="width: 390px; height: 600px">` +
          `<style>@media (max-width: 500px) { .lead { color: rgb(220, 38, 38); } }</style><p class="lead" data-name="Lead">Responsive</p>` +
          `<button data-name="Next" style="padding: 12px">Next</button></div>`,
      });
      phone = idOf(created);
      await eventually(
        async () => (await page.locator(".layer-row", { hasText: "Phone" }).count()) > 0,
        "frame created by an agent on the current page shows in layers",
      );
      await eventually(
        () => read("forma.json").includes(`"id": "${phone}"`) && read("forma.json").includes(`"page": "${pages[1].id}"`),
        "frame entry records its page",
      );
      await page.locator(".page-btn", { hasText: "Page 1" }).click();
      await settle(page);
      await eventually(
        async () => (await page.locator(".layer-row", { hasText: "Phone" }).count()) === 0,
        "switching pages shows only that page's frames",
      );
      await page.locator(".page-btn", { hasText: "Page 2" }).click();
      await settle(page);
    });

    await test.step("container queries: a 390px frame gets its mobile @media styles", async () => {
      await eventually(
        async () =>
          (await page
            .locator(".frame-host")
            .locator('[data-name="Lead"]')
            .evaluate((el) => getComputedStyle(el).color)) === "rgb(220, 38, 38)",
        "@media (max-width) applies by frame width on the canvas",
      );
    });

    await test.step("variables", async () => {
      await page.getByRole("tab", { name: "Variables" }).click();
      const primary = page.locator(".token-row", { has: page.locator('input[value="primary"]') }).locator(".color-field input");
      await primary.fill("#e11d48");
      await primary.press("Enter");
      await eventually(() => /--color-primary: #e11d48;/.test(read("tokens.css")), "editing a variable writes tokens.css");
      await page
        .locator(".token-group", { hasText: "Spacing" })
        .getByRole("button", { name: /Add spacing/ })
        .click();
      await page.getByLabel("New variable name").fill("--space-12");
      await page.getByLabel("New variable value").fill("48px");
      await page.getByRole("button", { name: "Add", exact: true }).click();
      await eventually(() => /--space-12: 48px;/.test(read("tokens.css")), "adding a variable writes it into :root");
      await shot("variables");
    });

    let nextId = "";
    await test.step("components", async () => {
      await page.getByRole("tab", { name: "Layers" }).click();
      await page.locator(".layer-name", { hasText: "Next" }).first().click();
      await page.getByRole("button", { name: "Create component" }).click();
      await eventually(() => /data-component/.test(frameFiles()), "Create component marks the layer as a main");
      await page.getByRole("button", { name: "Insert instance" }).click();
      await eventually(() => /data-instance=/.test(frameFiles()), "Insert instance adds an instance");
      nextId = /<button data-id="(\w+)"[^>]*data-component/.exec(frameFiles())![1];
      // done: true ends this task, so the next change is its own Undo AI step (a task's calls are one step).
      await tool("edit", { changes: [{ id: nextId, style: { background: "rgb(37, 99, 235)" } }], done: true });
      await eventually(
        () => (frameFiles().match(/background: rgb\(37, 99, 235\)/g) ?? []).length >= 2,
        "changing the main updates its instance",
      );
      await eventually(async () => (await page.locator(".layer-row.is-instance").count()) > 0, "instances are marked in the layers panel");
    });

    await test.step("agent highlight + undo AI", async () => {
      await tool("edit", { context: "Round the Next button", changes: [{ id: nextId, style: { "border-radius": "999px" } }], done: true });
      await eventually(async () => (await page.locator(".agent-box").count()) > 0, "agent edits are highlighted on the canvas");
      const mainLine = () =>
        frameFiles()
          .split("\n")
          .find((l) => l.includes(`data-id="${nextId}"`)) ?? "";
      await eventually(() => /border-radius: 999px/.test(mainLine()), "agent change saved");
      await settle(page);
      const undoAi = page.getByRole("button", { name: /Undo AI/ });
      // The button's title names the latest task once the editor has it.
      let undoTitle: string | null = null;
      await eventually(async () => {
        undoTitle = await undoAi.evaluate((el) => el.getAttribute("title") ?? el.getAttribute("data-tip"));
        return /Round the Next button/.test(undoTitle ?? "");
      }, "the Undo AI button names the agent's last task");
      await undoAi.click();
      await eventually(() => !/border-radius: 999px/.test(mainLine()), `Undo AI reverts the agent's last change (${undoTitle})`);
      check(
        /Round the Next button/.test(undoTitle ?? "") &&
          /background: rgb\(37, 99, 235\)/.test(mainLine()) &&
          /data-name="Lead"/.test(frameFiles()),
        "…and only that task: earlier agent work stays",
      );
    });

    await test.step("comments + @ai", async () => {
      await page.keyboard.press("c");
      const lead = await page.locator(".frame-host").locator('[data-name="Lead"]').boundingBox();
      await page.mouse.click(lead!.x + 10, lead!.y + 5);
      await page.keyboard.type("@ai make this bigger");
      await page.keyboard.press("Enter");
      await eventually(() => /@ai make this bigger/.test(read("comments.json")), "posting a comment saves comments.json");
      const toast = page.locator(".toast");
      // @ai asks the built-in chat: it opens with the comment as its next message (here after setup, which
      // this design hasn't done yet), and that can be called off.
      const chatPanel = page.locator(".chat-panel");
      const queued = chatPanel.locator(".chat-msg.is-notice", { hasText: "Connect a model below and this will be sent" });
      await eventually(
        async () => /will be sent: “make this bigger”/.test((await queued.textContent()) ?? ""),
        "posting an @ai comment hands it to the chat, which sends it once it's set up",
      );
      await queued.getByRole("button", { name: "Don't send" }).click();
      await eventually(async () => (await queued.count()) === 0, "…unless you say not to");
      await chatPanel.getByRole("button", { name: "Close chat" }).click();
      // The chat opened beside the comments, not in their place: still commenting.
      await page.getByRole("complementary", { name: "Comments" }).waitFor();
      const unreadPins = page.locator(".comment-pin.is-unread");
      const unreadItems = page.locator(".comment-list > li.is-unread");
      check((await unreadPins.count()) === 0 && (await unreadItems.count()) === 0, "your own comment doesn't count as unread");
      await page.locator(".comment-pin.is-open").click(); // close the thread, so the agent's reply arrives unseen
      await settle(page);
      const pending = await tool("comments");
      check(/@ai make this bigger/.test(pending), "agents see open @ai comments");
      const commentId = /comment #(\w+)/.exec(pending)![1];
      await tool("reply", { id: commentId, text: "Made it 24px.", resolve: true });
      await eventually(() => /"resolved": true/.test(read("comments.json")), "agent reply resolves the thread");
      check((await tool("comments")).includes("No open @ai comments"), "resolved threads leave the @ai queue");
      await eventually(
        async () =>
          /replied: Made it 24px\./.test((await toast.textContent()) ?? "") &&
          (await toast.getByRole("button", { name: "View" }).count()) === 1,
        "an agent's reply to your @ai comment shows a toast with View",
      );
      await eventually(
        async () => (await unreadPins.count()) === 1 && /, unread/.test((await unreadPins.getAttribute("aria-label")) ?? ""),
        "the answered thread's pin shows an unread dot (and says so in its label)",
      );
      await eventually(
        async () => (await unreadItems.count()) === 1 && (await page.locator(".comments-unread", { hasText: "1 unread" }).count()) === 1,
        "the comments list marks the thread unread",
      );
      // Fake the tab going to the background and back (a string, so no bundler helper ends up in the page).
      const setHidden = (hidden: boolean) =>
        page.evaluate<string>(`(() => {
  Object.defineProperty(document, "hidden", { configurable: true, value: ${hidden} });
  document.dispatchEvent(new Event("visibilitychange"));
  return document.title;
})()`);
      const titles = [await setHidden(true), await setHidden(false)];
      check(
        /^\(1\) /.test(titles[0]) && !/^\(\d+\)/.test(titles[1]),
        `a hidden tab's title shows the unread count, then restores (${titles.join(" → ")})`,
      );
      await shot("comments-unread");
      await toast.getByRole("button", { name: "View" }).click();
      await eventually(
        async () => (await page.locator(".comment-popover", { hasText: "Made it 24px." }).count()) === 1,
        "View opens the thread",
      );
      await eventually(
        async () =>
          (await unreadPins.count()) === 0 && (await unreadItems.count()) === 0 && (await page.locator(".comments-unread").count()) === 0,
        "opening the thread clears unread",
      );
      await page.locator(".comment-popover").getByRole("button", { name: "Reopen" }).click();
      await page.locator(".comment-popover").getByLabel("Reply").fill("Thanks!");
      await page.locator(".comment-popover").getByLabel("Reply").press("Enter");
      await eventually(() => /Thanks!/.test(read("comments.json")), "your reply saves");
      await page.locator(".comment-pin.is-open").click();
      await settle(page);
      check((await unreadPins.count()) === 0 && (await unreadItems.count()) === 0, "your own reply never makes the thread unread");

      const viewer = await browser.newPage();
      try {
        await openEditor(viewer, base);
        await viewer.keyboard.press("c");
        await viewer.locator(".comment-list, .comments-empty, .comment-pin").first().waitFor();
        await settle(viewer);
        check(
          (await viewer.locator(".comments-unread, .comment-pin.is-unread, .comment-list > li.is-unread").count()) === 0 &&
            (await viewer.locator(".toast").count()) === 0,
          "a first-time viewer starts with nothing unread and no toasts",
        );
      } finally {
        await viewer.close();
      }
      await page.locator(".comment-pin").first().click();
      await page.locator(".comment-popover").getByRole("button", { name: "Resolve" }).click();
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Close comments" }).click();
    });

    await test.step("dialogs keep focus while typing", async () => {
      await page.getByRole("button", { name: /main menu/i }).click();
      await page.getByRole("menuitem", { name: /Settings/ }).click();
      await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Figma import" }).click();
      const token = page.getByLabel(/Access token/);
      await token.click();
      await page.keyboard.type("figd_test");
      check((await token.inputValue()) === "figd_test", "typing in a dialog field keeps focus there");
      await token.fill(""); // an empty secret field saves nothing when it loses focus
      await page.getByRole("button", { name: "Close" }).click();
    });

    const chat = page.locator(".chat-panel");
    await test.step("built-in chat (fake model)", async () => {
      // Setup: with no key for the chosen provider, the panel asks for one instead of showing the composer.
      const aiKeys = ((await (await page.request.get(`${base}/api/settings`)).json()) as { ai: { keys: Record<string, boolean> } }).ai.keys;
      check(!aiKeys.openai, "no OpenAI key saved yet (run the server with a scratch FORMA_CONFIG_DIR)");
      await page.request.put(`${base}/api/settings`, { data: { ai: { provider: "openai" } } });
      await page.getByRole("button", { name: "AI chat" }).click();
      // The panel loads the settings first (and asks whether Claude Code is set up, which runs the fake `claude`).
      await chat.locator(".chat-setup, .chat-input").first().waitFor();
      await eventually(
        async () => (await chat.locator(".chat-setup").count()) === 1 && (await chat.getByLabel("Message").count()) === 0,
        "with no API key the chat shows a setup card instead of the composer",
      );
      await shot("chat-setup");
      await chat.getByLabel("API key", { exact: true }).fill("sk-e2e-test");
      await chat.getByRole("button", { name: "Save" }).click();
      await eventually(
        async () => (await chat.locator(".chat-setup").count()) === 0 && (await chat.getByLabel("Message").count()) === 1,
        "saving a key in the setup card switches to the chat",
      );
      check(
        ((await (await page.request.get(`${base}/api/settings`)).json()) as { ai: { keys: Record<string, boolean> } }).ai.keys.openai ===
          true,
        "the setup card saves the key on the server",
      );
      await eventually(
        async () => (await chat.locator(".chat-model-btn").textContent())?.includes("Default model") === true,
        "the model button says it's the default one (OpenAI can't be asked for its models here)",
      );
      // Switch to the fake local model in Settings (each change saves itself): the header follows.
      // Settings › AI, from the model menu (the chat has no settings button of its own).
      await chat.locator(".chat-model-btn").click();
      await page.getByRole("menuitem", { name: /^Providers and keys/ }).click();
      const dialog = page.locator(".dialog");
      await dialog.getByLabel("Provider").click();
      await page.getByRole("menuitemcheckbox", { name: /^Local model/ }).click();
      await dialog.getByLabel(/Server URL/).waitFor(); // the local provider is saved: its fields show
      await dialog.getByLabel(/Server URL/).fill(`http://127.0.0.1:${fake.port}/v1`);
      await dialog.getByLabel(/Server URL/).press("Enter");
      await dialog.getByLabel("Model", { exact: true }).fill("fake");
      await dialog.getByLabel("Model", { exact: true }).press("Enter");
      await eventually(async () => {
        const saved = (await (await page.request.get(`${base}/api/settings`)).json()) as {
          ai: { provider: string; models: Record<string, string>; localUrl: string };
        };
        return (
          saved.ai.provider === "local" && saved.ai.models.local === "fake" && saved.ai.localUrl === `http://127.0.0.1:${fake.port}/v1`
        );
      }, "Settings saves each change on the server");
      await dialog.getByRole("button", { name: "Close" }).click();
      await eventually(
        async () => (await chat.locator(".chat-model-btn").textContent())?.includes("fake") === true,
        "the header follows a model change saved in Settings",
      );

      await chat.getByLabel("Message").fill("Make a frame");
      await chat.getByLabel("Message").press("Enter");
      await eventually(
        async () => (await chat.locator(".chat-working").count()) === 1,
        "the chat shows it's working before the first token",
        2000,
      );
      await eventually(
        async () => (await page.locator(".chat-msg.is-assistant", { hasText: "Done: added a frame." }).count()) > 0,
        "chat streams the model's answer",
        8000,
      );
      await eventually(() => /Made in chat/.test(frameFiles()), "chat tool call created a frame");
      await eventually(
        async () => (await page.locator(".chat-tool.is-ok", { hasText: "Drew Chat frame" }).count()) > 0,
        "tool calls show in the transcript, in plain words",
      );
      await eventually(
        async () =>
          (await chat.locator(".chat-changes").last().getByRole("button", { name: "Undo" }).count()) === 1 &&
          (await page.locator(".agent-undo").count()) === 0,
        "the whole chat turn is one AI undo step, offered under the reply (not twice)",
      );
    });

    await test.step("Markdown replies", async () => {
      const reply = chat.locator(".chat-msg.is-assistant").last();
      await eventually(
        async () =>
          (await reply.locator(".md ul > li").count()) === 2 && (await reply.locator(".md li strong", { hasText: "two" }).count()) === 1,
        "replies render Markdown lists and bold text",
      );
      check(
        (await reply.locator(".md-code pre code").textContent()) === "<p>Made in chat</p>",
        "replies render fenced code blocks as code, not HTML",
      );
      await reply.getByRole("button", { name: "Copy code" }).click();
      // Reading the clipboard back needs Chromium's permission.
      if (browserName === "chromium")
        await eventually(
          async () => (await page.evaluate(() => navigator.clipboard.readText())) === "<p>Made in chat</p>",
          "code blocks have a copy button",
        );
      check(
        (await chat.locator('a[href^="javascript" i]').count()) === 0 && (await reply.getByText("unsafe link").count()) === 1,
        "a javascript: link renders as plain text, not a link",
      );
      const safe = reply.locator('a[href="https://example.com/"]');
      check(
        (await safe.getAttribute("target")) === "_blank" && (await safe.getAttribute("rel")) === "noopener noreferrer",
        "safe links open in a new tab without an opener",
      );
      check((await chat.getByRole("button", { name: "Copy reply" }).count()) > 0, "replies can be copied");
      await shot("chat");
      await page.emulateMedia({ colorScheme: "dark" });
      await shot("chat-dark");
      await page.emulateMedia({ colorScheme: "light" });
    });

    await test.step("a rejected key, then fixed in place", async () => {
      // The error says so and the key can be fixed in place, then the message retried.
      await page.request.put(`${base}/api/settings`, { data: { ai: { keys: { local: "bad-key" } } } });
      await chat.getByLabel("Message").fill("And again");
      await chat.getByLabel("Message").press("Enter");
      await eventually(
        async () => (await chat.locator(".chat-msg.is-error", { hasText: "Invalid API key" }).count()) === 1,
        "a rejected key shows a clear error",
      );
      await shot("chat-auth-error");
      await chat.getByRole("button", { name: "Update key" }).click();
      await chat.getByLabel("API key", { exact: true }).fill("good-key");
      await chat.getByRole("button", { name: "Save" }).click();
      await eventually(async () => (await chat.locator(".chat-setup").count()) === 0, "the key can be fixed right in the chat");
      await chat.getByRole("button", { name: "Try again" }).click();
      await eventually(
        async () =>
          (await chat.locator(".chat-msg.is-error").count()) === 0 &&
          (await chat.locator(".chat-msg.is-assistant", { hasText: "Done: added a frame." }).count()) === 2,
        "trying again after the fix gets an answer",
        8000,
      );
      await page.request.put(`${base}/api/settings`, { data: { ai: { keys: { local: "" } } } });
    });

    await test.step("images in the chat", async () => {
      // Images go to OpenAI-compatible models as image_url parts; a model without vision says so plainly.
      const tinyPng = {
        name: "dot.png",
        mimeType: "image/png",
        buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"),
      };
      await chat.locator(".chat-input input[type=file]").setInputFiles([tinyPng, { ...tinyPng, name: "dot2.png" }]);
      await eventually(async () => (await chat.locator(".chat-attachment").count()) === 2, "images attach to the message box");
      await chat.getByLabel("Message").fill("What do you see");
      await chat.getByLabel("Message").press("Enter");
      await eventually(
        async () => (await chat.locator(".chat-msg.is-assistant").last().textContent())?.includes("Got 2 images.") === true,
        "the model gets the images as image_url parts",
      );
      await eventually(async () => (await chat.getByRole("button", { name: "Stop" }).count()) === 0, "the turn ends");
      await chat.locator(".chat-input input[type=file]").setInputFiles([tinyPng]);
      await eventually(async () => (await chat.locator(".chat-attachment").count()) === 1, "another image attaches");
      await chat.getByLabel("Message").fill("NOVISION look");
      await chat.getByLabel("Message").press("Enter");
      await eventually(
        async () => /can't read images/.test((await chat.locator(".chat-msg.is-error").last().textContent()) ?? ""),
        "a model without vision says it can't read images",
      );
      await chat.getByRole("button", { name: "Send without images" }).click();
      await eventually(
        async () =>
          (await chat.locator(".chat-msg.is-error").count()) === 0 &&
          (await chat.locator(".chat-msg.is-user").last().locator("img").count()) === 0 &&
          (await chat.locator(".chat-msg.is-assistant").last().textContent())?.includes("Done: added a frame.") === true,
        "…and the message can go without them",
        8000,
      );
    });

    await test.step("try again, new chat, history", async () => {
      // Try again on the latest reply: the same message again, flagged as a retry, replacing the reply.
      await eventually(async () => (await chat.getByRole("button", { name: "Stop" }).count()) === 0, "the turn ends");
      const replies = await chat.locator(".chat-msg.is-assistant").count();
      await chat.getByRole("button", { name: "Try again" }).click();
      await eventually(
        async () =>
          (await chat.locator(".chat-msg.is-assistant").last().textContent())?.includes("Trying again.") === true &&
          (await chat.locator(".chat-msg.is-assistant").count()) === replies,
        "“Try again” asks again and replaces the reply",
      );
      await eventually(async () => (await chat.getByRole("button", { name: "Stop" }).count()) === 0, "the turn ends");
      // New chat keeps this conversation in History.
      await chat.getByRole("button", { name: "New chat" }).click();
      await chat.getByRole("button", { name: "Chat history" }).click();
      await eventually(
        async () =>
          (await page.locator(".chat-history-row").count()) === 1 &&
          /^Make a frame/.test((await page.locator(".chat-history-row").first().textContent()) ?? ""),
        "New chat keeps the previous conversation in History",
      );
      await page
        .locator(".chat-history-row")
        .first()
        .getByRole("button", { name: /^Make a frame/ })
        .click();
      await eventually(
        async () => (await chat.locator(".chat-msg.is-user").first().textContent())?.includes("Make a frame") === true,
        "…and it opens again",
      );
      await page.getByRole("button", { name: "Close chat" }).click();
    });

    let doneId = "";
    await test.step("prototype + preview", async () => {
      await tool("draw", {
        page: pages[1].id,
        html: `<div data-name="Done screen" style="width: 390px; height: 600px"><h1 data-name="Thanks">Thanks!</h1></div>`,
      });
      doneId = /frame "Done screen" #(\w+)/.exec(await tool("outline"))![1];
      const nextLayer = /button "Next" #(\w+)(?: \d+×\d+)? component/.exec(await tool("outline", { id: phone }))![1];
      await tool("edit", { changes: [{ id: nextLayer, link: { to: doneId, transition: "dissolve" } }] });
      await settle(page);
      await page.locator(".layer-name", { hasText: "Phone" }).first().click();
      await page.getByRole("tab", { name: "Prototype" }).click();
      await eventually(async () => (await page.locator(".link-arrows path").count()) > 0, "prototype links draw arrows on the canvas");
      await page.getByRole("button", { name: /Preview “Phone”/ }).click();
      const frame = page.frameLocator(".preview-device iframe");
      await eventually(async () => (await frame.locator("text=Responsive").count()) > 0, "preview renders the frame in an iframe");
      check((await frame.locator("script, [onclick], [href^='javascript' i]").count()) === 0, "the preview page carries no script");
      await eventually(
        () => frame.locator(".lead").evaluate((el) => getComputedStyle(el).color === "rgb(220, 38, 38)"),
        "real @media applies in the preview at 390px",
      );
      await page.getByRole("radio", { name: "Desktop" }).click();
      await eventually(
        async () => (await frame.locator(".lead").evaluate((el) => getComputedStyle(el).color)) !== "rgb(220, 38, 38)",
        "switching to desktop width drops the mobile styles",
      );
      await shot("preview");
      await frame.locator("button", { hasText: "Next" }).last().click(); // the instance (it inherited the link) sits on top
      await eventually(
        async () => (await page.frameLocator(".preview-device iframe").locator("text=Thanks!").count()) > 0,
        "clicking a linked layer navigates to its frame",
      );
      await page.getByRole("button", { name: "Close preview" }).click();
    });

    await test.step("links inside canvas frames don't navigate the editor", async () => {
      await tool("draw", { parent: phone, html: `<a data-name="Ext" href="https://example.com/">External</a>` });
      await settle(page);
      // Earlier steps (a comment's "View", the chat) leave the camera anywhere: fit the page first.
      await page.locator(".viewport").click({ position: { x: 8, y: 8 } });
      await page.keyboard.press("Shift+1");
      await settle(page);
      // Its left edge: the instance placed beside the main earlier may cover the rest of it.
      await page
        .locator(".frame-host")
        .getByText("External")
        .click({ position: { x: 2, y: 3 } });
      await settle(page);
      check(page.url().startsWith(base), "clicking a link inside a frame doesn't leave the editor");
    });

    await test.step("code export and MCP resources", async () => {
      await page.locator(".frame-label", { hasText: "Phone" }).click();
      await page.getByRole("tab", { name: "Code" }).click();
      await eventually(
        async () => /class="lead"/.test((await page.locator(".code-block pre").first().textContent()) ?? ""),
        "Code tab shows clean HTML",
      );
      check(!/data-id/.test((await page.locator(".code-block pre").first().textContent()) ?? ""), "exported code has no editor ids");
      const exported = await tool("export_code", { id: phone, mode: "inline" });
      check(/<p class="lead">Responsive<\/p>/.test(exported), "export_code gives agents the same clean code");
      const resources = await mcp.client.listResources();
      check(
        resources.resources.some((r) => r.uri === `forma://frames/${phone}.html`),
        "frames are listed as MCP resources",
      );
      const res = await mcp.client.readResource({ uri: `forma://frames/${phone}.html` });
      check(/<!doctype html>/.test(String((res.contents[0] as { text?: string }).text)), "a frame resource is a standalone HTML page");
    });

    await test.step("versions", async () => {
      await page.getByRole("button", { name: /main menu/i }).click();
      await page.getByRole("menuitem", { name: /Version history/ }).click();
      await page.getByLabel("Version name").fill("Checkpoint");
      await page.getByRole("button", { name: "Save version" }).click();
      await eventually(
        async () => (await page.locator(".version-list li", { hasText: "Checkpoint" }).count()) > 0,
        "saving a named version lists it",
      );
      await tool("remove", { ids: [doneId] });
      await eventually(() => !/Thanks!/.test(frameFiles()), "frame deleted after the version");
      await page.locator(".version-list li", { hasText: "Checkpoint" }).getByRole("button", { name: "Restore" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Restore" }).click();
      await eventually(() => /Thanks!/.test(frameFiles()), "restoring the version brings the frame back");
      await page.getByRole("dialog", { name: "Version history" }).getByRole("button", { name: "Close" }).click();
    });

    await test.step("plugins", async () => {
      await page.locator(".page-btn", { hasText: "Page 2" }).click();
      await page.getByRole("tab", { name: "Layers" }).click();
      await page.locator(".layer-name", { hasText: "Lead" }).first().click();
      await page.getByRole("button", { name: /main menu/i }).click();
      await page.getByRole("menuitem", { name: "Plugins" }).click();
      await page.getByRole("menuitem", { name: "Placeholder content" }).click();
      const plugin = page.frameLocator(".plugin-panel iframe");
      await plugin.getByRole("button", { name: "Price" }).click();
      await eventually(
        () => /class="lead"[^>]*>\$\d+\.\d\d</.test(frameFiles()),
        "a plugin edits the selected layer through the plugin API",
      );
      check(
        await page.locator(".plugin-panel iframe").evaluate((el) => el.getAttribute("sandbox") === "allow-scripts allow-forms"),
        "plugins run sandboxed",
      );
      await page.locator(".viewport").click({ position: { x: 8, y: 8 } }); // keyboard focus back from the plugin frame to the editor
      await page.keyboard.press("Control+z");
      await eventually(() => /Responsive/.test(frameFiles()), "plugin edits are undoable like your own");
      await page.getByRole("button", { name: "Close plugin" }).click();
      await shot("final");
    });

    check(errors.length === 0, `no console errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
  } finally {
    fake.server.closeAllConnections();
    fake.server.close();
  }
});
