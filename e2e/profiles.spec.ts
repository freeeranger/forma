/**
 * Profiles (Settings › AI chat): someone with a Claude account for work and one of their own makes a second profile,
 * signs in to the other account there, and switches between them; each design remembers its own.
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { check, eventually, openEditor, test } from "./support/fixtures";
import { scratchDir, startServer, TEST_ENV } from "./support/server";

const WORK = join(homedir(), ".claude-work");
const chatOf = (page: Page) => page.locator(".chat-panel");
/** Open the design with its chat (again: what's kept on the server shows). */
const open = async (page: Page, url: string) => {
  await openEditor(page, url);
  await page.getByRole("button", { name: "AI chat" }).click();
};
const model = (page: Page) => page.locator(".chat-model-btn");
const openSettings = async (page: Page) => {
  await model(page).click();
  await page.getByRole("menuitem", { name: /^Providers and keys/ }).click();
  return page.locator(".dialog");
};
/** Choose from the profile field, on whatever it is. */
const choose = async (page: Page, item: string | RegExp) => {
  await page.getByRole("button", { name: /^Profile: / }).click();
  await page.getByRole(/…$/.test(String(item)) ? "menuitem" : "menuitemcheckbox", { name: item }).click();
};
const switchInChat = async (page: Page, name: string) => {
  await model(page).click();
  await page.getByRole("menuitem", { name: /^Profile/ }).click();
  await page.getByRole("menuitemcheckbox", { name }).click();
};
/** Which account's Claude Code answers. */
const answersWith = async (page: Page) => {
  const chat = chatOf(page);
  const replies = await chat.locator(".chat-msg.is-assistant").count();
  await chat.getByLabel("Message").fill("SHOW-ENV CLAUDE_CONFIG_DIR");
  await chat.getByLabel("Message").press("Enter");
  const reply = chat.locator(".chat-msg.is-assistant").nth(replies);
  await reply.getByText("CLAUDE_CONFIG_DIR=").waitFor();
  return /=(.*)/.exec(await reply.innerText())?.[1];
};

test("profiles: one for work, with its own Claude account", async ({ page, context, out }) => {
  const accounts = join(scratchDir(), "accounts");
  const own = TEST_ENV.CLAUDE_CONFIG_DIR;
  writeFileSync(accounts, `${own}\n`);
  const env = { FAKE_CLAUDE_ACCOUNTS: accounts };
  const server = await startServer({ fromSource: true, env });
  const saved = () => JSON.parse(readFileSync(join(server.config, "settings.json"), "utf8"));
  // Another design of theirs, open at the same time.
  const second = await startServer({ fromSource: true, env: { ...env, FORMA_CONFIG_DIR: server.config } });
  try {
    await page.request.put(`${server.url}/api/settings`, { data: { ai: { provider: "claude-code" } } });
    await open(page, server.url);
    const dialog = page.locator(".dialog").first();
    const profile = dialog.getByRole("button", { name: /^Profile: / });

    await test.step("with one, the chat doesn't mention it", async () => {
      check((await answersWith(page)) === own, "the usual Claude Code answers");
      check(!(await model(page).innerText()).includes("Default"), "the model's button has the model only");
    });

    await test.step("a second one", async () => {
      await openSettings(page);
      await dialog.getByText("Claude plan ·").waitFor();
      await choose(page, "New profile…");
      await page.getByLabel("Name", { exact: true }).fill("Work");
      await page.keyboard.press("Enter");
      await dialog.getByRole("button", { name: "Profile: Work" }).waitFor();
      await dialog.getByText("The same one as in Default.").waitFor();
      await page.screenshot({ path: join(out, "profile-new.png") });
      await dialog.getByRole("button", { name: "Use another" }).click();
      await dialog.getByText("Not signed in").waitFor();
      check(await dialog.getByText("CLAUDE_CONFIG_DIR=~/.claude-work claude auth login").isVisible(), "how to sign in there");
      check((await dialog.getByLabel("CLAUDE_CONFIG_DIR", { exact: true }).inputValue()) === "~/.claude-work", "it's one of its variables");
      await page.screenshot({ path: join(out, "profile-sign-in.png") });
    });

    await test.step("until it's signed in, the chat offers the other one", async () => {
      await dialog.getByRole("button", { name: "Close" }).click();
      await chatOf(page).getByText("is installed but not signed in").waitFor();
      await choose(page, "Default");
      await eventually(async () => /^Default/.test(await model(page).innerText()), "the chat is back, and says which one it is");
      check((await answersWith(page)) === own, "the first one's Claude Code answers");
      check((await chatOf(page).getByText("continues from here").count()) === 0, "nobody took over");
    });

    await test.step("names", async () => {
      await openSettings(page);
      await choose(page, "Rename…");
      const name = page.getByLabel("Name", { exact: true });
      await name.fill("work");
      await page.keyboard.press("Enter");
      await eventually(() => page.getByText("There's a profile called Work already.").isVisible(), "not another one's");
      await name.fill("Personal");
      await page.keyboard.press("Enter");
      await dialog.getByRole("button", { name: "Profile: Personal" }).waitFor();
    });

    await test.step("sign in, and switch in the chat", async () => {
      await choose(page, "Work");
      await dialog.getByText("Not signed in").waitFor();
      await eventually(() => profile.evaluate((e) => e === document.activeElement), "the keyboard stays on the field");
      appendFileSync(accounts, `${WORK}\n`);
      await dialog.getByRole("button", { name: "Check again" }).click();
      await dialog.getByText("Claude plan ·").waitFor();
      check((await dialog.getByText("Claude account").count()) === 0, "it has its own account now");
      await dialog.getByRole("button", { name: "Close" }).click();
      await eventually(
        () =>
          chatOf(page)
            .getByText(/^Work · .* continues from here$/)
            .isVisible(),
        "the chat says who goes on",
      );
      await page.screenshot({ path: join(out, "profile-chat.png") });
      check((await answersWith(page)) === WORK, "work's Claude Code answers");
      check(!JSON.stringify(saved().ai).includes("claude-work") && saved().profiles[0].name === "Work", "each has its own settings");
    });

    await test.step("another design has its own", async () => {
      const other = await context.newPage();
      await open(other, second.url);
      await eventually(async () => /^Work/.test(await model(other).innerText()), "a new one starts with the last one used");
      await switchInChat(other, "Personal");
      await eventually(async () => /^Personal/.test(await model(other).innerText()), "until it's changed");
      check((await answersWith(other)) === own, "…to the other one");
      await open(other, second.url);
      await eventually(async () => /^Personal/.test(await model(other).innerText()), "it remembers");
      await other.close();
      await open(page, server.url);
      await eventually(async () => /^Work/.test(await model(page).innerText()), "and so does the first design");
    });

    await test.step("deleting one", async () => {
      await openSettings(page);
      await choose(page, "Delete…");
      await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
      await dialog.getByRole("button", { name: "Profile: Personal" }).waitFor();
      await dialog.getByRole("button", { name: "Close" }).click();
      await eventually(async () => !/Personal|Work/.test(await model(page).innerText()), "with one left, the chat doesn't mention it");
      check((await answersWith(page)) === own, "the chat goes on with that one");
      check(!JSON.stringify(saved()).includes("claude-work"), "nothing of it is left");
    });
  } finally {
    await server.stop();
    await second.stop();
  }
});
