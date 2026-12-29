/**
 * One conversation with several models, and several conversations at once. Another model goes on with the chat: one of
 * the same provider has all of it, one of another provider is told what was said and done, and the chat shows who took
 * over. A new chat is a new chat: empty, ready to be written in, and what was being written or waiting stays behind.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { check, eventually, openEditor, test } from "./support/fixtures";
import { startServer } from "./support/server";

/** Wait for a condition without checking it (a check follows). */
async function until(pred: () => Promise<boolean>, ms: number) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100)))
    if (await pred().catch(() => false)) return;
}

test("switching models, and starting over", async ({ page, out }) => {
  // A local model that says how much it was told.
  const asked: { messages: { role: string; content: string }[] }[] = [];
  const local = createServer(async (req, res) => {
    if (req.method === "GET") return void res.end(JSON.stringify({ data: [{ id: "qwen-4" }] }));
    let body = "";
    for await (const c of req) body += String(c);
    asked.push(JSON.parse(body));
    res.writeHead(200, { "content-type": "text/event-stream" });
    const say = { choices: [{ delta: { content: "The local model was here." }, finish_reason: null }] };
    res.end(
      `data: ${JSON.stringify(say)}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
    );
  });
  await new Promise<void>((ok) => local.listen(0, "127.0.0.1", ok));
  const server = await startServer({ fromSource: true });
  try {
    await page.request.put(`${server.url}/api/settings`, {
      data: {
        ai: {
          provider: "claude-code",
          localUrl: `http://127.0.0.1:${(local.address() as AddressInfo).port}/v1`,
          models: { local: "qwen-4" },
        },
      },
    });
    // Each turn starts a program, and recording what moves meanwhile keeps a small machine busy: there's time.
    page.setDefaultTimeout(60_000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openEditor(page, server.url);
    await page.getByRole("button", { name: "AI chat" }).click();
    const chat = page.locator(".chat-panel");
    const box = chat.getByLabel("Message");
    const button = chat.locator(".chat-model-btn");
    const messages = chat.locator(".chat-msg:not(.is-notice)");
    const lines = chat.locator(".is-notice");
    const reply = chat.locator(".chat-msg.is-assistant").last();
    const idle = () => chat.getByRole("button", { name: "Stop" }).waitFor({ state: "detached" });
    const say = async (text: string, answer: RegExp) => {
      await box.fill(text);
      await box.press("Enter");
      await until(async () => answer.test(await reply.innerText()), 60_000);
      const got = await reply.innerText();
      check(answer.test(got), `“${text}” is answered ${answer} (${got})`);
      await idle();
    };
    const use = async (model: string) => {
      await button.click();
      await page.getByRole("menuitemcheckbox", { name: model, exact: true }).click();
      await eventually(async () => (await button.innerText()).trim() === model, `${model} is chosen`);
    };
    /** Where each line is: after how many messages, and what it says. */
    const takeovers = () =>
      chat.locator(".chat-msg").evaluateAll((all) => {
        const at = (el: Element) => all.slice(0, all.indexOf(el as (typeof all)[number])).filter((m) => !m.matches(".is-notice")).length;
        return all.filter((el) => el.matches(".is-notice")).map((el) => `${at(el)} ${el.textContent}`);
      });

    await eventually(async () => (await button.innerText()).trim() === "Opus 9.1", "the chat begins with Opus", 60_000);

    await test.step("another model of the same provider goes on", async () => {
      await say("Make a frame", /Made a frame for you/);
      check((await lines.count()) === 0, "one model, no line");
      await use("Sonnet 9.1");
      await expect(box).toBeFocused();
      check((await takeovers()).join() === "2 Sonnet 9.1 continues from here", "the chat says who answers from here on");
      check(
        (await chat.getByRole("button", { name: "Try with Sonnet 9.1" }).count()) === 1 &&
          (await chat.locator(".chat-suggestion").count()) > 0,
        "the reply before can be tried with it, and still has its suggestions",
      );
      await page.screenshot({ path: join(out, "conversation-switched.png") });
      await use("Opus 9.1");
      check((await lines.count()) === 0, "changing back before asking anything leaves nothing behind");
      await use("Sonnet 9.1");
      await say("WHAT-BEFORE", /resumed=true told: nothing/);
      check((await takeovers()).join() === "2 Sonnet 9.1 continues from here", "one line, where it took over");
      check((await chat.getByRole("button", { name: "Try again" }).count()) === 1, "its own reply is simply tried again");
    });

    await test.step("one of another provider is told", async () => {
      await use("qwen-4");
      await say("Make it bolder", /The local model was here/);
      const told = asked.at(-1)!.messages.findLast((m) => m.role === "user")!.content;
      check(
        /^\[Earlier in this conversation/.test(told) && /Person: Make a frame/.test(told) && /Make it bolder$/.test(told),
        "the local model is told what was said, then asked",
      );
      await use("Sonnet 9.1");
      await say(
        "WHAT-BEFORE again",
        /resumed=true told: \[Since your last reply[\s\S]*Person: Make it bolder Assistant: The local model was here\./,
      );
      check(
        (await takeovers()).join("|") === "2 Sonnet 9.1 continues from here|4 qwen-4 continues from here|6 Sonnet 9.1 continues from here",
        "a line at every change of hands",
      );
    });

    await test.step("a message one model can't answer goes to another", async () => {
      await box.fill("LIMIT");
      await box.press("Enter");
      const error = chat.locator(".chat-msg.is-error");
      await eventually(async () => (await error.count()) === 1, "the plan's limit is reached", 60_000);
      check((await error.getByRole("button", { name: "Try again" }).count()) === 1, "it can be tried again");
      await use("qwen-4");
      const retry = error.getByRole("button", { name: "Try with qwen-4" });
      await eventually(() => retry.isVisible(), "…or with the model chosen since");
      check((await takeovers()).length === 3, "the button says so, and nothing else needs to");
      await page.screenshot({ path: join(out, "conversation-limit.png") });
      await retry.click();
      await eventually(
        async () => /The local model was here/.test(await reply.innerText()) && (await error.count()) === 0,
        "it answers",
        60_000,
      );
      await idle();
      check((await takeovers()).at(-1) === "8 qwen-4 continues from here", "and the chat says who did");
    });

    await test.step("a new chat is empty, and the old one keeps what's its own", async () => {
      await use("Sonnet 9.1");
      await box.fill("STEER this one");
      await box.press("Enter");
      await eventually(async () => /On it/.test(await reply.innerText()), "a reply is under way", 60_000);
      await eventually(() => chat.locator(".chat-working").isVisible(), "it still says it's working when nothing new comes for a moment");
      await box.fill("WHAT-BEFORE when it's done");
      await box.press("Alt+Enter");
      await eventually(async () => (await chat.locator(".chat-queued").count()) === 1, "a message waits for it");
      await box.fill("half-written");
      await chat.getByRole("button", { name: "New chat" }).click();
      check((await messages.count()) === 0 && (await lines.count()) === 0, "nothing of the old chat is there");
      check((await box.inputValue()) === "" && (await chat.locator(".chat-queued").count()) === 0, "nor what was written or waiting in it");
      await expect(box).toBeFocused();
      await page.screenshot({ path: join(out, "conversation-new.png") });
      await say("WHAT-BEFORE", /resumed=false told: nothing/);
      check((await messages.count()) === 2 && (await lines.count()) === 0, "the new chat has only what was said in it");

      await box.fill("for the second one");
      await chat.getByRole("button", { name: "Chat history" }).click();
      await page
        .locator(".chat-history-row")
        .getByRole("button", { name: /^Make a frame/ })
        .click();
      await expect(box).toBeFocused();
      check((await box.inputValue()) === "half-written", "back in the old one is what was being written there");
      await eventually(async () => /resumed=true/.test(await reply.innerText()), "and the message that waited is sent", 60_000);
      await idle();
      await page.locator(".chat-history-btn").click();
      await page
        .locator(".chat-history-row")
        .getByRole("button", { name: /^WHAT-BEFORE/ })
        .click();
      await eventually(
        async () => (await box.inputValue()) === "for the second one" && (await messages.count()) === 2,
        "and so for the other",
      );
    });

    await test.step("a new chat from quick actions", async () => {
      await page.locator(".chat-model-btn").focus();
      await page.keyboard.press("ControlOrMeta+k");
      const palette = page.getByRole("dialog", { name: "Quick actions" });
      await palette.getByRole("combobox").fill("new chat");
      await page.keyboard.press("Enter");
      await eventually(async () => (await messages.count()) === 0 && (await box.inputValue()) === "", "it's empty");
      await expect(box).toBeFocused();
    });
  } finally {
    await server.stop();
    local.close();
  }
});
