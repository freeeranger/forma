/**
 * The fixtures every spec uses:
 *  - `server`: a fresh design server for this test (see server.ts);
 *  - `mcp` / `call`: an MCP client on it, and a shortcut that returns a tool's text;
 *  - `editor`: the page with the editor open on that server, connected and loaded;
 *  - `out`: this test's output folder (screenshots).
 *
 * And the helpers that keep scenario-style suites readable:
 *  - `check(ok, what)`: a soft assertion (the scenario carries on and reports every miss);
 *  - `eventually(pred, what)`: wait for something that takes time, then check it softly;
 *  - `settle(page)`: wait until the editor and the server agree and the view stopped moving.
 *    Use it after an action instead of sleeping.
 */
import { mkdirSync } from "node:fs";
import { test as base, expect, type ConsoleMessage, type Locator, type Page } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { startServer, type DesignServer, type ServerOptions } from "./server";

export { expect };

type ToolContent = { type: string; text?: string; data?: string; mimeType?: string };
export type Call = (name: string, args?: Record<string, unknown>) => Promise<string>;

/** Connect an MCP client (as `name`, which is how agents show up in the editor). */
export async function mcpClient(url: string, name = "claude-code") {
  const client = new Client({ name, version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`)));
  const raw = async (tool: string, args: Record<string, unknown> = {}) =>
    // Renders and reviews start a headless browser on first use: give busy machines room.
    (await client.callTool({ name: tool, arguments: args }, undefined, { timeout: 120_000 })) as {
      content: ToolContent[];
      isError?: boolean;
    };
  const call: Call = async (tool, args = {}) => (await raw(tool, args)).content.map((c) => c.text ?? "").join("\n");
  return { client, call, raw };
}

/** Wait until the editor and server agree and the view is still (`window.__formaSettled`, editor/src/doc.ts). */
export async function settle(page: Page) {
  await page.evaluate(async () => {
    const fn = (window as unknown as { __formaSettled?: () => Promise<void> }).__formaSettled;
    if (fn) await fn();
  });
}

/** An error in the page's console. Safari's word on a viewport setting that's there for Android isn't one. */
export const isError = (m: ConsoleMessage) => m.type() === "error" && !/"interactive-widget" not recognized/.test(m.text());

/** A soft check: reported, and the scenario goes on. */
export function check(ok: unknown, what: string) {
  expect.soft(!!ok, what).toBe(true);
}

/** Poll until `pred` holds (or `ms` pass), then check it softly. */
export async function eventually(pred: () => unknown | Promise<unknown>, what: string, ms = 5000) {
  const until = Date.now() + ms;
  let ok = false;
  for (;;) {
    // A predicate that throws (synchronously or not) means "not yet".
    ok = !!(await Promise.resolve()
      .then(pred)
      .catch(() => false));
    if (ok || Date.now() > until) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  check(ok, what);
}

/** Open the editor on a server and wait until it's connected and loaded. */
export async function openEditor(page: Page, url: string) {
  await page.goto(url);
  await page.waitForSelector(".status.is-on");
  await settle(page);
}

type Fixtures = {
  serverOptions: ServerOptions;
  server: DesignServer;
  mcp: Awaited<ReturnType<typeof mcpClient>>;
  call: Call;
  editor: Page;
  out: string;
};

export const test = base.extend<Fixtures>({
  serverOptions: [{}, { option: true }],
  server: async ({ serverOptions }, use, testInfo) => {
    const server = await startServer(serverOptions);
    await use(server);
    await server.stop();
    if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach("server log", { body: server.log(), contentType: "text/plain" });
  },
  mcp: async ({ server }, use) => {
    const m = await mcpClient(server.url);
    await use(m);
    await m.client.close().catch(() => {});
  },
  call: async ({ mcp }, use) => use(mcp.call),
  editor: async ({ page, server }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openEditor(page, server.url);
    await use(page);
    // Uncaught errors in the editor fail the test.
    expect.soft(errors, "no uncaught errors in the editor").toEqual([]);
  },
  // biome-ignore lint/correctness/noEmptyPattern: Playwright fixtures take their dependencies as a destructured first argument
  out: async ({}, use, testInfo) => {
    mkdirSync(testInfo.outputDir, { recursive: true });
    await use(testInfo.outputDir);
  },
});

/** Titles become data-tip once hovered (ui/Tooltip.tsx): match either. */
export const titled = (title: string, prefix = false) =>
  prefix ? `:is([title^="${title}"], [data-tip^="${title}"])` : `:is([title="${title}"], [data-tip="${title}"])`;

/** One of our selects (ui/select.tsx), by its title. */
export const combo = (title: string, prefix = false) => `[role="combobox"]${titled(title, prefix)}`;

/** Pick an option in one of our selects (ui/select.tsx) by its value: open it, click the option. */
export async function choose(select: Locator, value: string) {
  await select.click();
  await select.page().locator(`[role="option"][data-value="${value}"]`).click();
}

/** An element in any frame's shadow root, by CSS selector: its id, attributes, style and box. */
export async function inFrames(page: Page, sel: string) {
  return page.evaluate((sel) => {
    for (const h of document.querySelectorAll(".frame-host")) {
      const el = h.shadowRoot?.querySelector(sel) as HTMLElement | null;
      if (!el) continue;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        id: el.getAttribute("data-id") ?? "",
        html: el.outerHTML,
        style: el.getAttribute("style") ?? "",
        attrs: Object.fromEntries([...el.attributes].map((a) => [a.name, a.value])),
        x: r.x,
        y: r.y,
        w: r.width,
        h: r.height,
        display: cs.display,
        position: cs.position,
      };
    }
    return null;
  }, sel);
}
