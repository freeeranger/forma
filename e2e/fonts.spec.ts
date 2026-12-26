/**
 * Settings › Appearance › Fonts: the interface's and code's family and size. They apply at once,
 * stay after a reload (set before the first paint, by public/theme.js) and reset together. A browser
 * that can't list the installed fonts (these, unasked) takes a typed name.
 */
import { expect, openEditor, test } from "./support/fixtures";

test("fonts: family and size for the interface and for code @browsers", async ({ page, server }) => {
  await openEditor(page, server.url);
  const rootVar = (name: string) => page.evaluate((n) => document.documentElement.style.getPropertyValue(n), name);
  const bodySize = () => page.evaluate(() => getComputedStyle(document.body).fontSize);
  expect(await bodySize()).toBe("12px");

  await page.keyboard.press("ControlOrMeta+,");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Appearance" }).click();

  // Sizes: a step with the button, a typed value; the interface's whole type scale follows.
  await dialog.getByRole("button", { name: "Larger interface font size" }).click();
  await expect.poll(bodySize).toBe("13px");
  const code = dialog.getByRole("textbox", { name: "code font size" });
  await code.fill("14");
  await code.press("Enter");
  await expect.poll(() => rootVar("--of-code-size")).toBe("14px");
  // Code text (the code panel, the chat) takes it.
  const codeText = await page.evaluate(() => {
    const el = Object.assign(document.createElement("span"), { className: "text-code" });
    document.body.append(el);
    const size = getComputedStyle(el).fontSize;
    el.remove();
    return size;
  });
  expect(codeText).toBe("14px");

  // A family: searched for, and picked (or typed, where the browser can't list them).
  await dialog.locator("#settings-font-code").click();
  const search = page.getByRole("combobox").and(page.locator("input"));
  await search.fill("Forma Test Mono");
  const typed = page.getByRole("option", { name: "Use “Forma Test Mono”" });
  await expect(typed.or(page.getByText("No fonts match"))).toBeVisible();
  if (await typed.count()) {
    await typed.click();
    await expect.poll(() => rootVar("--of-mono")).toBe('"Forma Test Mono", ui-monospace, monospace');
    await expect(dialog.locator("#settings-font-code")).toHaveText("Forma Test Mono");
  } else {
    // Listed: any monospaced family will do.
    await search.fill("");
    await page.getByRole("group", { name: "Monospaced" }).getByRole("option").first().click();
    await expect.poll(() => rootVar("--of-mono")).toMatch(/^".+", ui-monospace, monospace$/);
  }

  // Escape closes an open list, not Settings.
  await dialog.locator("#settings-font-ui").click();
  await expect(page.getByRole("listbox")).toBeVisible();
  await expect(search).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(dialog).toBeVisible();

  // Kept, and there from the first paint.
  const mono = await rootVar("--of-mono");
  await page.reload();
  await page.waitForLoadState("domcontentloaded");
  expect(await rootVar("--of-mono")).toBe(mono);
  expect(await rootVar("--of-code-size")).toBe("14px");
  expect(await bodySize()).toBe("13px");

  // Reset: all back to the defaults, nothing kept.
  await page.waitForSelector(".status.is-on");
  await page.keyboard.press("ControlOrMeta+,");
  await dialog.getByRole("button", { name: "Appearance" }).click();
  await dialog.getByRole("button", { name: "Reset fonts" }).click();
  await expect.poll(bodySize).toBe("12px");
  expect(await rootVar("--of-mono")).toBe("");
  expect(await page.evaluate(() => localStorage.getItem("forma-fonts"))).toBeNull();
});
