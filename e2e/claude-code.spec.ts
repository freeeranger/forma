/**
 * The "Claude Code" chat provider end to end, on the fake `claude` CLI (e2e/fixtures/fake-claude.mjs;
 * never the real one). Starts its own local servers, from source, on fresh designs.
 * Checks: detection and the one-click setup card, a streamed turn whose MCP edits count as the
 * chat turn (one "Undo AI" step), steps and changes in plain words, follow-up suggestions,
 * "Try again" (undoes the turn first), --resume across turns, a turn scoped to the selection, attached images
 * (stream-json input), past chats, full access (Claude Code's own tools, asking in the chat first), steering
 * a reply under way and queueing for after it, and the signed-out and usage-limit errors.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { BrowserContext } from "@playwright/test";
import { check, eventually, settle, test } from "./support/fixtures";
import { linkTo } from "./support/link";
import { startServer, type DesignServer } from "./support/server";

const frames = (dir: string) =>
  existsSync(join(dir, "frames"))
    ? readdirSync(join(dir, "frames"))
        .map((f) => readFileSync(join(dir, "frames", f), "utf8"))
        .join("\n")
    : "";

/** The old suite's waits were 8 seconds: the fake CLI is a node process per turn. */
const soon = (pred: () => unknown | Promise<unknown>, what: string, ms = 8000) => eventually(pred, what, ms);

/** Wait for a condition without checking it (a check follows). */
async function until(pred: () => unknown | Promise<unknown>, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    if (await Promise.resolve(pred()).catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
}

test("the built-in chat on Claude Code", async ({ browser, out }, testInfo) => {
  const servers: DesignServer[] = [];
  const contexts: BrowserContext[] = [];
  const errors: string[] = [];
  const open = async (url: string) => {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 } });
    contexts.push(ctx);
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(url);
    await page.waitForSelector(".status.is-on");
    await page.getByRole("button", { name: "AI chat" }).click();
    return page;
  };

  try {
    // ---------- signed in: setup, a turn, undo, resume ----------
    const a = await startServer({ fromSource: true });
    servers.push(a);
    const page = await open(a.url);
    const chat = page.locator(".chat-panel");
    const setup = chat.locator(".chat-setup");

    await test.step("the setup card", async () => {
      await soon(async () => (await setup.count()) === 1, "with nothing set up, the chat shows the setup card");
      await soon(
        async () => /signed in with your Claude plan/.test((await setup.textContent()) ?? ""),
        "the card says Claude Code was found and is signed in",
      );
      check(
        (await setup.getByRole("button", { name: "Use Claude Code" }).count()) === 1 &&
          (await setup.getByLabel("Provider").count()) === 0 &&
          (await setup.getByLabel(/API key/).count()) === 0,
        "Claude Code ready: one button, no form",
      );
      await soon(
        () => page.evaluate(() => document.activeElement?.textContent?.includes("Use Claude Code") === true),
        "…which has the focus",
      );
      await setup.screenshot({ path: join(out, "claude-code-setup.png") });
      await setup.getByRole("button", { name: "Other providers…" }).click();
      check(
        /Anthropic/.test((await setup.getByLabel("Provider").textContent()) ?? "") && (await setup.getByLabel(/API key/).count()) === 1,
        "“Other providers…” shows the provider, key and model form",
      );
      await page.reload();
      await page.waitForSelector(".status.is-on");
      await page.getByRole("button", { name: "AI chat" }).click();
      await soon(
        async () => (await setup.getByRole("button", { name: "Use Claude Code" }).count()) === 1,
        "after a reload the one-click card is back",
      );
      await setup.getByRole("button", { name: "Use Claude Code" }).click();
      await soon(async () => (await chat.getByLabel("Message").count()) === 1, "saving switches to the chat");
      await soon(
        async () => (await chat.locator(".chat-model-name").textContent()) === "Opus 9.1",
        "the model button shows its default model",
      );
      const settingsFile = join(a.config, "settings.json");
      await until(() => existsSync(settingsFile));
      check(JSON.parse(readFileSync(settingsFile, "utf8")).ai.keys["claude-code"] === undefined, "no key is stored for Claude Code");
    });

    const prompt = "Make a frame";
    const undo = page.locator(".agent-undo button").first();
    const named = () => frames(a.design).split('data-name="Claude Code frame"').length - 1;
    const idle = () =>
      soon(
        async () => (await chat.getByRole("button", { name: "Stop" }).count()) === 0 && (await chat.getByLabel("Message").isEnabled()),
        "the turn finishes",
      );
    const lastReply = () => chat.locator(".chat-msg.is-assistant").last();
    /** The chats as the server keeps them, in the config folder. */
    const transcripts = () =>
      readdirSync(join(a.config, "chats"), { recursive: true, encoding: "utf8" })
        .filter((f) => f.endsWith(".json") && !f.endsWith(".model.json"))
        .map((f) => readFileSync(join(a.config, "chats", f), "utf8"));

    await test.step("a turn from the empty canvas", async () => {
      // Start from the empty canvas: its prompt goes to the chat.
      await chat.getByRole("button", { name: "Close chat" }).click();
      await page.getByLabel("Describe a design").fill(prompt);
      await page.getByLabel("Describe a design").press("Enter");
      await soon(
        async () => (await chat.locator(".chat-msg.is-user", { hasText: prompt }).count()) === 1,
        "the empty canvas prompt opens the chat and sends it",
      );
      check((await page.getByLabel("Describe a design").count()) === 0, "…and the prompt box goes away");
      await soon(() => /data-name="Claude Code frame"/.test(frames(a.design)), "Claude Code's MCP call created the frame");
      await soon(
        async () =>
          ((await chat.locator(".chat-msg.is-assistant").last().textContent())?.trim().length ?? 0) > 0 &&
          (await chat.getByRole("button", { name: "Stop" }).count()) === 0,
        "the reply streams in and the turn ends",
      );
      check((await chat.locator(".chat-msg.is-assistant strong", { hasText: "frame" }).count()) === 1, "reply text renders as Markdown");
      check(
        (await chat.locator(".chat-tool-title", { hasText: "Drew Claude Code frame" }).count()) > 0,
        "the step says what it drew, in plain words",
      );
      await soon(
        async () => (await chat.locator(".chat-changes-text").last().textContent()) === "Made Claude Code frame",
        "under the reply: what the turn made, by name",
      );
      check(
        (await chat.locator(".chat-changes").last().getByRole("button", { name: "Show" }).count()) === 1 &&
          (await chat.locator(".chat-changes").last().getByRole("button", { name: "Undo" }).count()) === 1,
        "…with Show and Undo",
      );
      await until(async () => (await chat.locator(".chat-followups .chat-suggestion").count()) === 3);
      const chips = await chat.locator(".chat-followups .chat-suggestion").allTextContents();
      check(
        chips.length === 3 &&
          chips.includes("Try 3 variations") &&
          chips.includes("Make a desktop version") &&
          chips.includes("Make a dark version"),
        `follow-ups suit a new 400px frame (${chips.join(", ")})`,
      );
      check((await chat.getByRole("button", { name: "Try again" }).count()) === 1, "the latest reply can be tried again");
      check(
        (await page.locator(".agent-undo").count()) === 0,
        "with the chat open, its reply is the one place to undo it (no second AI undo on the canvas)",
      );
      await chat.getByRole("button", { name: "Close chat" }).click();
      await soon(
        async () => /^Undo Chat: /.test((await undo.evaluate((el) => el.getAttribute("title") ?? el.getAttribute("data-tip"))) ?? ""),
        "with it closed, the canvas offers it, as the chat turn (“Undo Chat: …”), not as a separate agent",
      );
      await page.getByRole("button", { name: "AI chat" }).click();
      await page.screenshot({ path: join(out, "claude-code-chat.png") });
    });

    await test.step("try again, and a follow-up", async () => {
      // Try again: the turn's frame is undone first, then the same message goes again.
      await chat.getByRole("button", { name: "Try again" }).click();
      await soon(
        async () => /Trying again/.test((await lastReply().textContent()) ?? ""),
        "“Try again” sends the same message again, saying it's a retry",
      );
      await idle();
      await soon(
        () => named() === 1 && /Resumed: yes/.test(frames(a.design)),
        "…after undoing the first attempt's frame (one frame, not two), in the same session (--resume)",
      );
      check(
        (await chat.locator(".chat-msg.is-user").count()) === 1 && (await chat.locator(".chat-msg.is-assistant").count()) === 1,
        "…replacing the reply rather than adding a turn",
      );

      // A follow-up chip sends its full prompt.
      await chat.locator(".chat-followups").getByRole("button", { name: "Try 3 variations" }).click();
      await soon(
        async () =>
          (await chat.locator(".chat-msg.is-user").last().textContent())?.includes(
            "Make 3 distinct variations of Claude Code frame side by side so I can pick one",
          ) === true,
        "the variations chip sends “Make 3 distinct variations of <name> side by side…”",
      );
      await idle();
      await soon(() => named() === 2, "…and the turn runs");
    });

    const png = (w: number, h: number) =>
      page
        .evaluate(
          async ([w, h]) => {
            const c = document.createElement("canvas");
            c.width = w;
            c.height = h;
            const g = c.getContext("2d")!;
            g.fillStyle = "#7c3aed";
            g.fillRect(0, 0, w, h);
            g.fillStyle = "#fbbf24";
            g.fillRect(w / 4, h / 4, w / 2, h / 2);
            return c.toDataURL("image/png").split(",")[1];
          },
          [w, h] as const,
        )
        .then((b64) => Buffer.from(b64, "base64"));
    const picker = chat.locator(".chat-input input[type=file]");

    await test.step("images", async () => {
      // Picked with the button, checked, shown as removable thumbnails, sent to Claude Code.
      await picker.setInputFiles([
        { name: "big.png", mimeType: "image/png", buffer: await png(3200, 2000) },
        { name: "small.png", mimeType: "image/png", buffer: await png(300, 200) },
        { name: "anim.gif", mimeType: "image/gif", buffer: Buffer.from("GIF89a") },
      ]);
      await soon(async () => (await chat.locator(".chat-attachment").count()) === 2, "two images attach as thumbnails");
      check(
        /anim\.gif.*PNG, JPEG or WebP/.test((await chat.locator(".chat-attach-error").textContent()) ?? ""),
        "a GIF is refused with a clear message",
      );
      await chat.getByRole("button", { name: "Remove image 2" }).click();
      await soon(async () => (await chat.locator(".chat-attachment").count()) === 1, "a thumbnail can be removed");
      await picker.setInputFiles([{ name: "small.png", mimeType: "image/png", buffer: await png(300, 200) }]);
      await soon(async () => (await chat.locator(".chat-attachment").count()) === 2, "…and added again");
      await chat.locator(".chat-input").screenshot({ path: join(out, "claude-code-composer-images.png") });
      // Paste works too (up to four per message).
      await chat.getByLabel("Message").focus();
      await page.evaluate(async () => {
        const c = Object.assign(document.createElement("canvas"), { width: 40, height: 30 });
        c.getContext("2d")!.fillRect(0, 0, 20, 15);
        const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), "image/png"));
        const data = new DataTransfer();
        for (let i = 0; i < 3; i++) data.items.add(new File([blob], `pasted-${i}.png`, { type: "image/png" }));
        document
          .querySelector<HTMLTextAreaElement>(".chat-input textarea")!
          .dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
      });
      await soon(async () => (await chat.locator(".chat-attachment").count()) === 4, "pasting images attaches them, up to four");
      check(/Up to 4 images/.test((await chat.locator(".chat-attach-error").textContent()) ?? ""), "…and says so past four");
      await chat.getByRole("button", { name: "Remove image 4" }).click();
      await chat.getByRole("button", { name: "Remove image 3" }).click();
      await chat.getByLabel("Message").fill("Use these as reference");
      await chat.getByLabel("Message").press("Enter");
      await soon(
        async () => /Got 2 images/.test((await lastReply().textContent()) ?? ""),
        "Claude Code gets both images (stream-json image blocks)",
      );
      check(
        (await chat.locator(".chat-msg.is-user").last().locator("img").count()) === 2 &&
          (await chat.locator(".chat-attachment").count()) === 0,
        "the message shows its images as thumbnails; the composer is empty again",
      );
      await idle();
      const [transcript] = transcripts();
      check(
        transcript?.includes("data:image/webp") && transcript.length < 60_000,
        `only small thumbnails are kept in the transcript (${transcript?.length} characters stored)`,
      );
      check(
        !frames(a.design).includes("data:image") && !existsSync(join(a.design, "assets")),
        "attached images never go into the design folder",
      );
      await chat.getByRole("button", { name: "Try again" }).click();
      await soon(
        async () => /Got 2 images\. Trying again/.test((await lastReply().textContent()) ?? ""),
        "“Try again” resends the images too",
      );
      await idle();
    });

    await test.step("past chats", async () => {
      // "New chat" keeps this one; History lists, opens and deletes them.
      // An image and some text waiting in the message box don't carry over into the new chat.
      await picker.setInputFiles([{ name: "small.png", mimeType: "image/png", buffer: await png(300, 200) }]);
      await soon(async () => (await chat.locator(".chat-attachment").count()) === 1, "(an image waiting to be sent)");
      await chat.getByLabel("Message").fill("half-written");
      await chat.getByRole("button", { name: "New chat" }).click();
      await soon(async () => (await chat.locator(".chat-msg").count()) === 0, "New chat starts an empty conversation");
      await soon(
        async () => (await chat.locator(".chat-attachment").count()) === 0 && (await chat.getByLabel("Message").inputValue()) === "",
        "…with an empty message box (no leftover images or text)",
      );
      await chat.getByLabel("Message").fill("Second chat");
      await chat.getByLabel("Message").press("Enter");
      // The turn must start before "the turn finishes" can mean anything.
      await until(async () => (await chat.locator(".chat-msg.is-user", { hasText: "Second chat" }).count()) === 1);
      await idle();
      await chat.getByRole("button", { name: "Chat history" }).click();
      const rows = page.locator(".chat-history-row");
      await soon(async () => (await rows.count()) === 2, "History lists both conversations");
      check(
        /^Second chat/.test((await rows.first().textContent()) ?? "") && /Current/.test((await rows.first().textContent()) ?? ""),
        "…newest first, named by the first message, the current one marked",
      );
      check(/^Make a frame.*just now/.test((await rows.nth(1).textContent()) ?? ""), "…with when it was last used");
      await page.locator(".chat-history").screenshot({ path: join(out, "claude-code-history.png") });
      await rows
        .nth(1)
        .getByRole("button", { name: /^Make a frame/ })
        .click();
      await soon(
        async () =>
          (await chat.locator(".chat-msg.is-user").first().textContent())?.includes("Make a frame") === true &&
          (await chat.locator(".chat-msg.is-user").count()) === 3,
        "opening a past chat brings its transcript back",
      );
      await chat.getByRole("button", { name: "Chat history" }).click();
      await rows.filter({ hasText: "Second chat" }).getByRole("button", { name: "Delete “Second chat”" }).click();
      await soon(async () => (await rows.count()) === 1, "a past chat can be deleted");
      await page.keyboard.press("Escape");
      await page.reload();
      await page.waitForSelector(".status.is-on");
      await page.getByRole("button", { name: "AI chat" }).click();
      await soon(async () => (await chat.locator(".chat-msg.is-user").count()) === 3, "the open conversation survives a reload");
      check(
        (await chat.getByRole("button", { name: "Try again" }).count()) === 1,
        "…and its reply can still be tried again (the server has its images)",
      );
    });

    await test.step("a reply outlives the page, and shows on another device", async () => {
      await chat.getByLabel("Message").fill("STEER this one");
      await chat.getByLabel("Message").press("Enter");
      await soon(async () => /On it/.test((await lastReply().textContent()) ?? ""), "a reply is under way");
      const link = await linkTo(a.url);
      const other = await open(link.url);
      await page.reload();
      await page.waitForSelector(".status.is-on");
      await page.getByRole("button", { name: "AI chat" }).click();
      await soon(async () => (await chat.getByRole("button", { name: "Stop" }).count()) === 1, "after a reload it's still going");
      const there = other.locator(".chat-panel");
      await soon(async () => (await there.getByRole("button", { name: "Stop" }).count()) === 1, "another device shows it too");
      await there.getByLabel("Message").fill("From the other one");
      await there.getByLabel("Message").press("Enter");
      for (const [where, panel] of [
        ["here", chat],
        ["there", there],
      ] as const)
        await soon(
          async () =>
            /Read while working: From the other one\./.test((await panel.locator(".chat-msg.is-assistant").last().textContent()) ?? ""),
          `the other device steers it, and the reply finishes (${where})`,
        );
      await idle();
      // No network for a moment (a phone in a lift): the reply goes on, and the editor catches up.
      await there.getByLabel("Message").fill("STEER again");
      await there.getByLabel("Message").press("Enter");
      await soon(async () => (await chat.getByRole("button", { name: "Stop" }).count()) === 1, "(a reply is under way)");
      link.cut();
      await other.waitForSelector(".status:not(.is-on)");
      await chat.getByLabel("Message").fill("Meanwhile");
      await chat.getByLabel("Message").press("Enter");
      await idle();
      check(!/Meanwhile/.test((await there.textContent()) ?? ""), "(it's really cut off)");
      link.mend();
      await other.evaluate(() => dispatchEvent(new Event("online")));
      await other.waitForSelector(".status.is-on");
      await soon(
        async () =>
          /Read while working: Meanwhile\./.test((await there.locator(".chat-msg.is-assistant").last().textContent()) ?? "") &&
          (await there.getByRole("button", { name: "Stop" }).count()) === 0,
        "back online, the device catches up with the finished reply",
      );
      // A reply started there shows here.
      await there.getByLabel("Message").fill("SHOW-ARGS over there");
      await there.getByLabel("Message").press("Enter");
      await soon(
        async () => (await chat.locator(".chat-msg.is-user", { hasText: "SHOW-ARGS over there" }).count()) === 1,
        "a message sent there shows here",
      );
      await idle();
      await other.context().close();
      await link.close();
    });

    await test.step("errors and Undo AI", async () => {
      await chat.getByLabel("Message").fill("LIMIT please");
      await chat.getByLabel("Message").press("Enter");
      await soon(
        async () => /usage limit/i.test((await chat.locator(".chat-msg.is-error").last().textContent()) ?? ""),
        "hitting the plan's usage limit says so",
      );
      const before = named();
      await chat.getByRole("button", { name: "Close chat" }).click();
      await undo.click();
      await soon(() => named() === before - 1, "Undo AI removes the last turn's edits");
      await page.getByRole("button", { name: "AI chat" }).click();
    });

    await test.step("a turn about the selection keeps to it", async () => {
      // Selecting a layer and asking about it scopes the turn: the message says so, and a change to the
      // person's existing layers outside the selection comes back flagged so the agent can put it back; what the
      // turn makes itself doesn't (the fake reports what each call heard).
      await page.locator(".layer-row", { hasText: "Claude Code frame" }).first().click();
      await soon(
        async () => /Claude Code frame/.test((await chat.locator(".chat-context").textContent()) ?? ""),
        "the chat shows the selection",
      );
      await settle(page);
      await chat.getByLabel("Message").fill("Tighten this up");
      await chat.getByLabel("Message").press("Enter");
      await until(async () => (await chat.locator(".chat-msg.is-user", { hasText: "Tighten this up" }).count()) === 1);
      await idle();
      const reply = (await lastReply().textContent()) ?? "";
      check(/Scoped to #\w+/.test(reply), `the message carries the selection as its scope (${reply})`);
      check(/Inside: clean/.test(reply), "a change to the selected layer comes back without a warning");
      check(/New frame: clean/.test(reply), "a new frame the turn makes isn't flagged");
      check(/Outside: flagged/.test(reply), "a change to an existing frame outside it comes back flagged");
      await soon(() => /padding: 24px/.test(frames(a.design)), "the selected layer changed (saved)");
    });

    await test.step("nothing in a reply makes the chat scroll sideways", async () => {
      const list = chat.locator(".chat-list");
      await chat.getByLabel("Message").fill("LONG-LINES");
      await chat.getByLabel("Message").press("Enter");
      await soon(async () => /^Long:/m.test((await lastReply().innerText()) ?? ""), "a reply with long lines is there");
      await soon(async () => (await chat.getByRole("button", { name: "Stop" }).count()) === 0, "…whole");
      const line = lastReply().getByRole("button", { name: /steps/ });
      await line.waitFor();
      const over = () => list.evaluate((el) => el.scrollWidth - el.clientWidth);
      check((await over()) === 0, `the steps in one line, a table, code and an address stay in it (${await over()})`);
      await line.click();
      await page.waitForTimeout(400);
      check((await over()) === 0, "…as do the steps one by one");
      await page.screenshot({ path: join(out, "claude-code-long.png") });
    });

    await test.step("access: the design only, or Claude Code's own tools too", async () => {
      // Each reply runs until it's done: no turn limit is passed, whatever the access.
      const ask = async (text: string) => {
        await chat.getByLabel("Message").fill(text);
        await chat.getByLabel("Message").press("Enter");
        await until(async () => (await chat.locator(".chat-msg.is-user").last().textContent())?.includes(text) === true);
      };
      const reply = async (text: string) => {
        await ask(text);
        await idle();
        return (await lastReply().textContent()) ?? "";
      };
      const setAccess = async (label: string, then?: () => Promise<unknown>) => {
        // Settings › AI, from the model menu (the chat has no settings button of its own).
        await chat.locator(".chat-model-btn").click();
        await page.getByRole("menuitem", { name: /^Providers and keys/ }).click();
        const dialog = page.locator(".dialog");
        await dialog.getByLabel("Access").click();
        await page.getByRole("menuitemcheckbox", { name: label }).click();
        const isSet = async () => new RegExp(label).test((await dialog.getByLabel("Access").textContent()) ?? "");
        await soon(isSet, `access set to “${label}”`);
        if (then) {
          await then();
          check(await isSet(), "…and still is when what Settings asked for as it opened has come in");
        }
        await dialog.getByRole("button", { name: "Close" }).click();
      };

      let args = await reply("SHOW-ARGS");
      check(
        /strict=true/.test(args) && /tools=""/.test(args) && /ask=none/.test(args) && /turns=unlimited/.test(args),
        `by default only the design's tools, and no turn limit (${args})`,
      );

      // Settings waits to hear about Claude Code when it opens; this is saved before it does.
      const status = "**/api/chat/claude-code*";
      let hear = () => {};
      const heard = new Promise<void>((done) => {
        hear = done;
      });
      await page.route(status, async (route) => {
        await heard;
        await route.continue();
      });
      await setAccess("Full, ask first", async () => {
        const answer = page.waitForResponse(status);
        hear();
        await answer;
        await page.waitForTimeout(500);
      });
      await page.unroute(status);
      check(
        /resumed=false told: \[Earlier in this conversation/.test(await reply("WHAT-BEFORE")) &&
          (await chat.locator(".chat-msg.is-notice").count()) === 0,
        "changing the access is another session, which is told about the conversation",
      );
      args = await reply("SHOW-ARGS");
      check(
        /mode=default/.test(args) && /ask=mcp__forma__permission/.test(args) && /strict=false/.test(args) && /tools=all/.test(args),
        `full access: all of Claude Code's tools, asking through the design server (${args})`,
      );
      check(args.includes(`cwd=${dirname(a.design)}`), "…working in the folder the design is in");

      // A command: the chat asks, with the command; Deny and Allow answer Claude Code.
      const card = chat.locator(".chat-ask.is-waiting");
      await ask("RUN-COMMAND");
      await soon(async () => (await card.count()) === 1, "Claude Code asks in the chat before running a command");
      check(
        (await card.textContent())?.includes("Run this command?") === true && (await card.locator("pre").textContent()) === "echo hi",
        "…saying what it would run",
      );
      check(
        (await lastReply().locator(".chat-tool-title", { hasText: "Running “echo hi”" }).count()) === 1,
        "its step reads as running the command",
      );
      await lastReply().screenshot({ path: join(out, "claude-code-ask-card.png") });
      await card.getByRole("button", { name: "Deny" }).click();
      await idle();
      check(/Command denied/.test((await lastReply().textContent()) ?? ""), "Deny: Claude Code is told no");
      check((await chat.locator(".chat-ask.is-denied").count()) === 1, "…and the question shrinks to “Denied”");

      await ask("RUN-COMMAND");
      await soon(async () => (await card.count()) === 1, "it asks again next time");
      await card.getByRole("button", { name: "Allow" }).click();
      await idle();
      check(/Command allowed/.test((await lastReply().textContent()) ?? ""), "Allow: the command runs");

      await setAccess("Full, never ask");
      check(/skip=true/.test(await reply("SHOW-ARGS")), "“never ask” skips permission questions");
      check(/Command allowed/.test(await reply("RUN-COMMAND")) && (await card.count()) === 0, "…so nothing is asked");
      await setAccess("This design only");
      check(/strict=true/.test(await reply("SHOW-ARGS")), "back to the design only");
    });

    await test.step("steer the reply under way, or queue for after it", async () => {
      const box = chat.getByLabel("Message");
      await box.fill("STEER the pricing cards");
      await box.press("Enter");
      await soon(async () => /On it/.test((await lastReply().textContent()) ?? ""), "a reply is under way");
      check((await box.getAttribute("placeholder")) === "Steer, or queue with Alt+Enter…", "while it works, the box says Enter steers");
      check((await chat.getByRole("button", { name: "Send options" }).count()) === 1, "…and the send button splits");

      // Alt+Enter queues: a tray on top of the box, with steer-now, edit and remove.
      await box.fill("SHOW-ARGS after the reply");
      await box.press("Alt+Enter");
      await box.fill("Drop me");
      await box.press("Alt+Enter");
      const queued = chat.locator(".chat-queued");
      await soon(async () => (await queued.count()) === 2, "Alt+Enter queues the message");
      check((await box.inputValue()) === "", "…and empties the box");
      await queued.nth(1).hover();
      await queued.nth(1).getByRole("button", { name: "Remove" }).click();
      await soon(async () => (await queued.count()) === 1, "Remove takes one out of the queue");

      // The split's menu offers both.
      await chat.getByRole("button", { name: "Send options" }).click();
      const menu = page.locator(".menu");
      check(
        (await menu.getByRole("menuitem", { name: /Steer now/ }).count()) === 1 &&
          (await menu.getByRole("menuitem", { name: /Queue/ }).count()) === 1,
        "the arrow's menu: Steer now and Queue",
      );
      await page.keyboard.press("Escape");

      // Enter steers: the message shows inside the reply, and the model reads it at its next step.
      await box.fill("Keep the borders");
      await page.locator(".chat-input").screenshot({ path: join(out, "claude-code-queue.png") });
      await box.press("Enter");
      // (The fake CLI answers at once, and the queued message follows: look at the steered reply itself.)
      const steeredReply = chat.locator(".chat-msg.is-assistant", {
        has: page.locator(".chat-msg.is-steer", { hasText: "Keep the borders" }),
      });
      const steered = steeredReply.locator(".chat-msg.is-steer");
      await soon(async () => (await steered.count()) === 1, "Enter steers: the message shows in the reply under way");
      await soon(
        async () => /Read while working: Keep the borders\./.test((await steeredReply.textContent()) ?? ""),
        "the model read it while working",
      );
      await soon(
        async () => /Read while working/.test((await steered.locator(".chat-steer-status").textContent()) ?? ""),
        "…and it says so",
      );
      await steered.screenshot({ path: join(out, "claude-code-steer.png") });
      check((await chat.locator(".chat-msg.is-user", { hasText: "Keep the borders" }).count()) === 0, "a steer isn't a new turn");

      // After the reply, the queue goes on its own.
      await soon(
        async () => (await chat.locator(".chat-msg.is-user", { hasText: "SHOW-ARGS after the reply" }).count()) === 1,
        "the queued message is sent when the reply ends",
      );
      await idle();
      check((await queued.count()) === 0 && /mode=/.test((await lastReply().textContent()) ?? ""), "…and answered; the tray is gone");
    });

    await test.step("signed out", async () => {
      const b = await startServer({ fromSource: true, env: { FAKE_CLAUDE_SIGNED_OUT: "1" } });
      servers.push(b);
      const p2 = await open(b.url);
      const card = p2.locator(".chat-setup");
      // The form is there (the card has rendered) before checking there's no one-click button.
      await card.getByLabel("Provider").waitFor();
      check(
        (await card.getByRole("button", { name: "Use Claude Code" }).count()) === 0,
        "signed out: no one-click button, the form instead",
      );
      await card.getByLabel("Provider").click();
      await p2.getByRole("menuitemcheckbox", { name: /^Claude Code/ }).click();
      await soon(
        async () => /claude auth login/.test((await card.locator(".chat-setup-status").textContent()) ?? ""),
        "signed out: the card says to run claude auth login",
      );
      check(await card.getByRole("button", { name: "Save" }).isDisabled(), "…and can't be saved until it's signed in");
      await p2.screenshot({ path: join(out, "claude-code-signed-out.png") });
    });

    check(errors.length === 0, `no page errors${errors.length ? `: ${errors[0]}` : ""}`);
  } finally {
    for (const c of contexts) await c.close();
    for (const s of servers) await s.stop();
    if (testInfo.errors.length)
      await testInfo.attach("server logs", {
        body: servers.map((s) => s.log()).join("\n---- next server ----\n"),
        contentType: "text/plain",
      });
  }
});
