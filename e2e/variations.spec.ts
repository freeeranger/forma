/**
 * Variations ("give me 3 options", then keep one). An MCP agent makes options of a frame: they
 * land side by side on disk as a set (data-variation-of, "— Option A/B/C") and Follow AI glides to
 * them; the compare bar shows above the set, pointing at Keep B rings B; Keep B puts B in the
 * original's place with its name (one undo step); Discard keeps the original. Options of a layer;
 * the right-click menu and quick actions ask the chat for variations. Screenshots of the bar in
 * light and dark.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { check, eventually as eventually5s, expect, settle, test } from "./support/fixtures";

test.use({ viewport: { width: 1400, height: 860 } });

// This suite's waits were 6s.
const eventually = (pred: () => unknown, what: string, ms = 6000) => eventually5s(pred, what, ms);

test("variations: make options, compare, keep one @browsers", async ({ server, editor: page, out }) => {
  const dir = server.design;
  /** Frame files on disk: name → contents. */
  const frameFiles = () => {
    try {
      return new Map(readdirSync(join(dir, "frames")).map((f) => [f, readFileSync(join(dir, "frames", f), "utf8")]));
    } catch {
      return new Map<string, string>();
    }
  };
  const filesWith = (s: string) => [...frameFiles().values()].filter((t) => t.includes(s));

  // Claude Code, as it connects (its user agent included).
  const mcp = new Client({ name: "claude-code", version: "1" });
  await mcp.connect(
    new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), { requestInit: { headers: { "user-agent": "claude-code/9 (e2e)" } } }),
  );
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await mcp.callTool({ name, arguments: args }, undefined, { timeout: 120_000 })) as {
      content: { type: string; text?: string }[];
      isError?: boolean;
    };
    return { text: r.content.map((c) => c.text ?? "").join("\n"), isError: !!r.isError };
  };
  const mod = process.platform === "darwin" ? "Meta" : "Control";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  try {
    const tools = await mcp.listTools();
    check(
      tools.tools.some((t) => t.name === "variations"),
      "MCP agents get the variations tool",
    );
    check(/variations/.test((await call("guide", { topic: "variations" })).text), "…and a guide topic on it");

    const TASK = "Give me 3 options for the hero";
    const inView = (name: string) =>
      page.evaluate((n) => {
        const label = [...document.querySelectorAll<HTMLElement>(".frame-label")].find((l) => l.textContent?.trim() === n);
        const vp = document.querySelector(".viewport")!.getBoundingClientRect();
        const r = label?.getBoundingClientRect();
        return !!r && r.left >= vp.left - 1 && r.right <= vp.right + 1 && r.top >= vp.top - 1 && r.bottom <= vp.bottom + 1;
      }, name);
    // Frames' boxes, measured together.
    const boxesOf = (names: string[]) =>
      page.evaluate(
        (ns) =>
          ns.map((n) => {
            const l = [...document.querySelectorAll<HTMLElement>(".frame-label")].find((e) => e.textContent?.trim() === n);
            const r = (l?.nextElementSibling as HTMLElement | null)?.getBoundingClientRect();
            return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null;
          }),
        names,
      );
    const boxOf = async (name: string) => (await boxesOf([name]))[0];
    const bar = page.locator(".variations-bar");
    let hero = "";
    let headline = "";
    let A = "";
    let B = "";
    let C = "";
    let h: Awaited<ReturnType<typeof boxOf>> = null;
    let c: Awaited<ReturnType<typeof boxOf>> = null;

    await test.step("an agent makes 3 options of a frame", async () => {
      const drawn = await call("draw", {
        context: TASK,
        look: false,
        x: 0,
        y: 0,
        html: `<section data-name="Hero" style="width: 640px; padding: 48px; display: flex; flex-direction: column; gap: 16px; background: #f8fafc; font-family: system-ui">
    <h1 data-name="Headline" style="font-size: 40px; line-height: 1.1">Notes that think with you</h1>
    <p data-name="Lede" style="font-size: 18px; color: #475569">Capture anything, find it instantly.</p>
    <a data-name="CTA" style="align-self: flex-start; padding: 12px 20px; background: #2563eb; color: white; border-radius: 8px">Start free</a>
  </section>`,
      });
      hero = /"Hero" #(\w+)/.exec(drawn.text)![1];
      headline = /Headline #(\w+)/.exec(drawn.text)![1];
      await eventually(async () => (await page.locator(".frame-label", { hasText: "Hero" }).count()) === 1, "the hero shows on the canvas");
      await settle(page);
      // Look somewhere else first, so following has somewhere to go.
      await page.evaluate(() => (document.querySelector(".viewport") as HTMLElement).focus());
      await page.mouse.move(700, 400);
      await page.mouse.wheel(0, -3000);
      await settle(page);
      // Moving the view yourself pauses following for a few seconds (4s, canvas/follow.ts): wait it out.
      // The canvas indicator says so while the agent works; it's back to "Following AI" once the pause is over.
      await page.locator(".follow-indicator", { hasText: "Following AI" }).waitFor({ timeout: 15_000 });

      const made = await call("variations", { context: TASK, id: hero });
      check(!made.isError && /Made 3 options of "Hero"/.test(made.text), "variations answers with what it made");
      const opts = [...made.text.matchAll(/"Hero — Option ([ABC])" #(\w+)/g)].map((m) => ({ letter: m[1], id: m[2] }));
      check(opts.length === 3 && opts.map((o) => o.letter).join("") === "ABC", "…three options, A to C, with their ids");
      check(/#\w+: Headline #\w+, Lede #\w+, CTA #\w+/.test(made.text), "…and each option's layer ids, to edit next");
      check(/genuinely different/.test(made.text), "…and the next step: make them genuinely different");
      [A, B, C] = opts.map((o) => o.id);

      await eventually(
        () => filesWith(`data-variation-of="${hero}"`).length === 3,
        "on disk: three option frames marked data-variation-of the original",
      );
      check(filesWith('data-name="Hero — Option B"').length === 1, "…named “Hero — Option B”");
      await eventually(
        async () => (await inView("Hero — Option A")) && (await inView("Hero — Option C")),
        "Follow AI glides to the options as they're made",
      );

      // Side by side, right of the original, level with it.
      await settle(page);
      const [hb, a, b, cb] = await boxesOf(["Hero", "Hero — Option A", "Hero — Option B", "Hero — Option C"]);
      h = hb;
      c = cb;
      check(
        !!h && !!a && !!b && !!c && a!.x > h!.x + h!.w && b!.x > a!.x + a!.w && c!.x > b!.x + b!.w,
        "the options sit side by side to the right of the original",
      );
      check(!!h && !!b && Math.abs(b!.y - h!.y) < 2, "…level with it");

      // The agent makes them different.
      await call("edit", { context: TASK, look: false, changes: [{ id: A, style: { background: "#0f172a", color: "#f8fafc" } }] });
      await call("edit", { context: TASK, look: false, changes: [{ id: B, style: { background: "#fef3c7" } }] });
      await call("edit", {
        context: TASK,
        look: false,
        done: true,
        changes: [{ id: C, style: { background: "#ecfdf5", "text-align": "center", "align-items": "center" } }],
      });
    });

    await test.step("compare and pick", async () => {
      await eventually(async () => (await bar.count()) === 1, "a compare bar shows above the set");
      await settle(page);
      check(/3 options/.test((await bar.textContent()) ?? ""), "…saying how many options");
      for (const l of ["A", "B", "C"])
        check((await bar.getByRole("button", { name: `Keep option ${l}` }).count()) === 1, `…with Keep ${l}`);
      check((await bar.getByRole("button", { name: "Discard" }).count()) === 1, "…and Discard");
      check(
        (await bar.getAttribute("role")) === "toolbar" && (await bar.getAttribute("aria-label")) === "Options of Hero",
        "the bar is a named toolbar",
      );
      const barBox = (await bar.boundingBox())!;
      const vp = (await page.locator(".viewport").boundingBox())!;
      check(
        !!h && barBox.y + barBox.height < h!.y - 10 && barBox.x >= Math.min(h!.x, vp.x) - 1 && barBox.x < c!.x + c!.w,
        "…placed above the set, clear of the frame names",
      );
      check(barBox.x >= vp.x, "…and on screen, even with the original scrolled out of view");

      // The whole set in view, once the AI's change highlights have faded (they fade over 2.5s).
      await page.locator(".viewport").focus();
      await page.keyboard.press("Shift+1");
      await settle(page);
      await page.locator(".agent-box").first().waitFor({ state: "detached", timeout: 10_000 });
      await bar.getByRole("button", { name: "Keep option B" }).hover();
      await eventually(async () => (await page.locator(".variation-ring").count()) === 1, "pointing at Keep B highlights an option");
      const ring = (await page.locator(".variation-ring").boundingBox())!;
      const bNow = (await boxOf("Hero — Option B"))!;
      check(Math.abs(ring.x + ring.width / 2 - (bNow.x + bNow.w / 2)) < 4, "…option B");
      await page.screenshot({ path: join(out, "variations-light.png") });
      await page.emulateMedia({ colorScheme: "dark" });
      await settle(page);
      await page.screenshot({ path: join(out, "variations-dark.png") });
      await page.emulateMedia({ colorScheme: "light" });

      // Pointing at an option on the canvas lights up its Keep button.
      await page.mouse.move(bNow.x + bNow.w / 2, bNow.y + 6);
      await eventually(
        async () =>
          (await bar.locator(".variation-keep[data-active]").count()) === 1 &&
          (await bar.locator(".variation-keep[data-active]").getAttribute("data-option")) === B,
        "pointing at an option on the canvas lights up its Keep button",
      );

      const heroBefore = (await boxOf("Hero"))!;
      await bar.getByRole("button", { name: "Keep option B" }).click();
      await eventually(async () => (await page.locator(".frame-label", { hasText: "Option" }).count()) === 0, "Keep B: the options go");
      await settle(page);
      const labels = await page.locator(".frame-label").allTextContents();
      check(labels.filter((l) => l.trim() === "Hero").length === 1, "…one frame named Hero remains");
      const heroAfter = (await boxOf("Hero"))!;
      check(Math.abs(heroAfter.x - heroBefore.x) < 2 && Math.abs(heroAfter.y - heroBefore.y) < 2, "…in the original's place");
      const bg = () =>
        page.evaluate((id) => {
          const host = [...document.querySelectorAll<HTMLElement>(".frame-host")].find((el) =>
            el.shadowRoot?.querySelector(`[data-id="${id}"]`),
          );
          const el = host?.shadowRoot?.querySelector<HTMLElement>(`[data-id="${id}"]`);
          return el ? getComputedStyle(el).backgroundColor : "";
        }, hero);
      check((await bg()) === "rgb(254, 243, 199)", "…and it's option B (same id as the original)");
      check((await page.locator(".variations-bar").count()) === 0, "the bar goes with the options");
      await eventually(
        () =>
          filesWith("data-variation-of").length === 0 && filesWith("#fef3c7").length === 1 && filesWith('data-name="Hero"').length === 1,
        "on disk: one Hero frame, with B's design, no options",
      );

      // One undo step brings the choice back.
      await page.locator(".viewport").focus();
      await page.keyboard.press(`${mod}+z`);
      await eventually(
        async () => (await page.locator(".frame-label", { hasText: "Option" }).count()) === 3 && (await bg()) === "rgb(248, 250, 252)",
        "undo restores the original and all three options",
      );
      await eventually(async () => (await page.locator(".variations-bar").count()) === 1, "…and the compare bar");

      // Discard keeps the original.
      await page.locator(".variations-bar").getByRole("button", { name: "Discard" }).click();
      await eventually(
        async () => (await page.locator(".frame-label", { hasText: "Option" }).count()) === 0,
        "Discard removes the options",
      );
      await settle(page);
      check(
        (await bg()) === "rgb(248, 250, 252)" && (await page.locator(".frame-label", { hasText: "Hero" }).count()) === 1,
        "…and keeps the original as it was",
      );
      await eventually(() => filesWith("data-variation-of").length === 0, "…on disk too");
    });

    await test.step("options of a layer, kept by the agent", async () => {
      const lv = await call("variations", { context: "Headline options", id: headline, count: 2 });
      const lopts = [...lv.text.matchAll(/"Headline — Option ([AB])" #(\w+)/g)].map((m) => m[2]);
      check(lopts.length === 2 && /each in its own frame/.test(lv.text), "options of a layer: each in its own frame");
      await eventually(
        async () => /2 options/.test((await page.locator(".variations-bar").textContent()) ?? ""),
        "…with a compare bar too",
      );
      const copyId = /"Headline — Option B" #\w+: Headline #(\w+)/.exec(lv.text)?.[1];
      check(!!copyId, "…listing the copy's id");
      await call("edit", { context: "Headline options", look: false, changes: [{ id: copyId ?? "", text: "Your second brain" }] });
      const kept = await call("variations", { context: "Headline options", keep: lopts[1], done: true });
      check(/Kept option B/.test(kept.text), "the agent can keep one when the person picks in chat");
      await eventually(
        () => filesWith("Your second brain").length === 1 && filesWith("data-variation-of").length === 0,
        "…the headline in the hero is now option B's",
      );
    });

    await test.step("entry points: right-click and quick actions ask the chat", async () => {
      await settle(page);
      await page.locator(".frame-label", { hasText: "Hero" }).click({ button: "right" });
      const tryItem = page.getByRole("menuitem", { name: "Try 3 variations" });
      await eventually(() => tryItem.isVisible(), "the right-click menu offers “Try 3 variations”");
      await page.keyboard.press("Escape");
      await page.keyboard.press(`${mod}+k`);
      const palette = page.getByRole("dialog", { name: "Quick actions" });
      await eventually(() => palette.isVisible(), "quick actions open");
      // The search field takes focus once the dialog is up: typing before that is lost.
      await expect(palette.getByRole("combobox")).toBeFocused();
      await page.keyboard.type("variations");
      await eventually(
        async () => (await palette.getByRole("option").first().textContent())?.includes("Try 3 variations") ?? false,
        "…and find “Try 3 variations”",
      );
      await page.keyboard.press("Enter");
      // No model is connected in this test, so the chat holds the message until one is.
      await eventually(
        async () =>
          (await page.locator(".chat-msg.is-notice", { hasText: 'Make 3 distinct variations of "Hero" side by side' }).count()) === 1,
        "it asks the chat for 3 variations of the selection",
      );
    });

    check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  } finally {
    await mcp.close().catch(() => {});
  }
});
