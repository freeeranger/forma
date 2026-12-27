/**
 * Keeping the editor, the server and the files in agreement. Starts (and restarts) its own local
 * server, from source, on a fresh design:
 * - A second server on the same folder refuses to start.
 * - A frame file edited on disk while someone edits in the editor: both edits survive, and the
 *   editor says the file was reloaded.
 * - The server restarting: a tab with nothing unsent reloads quietly; a tab with edits made while
 *   it was down offers them on the clipboard, and pasting after the reload brings them back.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { check, eventually, expect, mcpClient, settle, test } from "./support/fixtures";
import { FAKE_CLAUDE, freePortPair, scratchDir, SERVER_PKG, startServer, type DesignServer } from "./support/server";

test("disk edits merge live, restarts keep unsent edits", async ({ browser, out }, testInfo) => {
  const port = await freePortPair();
  const scratch = scratchDir("forma-e2e-sync");
  const dir = join(scratch, "d.forma");
  const cfg = join(scratch, "cfg");
  mkdirSync(cfg, { recursive: true });
  // The same folder, config and port every time, so a restart is the same server coming back.
  const start = () => startServer({ fromSource: true, design: dir, port, env: { FORMA_CONFIG_DIR: cfg } });
  const frames = () =>
    readdirSync(join(dir, "frames"))
      .map((f) => readFileSync(join(dir, "frames", f), "utf8"))
      .join("\n");

  let server: DesignServer = await start();
  const log: string[] = [];
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 }, permissions: ["clipboard-read", "clipboard-write"] });
  try {
    const mcp = await mcpClient(server.url, "e2e-sync");
    const drawn = await mcp.raw("draw", {
      look: false,
      html: `<div data-name="Docs" style="width: 600px"><h1 data-name="Title">Docs</h1><p data-name="Body">Body</p></div>`,
    });
    if (drawn.isError) throw new Error(`draw failed: ${JSON.stringify(drawn.content)}`);
    await mcp.client.close();
    // The frame file is written on autosave.
    await expect
      .poll(() => {
        try {
          return /data-name="Body"/.test(frames());
        } catch {
          return false;
        }
      })
      .toBe(true);

    await test.step("one server per folder", async () => {
      const tsx = createRequire(join(SERVER_PKG, "package.json")).resolve("tsx/cli");
      const second = spawnSync(process.execPath, [tsx, join(SERVER_PKG, "src/cli.ts"), dir, "--port", String(port + 1)], {
        env: { ...process.env, FORMA_CONFIG_DIR: cfg, FORMA_CLAUDE_BIN: FAKE_CLAUDE },
        encoding: "utf8",
        timeout: 30_000,
      });
      check(
        second.status === 1 && /already open in another Forma server: http:\/\/localhost:\d+/.test(second.stderr),
        "a second server on the same folder refuses to start and says where the first one is",
      );
    });

    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(server.url);
    await page.waitForSelector(".status.is-on");
    await settle(page);
    const editText = async (name: string, text: string) => {
      await page.locator(`.frame-host [data-name="${name}"]`).dblclick();
      await page.keyboard.press("Control+a");
      await page.keyboard.type(text);
      await page.keyboard.press("Enter");
    };

    await test.step("a frame file edited on disk while someone edits in the editor", async () => {
      const file = join(dir, "frames", readdirSync(join(dir, "frames")).find((f) => /^[^.].*\.html$/.test(f))!);
      const onDisk = readFileSync(file, "utf8");
      writeFileSync(file, onDisk.replace(">Body<", ">Edited on disk<"));
      await editText("Title", "Arrival Documents");
      await eventually(
        () => /Arrival Documents/.test(frames()) && /Edited on disk/.test(frames()),
        "an edit in the editor and an edit to the file at the same time both survive, on disk",
        8000,
      );
      await eventually(
        async () => (await page.locator(".frame-host").getByText("Edited on disk").count()) === 1,
        "the editor shows the file's change",
        8000,
      );
      check((await page.locator(".frame-host").getByText("Arrival Documents").count()) === 1, "…and keeps its own");
      await eventually(
        async () => /changed outside the editor and reloaded/.test((await page.locator(".toast").allTextContents()).join("\n")),
        "the editor says the file was reloaded",
        8000,
      );
    });

    await test.step("restart with nothing unsent: a quiet reload", async () => {
      let reloaded = false;
      const onLoad = () => (reloaded = true);
      page.on("load", onLoad);
      log.push(server.log());
      await server.stop();
      server = await start();
      await eventually(
        async () => reloaded && (await page.locator(".status.is-on").count()) === 1,
        "after a restart the tab reconnects (reloading itself)",
        20_000,
      );
      page.off("load", onLoad);
      await settle(page);
      check((await page.getByRole("alertdialog").count()) === 0, "with nothing unsent there's nothing to ask");
      check((await page.locator(".frame-host").getByText("Arrival Documents").count()) === 1, "the design is as saved");
    });

    await test.step("restart with edits made while the server was down", async () => {
      log.push(server.log());
      await server.stop();
      await eventually(async () => (await page.locator(".status.is-on").count()) === 0, "the editor notices the server is gone", 8000);
      await editText("Title", "Edited while offline");
      server = await start();
      const dialog = page.getByRole("alertdialog", { name: "The Forma server restarted" });
      await eventually(() => dialog.isVisible(), "edits made while the server was down aren't silently dropped: the editor asks", 20_000);
      await page.screenshot({ path: join(out, "sync-restart-dialog.png") });
      check(!/Edited while offline/.test(frames()), "(they never reached the server)");
      await Promise.all([page.waitForEvent("load"), dialog.getByRole("button", { name: "Copy my version and reload" }).click()]);
      await page.waitForSelector(".status.is-on", { timeout: 20_000 });
      await settle(page);
      await page.locator(".viewport").click({ position: { x: 8, y: 8 } });
      await page.keyboard.press("Control+v");
      await eventually(
        () => /Edited while offline/.test(frames()),
        "pasting after the reload brings the offline edits back as a frame",
        8000,
      );
    });

    check(errors.length === 0, `no page errors${errors.length ? `: ${errors[0]}` : ""}`);
  } finally {
    if (testInfo.errors.length)
      await ctx
        .pages()[0]
        ?.screenshot({ path: join(out, "sync-failure.png") })
        .catch(() => {});
    await ctx.close();
    await server.stop();
    if (testInfo.errors.length)
      await testInfo.attach("server log", { body: [...log, server.log()].join("\n---- restart ----\n"), contentType: "text/plain" });
  }
});
