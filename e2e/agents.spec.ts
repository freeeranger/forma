/**
 * How agents and people work together: an MCP agent's task shows in the editor while it works
 * and ends with done; a task's edits are one "Undo AI" step; show brings layers into view; the
 * brief round-trips between agent, editor and design.md; token modes and themes; search, inspect
 * and duplicate; prompts; gap reports (report_gap writes to the server's DESIGN_CONFIG_DIR).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { check, eventually, settle, test } from "./support/fixtures";

type Out = { text: string; images: number; isError: boolean };

/** An agent named and sent like Claude Code (the editor shows "Claude Code"). */
const it = test.extend<{ agent: { client: Client; call: (name: string, args?: Record<string, unknown>) => Promise<Out> } }>({
  agent: async ({ server }, use) => {
    const client = new Client({ name: "claude-code", version: "1" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), {
        requestInit: { headers: { "user-agent": "claude-code/9 (e2e)" } },
      }),
    );
    const call = async (name: string, args: Record<string, unknown> = {}): Promise<Out> => {
      const r = (await client.callTool({ name, arguments: args }, undefined, { timeout: 120_000 })) as {
        content: { type: string; text?: string }[];
        isError?: boolean;
      };
      return {
        text: r.content.map((c) => c.text ?? "").join("\n"),
        images: r.content.filter((c) => c.type === "image").length,
        isError: !!r.isError,
      };
    };
    await use({ client, call });
    await client.close().catch(() => {});
  },
});

it.use({ viewport: { width: 1400, height: 860 } });

it("agents and people working together", async ({ server, agent, editor: page, out }) => {
  const { call } = agent;
  const dir = server.design;
  // A file can vanish between the check and the read while the server rewrites it: read as missing then.
  const read = (rel: string) => {
    try {
      return readFileSync(join(dir, rel), "utf8");
    } catch {
      return "";
    }
  };
  const readFramesText = () => {
    const meta = JSON.parse(read("design.json") || '{"frames":[]}') as { frames: { file: string }[] };
    return meta.frames.map((f) => read(f.file)).join("\n");
  };
  const wait = (pred: () => unknown, what: string) => eventually(pred, what, 6000);
  const status = page.locator(".agent-status");
  const toastText = async () =>
    (await page
      .locator(".toast")
      .textContent({ timeout: 500 })
      .catch(() => "")) ?? "";

  const TASK = "Design a pricing page for a note-taking app";
  let frame = "",
    plan = "",
    title = "";

  await it.step("a task: status while working, one undo step, done", async () => {
    const drawn = await call("draw", {
      context: TASK,
      html: `<div data-name="Pricing" style="width: 1200px; padding: 64px; display: flex; flex-direction: column; gap: 32px; font-family: 'DM Sans', sans-serif">
    <h1 data-name="Title" style="font-size: 48px">Simple pricing</h1>
    <div data-name="Plans" style="display: flex; gap: 24px">
      <div data-name="Plan" style="flex: 1; padding: 32px; border: 1px solid #e5e7eb; border-radius: 16px"><h2 style="font-size: 24px">Free</h2><p>For trying it out</p><span data-icon="lucide:check" style="width: 20px; color: #16a34a"></span></div>
    </div>
  </div>`,
    });
    check(!drawn.isError && drawn.images >= 1, "draw answers with a picture");
    check(/Drew 1 frame: "Pricing" #\w+/.test(drawn.text) && /Plan #\w+/.test(drawn.text), "…and the ids of named layers");
    check(/Imported the font "DM Sans"/.test(drawn.text), "a Google font used by name is imported automatically");
    frame = /"Pricing" #(\w+)/.exec(drawn.text)![1];
    plan = /Plan #(\w+)/.exec(drawn.text)![1];
    title = /Title #(\w+)/.exec(drawn.text)![1];
    await wait(
      async () => (await status.textContent({ timeout: 500 }))?.includes(TASK) ?? false,
      "the editor shows what the agent is working on",
    );
    await page.screenshot({ path: join(out, "agents-status.png") });

    const edited = await call("edit", {
      context: TASK,
      changes: [
        { id: plan, style: { background: "#f5f3ff", "border-color": "#7c3aed" } },
        { id: title, text: "Pricing that grows with you" },
      ],
    });
    check(/Changed 2 layers/.test(edited.text) && edited.images >= 1, "edit changes several layers in one call and answers with a picture");
    await call("duplicate", { context: TASK, ids: [plan], count: 2 });
    await call("edit", { context: TASK, changes: [{ id: title, style: { "letter-spacing": "-0.02em" } }], done: true, look: false });
    await wait(async () => (await status.count()) === 0, "done: the status goes away");
    await wait(
      async () =>
        /^Undo Claude Code: Design a pricing page/.test(
          (await page
            .locator(".agent-undo button")
            .first()
            .evaluate((el) => el.getAttribute("title") ?? el.getAttribute("data-tip"), undefined, { timeout: 500 })) ?? "",
        ),
      "the task is one undo step, labeled with its context",
    );
    await page.locator(".agent-undo button").first().click();
    await wait(
      () => !/Pricing that grows/.test(JSON.stringify(read("design.json")) + readFramesText()),
      "one Undo AI undoes the whole task (edits and duplicates)",
    );
    await page.getByRole("button", { name: "Redo AI change" }).click();
    await wait(() => /Pricing that grows/.test(readFramesText()), "…and Redo brings it back");
    check(/<svg[^>]*data-name="check"/.test(readFramesText()), "data-icon became an inline SVG icon");
    check((readFramesText().match(/data-name="Plan"/g) ?? []).length === 3, "duplicate count: 2 made two copies");
  });

  await it.step("reading tools", async () => {
    const outline = await call("outline");
    check(
      /frame "Pricing" #\w+ 1200×\d+ \(grows\)/.test(outline.text) && /h1 "Title" #\w+ \d+×\d+/.test(outline.text),
      "outline shows real sizes",
    );
    check(/The person is viewing page "Page 1"/.test(outline.text), "outline says what the person is viewing");
    const found = await call("search", { query: "free" });
    check(/text "h2" #\w+ <h2>.*“Free”/.test(found.text), "search finds layers by their text");
    const byColor = await call("search", { style: { property: "border", value: "#7C3AED" } });
    check(/3 matches/.test(byColor.text), "search by style value matches colors in any spelling");
    await call("draw", {
      parent: plan,
      context: "Check the review",
      html: `<p data-name="Tiny" style="font-size: 9px; color: #ddd">Fine print</p>`,
      look: false,
    });
    const insp = await call("inspect", { id: frame });
    check(/contrast/.test(insp.text) && /text is 9px/.test(insp.text), "inspect finds contrast and tiny text problems");
    check(/Fonts: DM Sans/.test(insp.text), "inspect lists the fonts in use");
    const tiny = /"Tiny" #(\w+)/.exec((await call("search", { query: "fine print" })).text)![1];
    const fixed = await call("edit", {
      context: "Check the review",
      changes: [{ id: tiny, style: { "font-size": "13px", color: "#6b7280" } }],
      done: true,
    });
    check(!/text is 9px/.test(fixed.text) && !fixed.isError, "after the fix the review no longer reports it");
  });

  await it.step("show", async () => {
    const p2 = /Created "Archive" #(\w+)/.exec((await call("edit_pages", { create: ["Archive"] })).text)![1];
    const other = /Drew 1 frame: "Old" #(\w+)/.exec(
      (await call("draw", { page: p2, html: `<div data-name="Old" style="width: 400px"><p data-name="Note">old</p></div>`, look: false }))
        .text,
    )![1];
    await call("show", { ids: [other], note: "Here's the old version" });
    await wait(
      async () => (await page.locator(".page-row.is-current").textContent({ timeout: 500 }))?.includes("Archive") ?? false,
      "show switches the editor to the layer's page",
    );
    await wait(
      async () => (await page.locator(".layer-row.is-selected").first().textContent({ timeout: 500 }))?.includes("Old") ?? false,
      "…and selects it",
    );
    await wait(async () => /Here's the old version/.test(await toastText()), "…with the agent's note");
    await page.locator(".page-btn", { hasText: "Page 1" }).click();
    await settle(page);
  });

  await it.step("brief", async () => {
    await call("set_brief", { text: "# Notes app\nCalm, focused, lots of whitespace." });
    await wait(() => read("design.md").includes("Calm, focused"), "set_brief writes design.md");
    await page.getByRole("button", { name: /main menu/i }).click();
    await page.getByRole("menuitem", { name: "Design brief…" }).click();
    const brief = page.getByRole("dialog", { name: "Design brief" });
    await wait(
      async () => (await brief.getByRole("textbox").inputValue({ timeout: 500 })).includes("Calm, focused"),
      "the editor's brief dialog shows it",
    );
    await brief.getByRole("textbox").fill("# Notes app\nCalm, focused. Accent: violet.");
    await brief.getByRole("button", { name: "Save" }).click();
    await wait(async () => (await call("brief")).text.includes("Accent: violet"), "a brief edited in the editor is what agents read");
    check(/Design brief: 2 lines/.test((await call("outline")).text), "outline mentions the brief");
  });

  await it.step("token modes and themes", async () => {
    await call("set_tokens", {
      set: [
        { name: "--surface", value: "#ffffff" },
        { name: "--surface", value: "#0b0b0f", mode: "dark" },
      ],
      look: false,
    });
    await call("edit", { changes: [{ id: frame, style: { background: "var(--surface)" }, theme: "dark" }], look: false, done: true });
    check(/--surface: #ffffff · dark: #0b0b0f/.test((await call("tokens")).text), "tokens lists values per mode");
    await wait(
      async () =>
        (await page.evaluate((id) => {
          const host = [...document.querySelectorAll<HTMLElement>(".frame-host")].find((h) =>
            h.shadowRoot?.querySelector(`[data-id="${id}"]`),
          );
          const el = host?.shadowRoot?.querySelector<HTMLElement>(`[data-id="${id}"]`);
          return el ? getComputedStyle(el).backgroundColor : "";
        }, frame)) === "rgb(11, 11, 15)",
      "a frame with theme dark uses the dark values on the canvas",
    );
    await page.getByRole("tab", { name: "Variables" }).click();
    await wait(async () => (await page.getByLabel("Mode", { exact: true }).count()) === 1, "the Variables panel offers the modes");
    await page.getByLabel("Mode", { exact: true }).selectOption("dark");
    await settle(page);
    await page.screenshot({ path: join(out, "agents-modes.png") });
    await page.getByRole("tab", { name: "Layers" }).click();
  });

  await it.step("prompts, guide, gaps, finish", async () => {
    const prompts = await agent.client.listPrompts();
    check(
      ["design_screen", "review", "responsive"].every((n) => prompts.prompts.some((p) => p.name === n)),
      "MCP prompts are offered (design_screen, review, responsive)",
    );
    check(/Typography/.test((await call("guide", { topic: "typography" })).text), "guide topics are readable");
    await call("report_gap", { need: "e2e: I needed a blur filter tool" });
    const gaps = join(server.config, "agent-gaps.log");
    await wait(
      () => existsSync(gaps) && readFileSync(gaps, "utf8").includes("blur filter"),
      "report_gap records the gap in agent-gaps.log",
    );
    await call("edit", { context: "Last touch", changes: [{ id: title, style: { color: "#111827" } }], look: false });
    await wait(async () => (await status.textContent({ timeout: 500 }))?.includes("Last touch") ?? false, "a new task shows again");
    await call("finish", { summary: "Polished the pricing page" });
    await wait(
      async () => (await status.count()) === 0 && /Polished the pricing page/.test(await toastText()),
      "finish ends it and tells the person",
    );
  });
});
