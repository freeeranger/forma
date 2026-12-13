/**
 * Timings on a very large design (not a pass/fail e2e suite; budgets are generous so it only fails on big regressions):
 *   npx tsx packages/server/scripts/perf-large.ts <port> <scratch-dir> [out-dir] [--frames 200] [--layers 10000] [--pages 25] [--trace]
 * Generates designs with gen-large.ts and starts its own server (DESIGN_EDITOR_DIST picks the editor build).
 * Part 1, one page with every frame: load, pan and zoom, selecting (canvas, Layers panel, marquee), moving,
 * property edits, typing, the Layers panel tree, an MCP agent editing 50 layers with Follow AI on, save,
 * outline and search, memory; then checks that the windowed Layers tree still behaves (keys, reveal, rename).
 * Part 2, the same frames over many pages: load and page switching.
 * In the page: main-thread busy time (CDP), long tasks (PerformanceObserver), frame gaps (rAF), input-to-paint (Event Timing).
 * --trace writes a Chrome performance trace per part to the out dir.
 */
import { execSync, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { chromium, type CDPSession, type Page } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { generateLarge, type LargeDesign } from "./gen-large";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : undefined;
};
const positional = args.filter((a, i) => !a.startsWith("--") && !/^--(frames|layers|pages)$/.test(args[i - 1] ?? ""));
const [port = "7985", scratch = "/tmp/perf-large", out = scratch] = positional;
const TRACE = args.includes("--trace");
const FRAMES = flag("frames") ?? 200;
const LAYERS = flag("layers") ?? 10_000;
const PAGES = flag("pages") ?? 25;
const base = `http://localhost:${port}`;
/** The frame-timing probe the perf page installs. */
type Perf = { __perf: { start(): void; stop(): Record<string, number> } };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- server ----------
const tsx = createRequire(import.meta.url).resolve("tsx/cli");
const cli = join(import.meta.dirname, "../src/cli.ts");
let server: ChildProcess | null = null;
async function startServer(dir: string) {
  const env = {
    ...process.env,
    DESIGN_CONFIG_DIR: join(scratch, "cfg"),
    DESIGN_CLAUDE_BIN: join(import.meta.dirname, "../../../e2e/fixtures/fake-claude.mjs"), // never the real `claude`
  };
  const t0 = performance.now();
  server = spawn(process.execPath, [tsx, cli, dir, "--port", port], { env, stdio: ["ignore", "ignore", "inherit"] });
  for (let i = 0; i < 240; i++) {
    if (
      await fetch(`${base}/api/info`).then(
        (r) => r.ok,
        () => false,
      )
    )
      return performance.now() - t0;
    await sleep(250);
  }
  throw new Error("server didn't start");
}
async function stopServer() {
  if (!server) return;
  const exited = new Promise((r) => server!.once("exit", r));
  server.kill("SIGTERM");
  await exited;
  server = null;
}
/** The server's resident memory (tsx runs it in a child process, so find it by its port). */
const rssMB = () => {
  try {
    const pid = execSync(`ss -ltnpH "sport = :${port}"`, { encoding: "utf8" }).match(/pid=(\d+)/)![1];
    return Math.round(Number(readFileSync(`/proc/${pid}/status`, "utf8").match(/VmRSS:\s+(\d+)/)![1]) / 1024);
  } catch {
    return NaN; // not Linux
  }
};

// ---------- results ----------
type Row = { name: string; ms: number; budget: number; busy?: number; longTasks?: number; longMs?: number; maxGap?: number; inp?: number };
const rows: Row[] = [];
let over = 0;
/** Behavior checks along the way (a big design takes paths small ones don't, like the windowed Layers tree). */
function check(ok: boolean, what: string) {
  console.log(`${ok ? "✔" : "✘"} ${what}`);
  if (!ok) over++;
}
function report(r: Row) {
  rows.push(r);
  const ok = r.ms <= r.budget;
  if (!ok) over++;
  const extra =
    r.longTasks === undefined
      ? ""
      : `  busy ${Math.round(r.busy!)} ms  long tasks ${r.longTasks} (${Math.round(r.longMs!)} ms)  max frame ${Math.round(r.maxGap!)} ms${r.inp ? `  input→paint ${Math.round(r.inp)} ms` : ""}`;
  console.log(`${ok ? "✔" : "✘"} ${r.name.padEnd(44)} ${String(Math.round(r.ms)).padStart(6)} ms (budget ${r.budget})${extra}`);
}

// ---------- in-page instrumentation ----------
// A string, not a function: tsx would add helpers (__name) the page doesn't have.
const INSTRUMENT = `(() => {
  const s = { on: false, t0: 0, long: [], gaps: [], events: [], last: 0 };
  new PerformanceObserver((l) => { if (s.on) for (const e of l.getEntries()) s.long.push(e.duration); }).observe({ type: "longtask" });
  try {
    new PerformanceObserver((l) => { if (s.on) for (const e of l.getEntries()) s.events.push(e.duration); }).observe({ type: "event", durationThreshold: 16 });
  } catch {}
  const tick = (now) => {
    if (s.on && s.last) s.gaps.push(now - s.last);
    s.last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.__perf = {
    start() { Object.assign(s, { on: true, t0: performance.now(), long: [], gaps: [], events: [], last: 0 }); },
    stop() {
      s.on = false;
      return { ms: performance.now() - s.t0, longTasks: s.long.length, longMs: s.long.reduce((a, b) => a + b, 0), maxGap: Math.max(0, ...s.gaps), inp: Math.max(0, ...s.events) };
    },
  };
})();`;

/** Main-thread time spent on tasks so far (script, style, layout, paint), from Chrome's own counters. */
const sessions = new WeakMap<Page, CDPSession>();
async function busyMs(page: Page) {
  let cdp = sessions.get(page);
  if (!cdp) {
    cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");
    sessions.set(page, cdp);
  }
  const { metrics } = await cdp.send("Performance.getMetrics");
  return (metrics.find((m) => m.name === "TaskDuration")?.value ?? 0) * 1000;
}

/**
 * Run `fn` (which waits for its own effect) and report its time with what the page went through meanwhile:
 * main-thread busy time, long tasks, the longest gap between frames, the slowest input to paint.
 */
async function measure(page: Page, name: string, budget: number, fn: () => Promise<unknown>) {
  const busy0 = await busyMs(page);
  await page.evaluate(() => (window as unknown as Perf).__perf.start());
  await fn();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const r = await page.evaluate(() => (window as unknown as Perf).__perf.stop());
  report({ name, budget, busy: (await busyMs(page)) - busy0, ...r });
  return r;
}
/** Let pending work (renders, saves, the minimap's re-measure) finish before the next measurement. */
const settle = (page: Page, ms = 400) =>
  page.evaluate((ms) => new Promise((r) => setTimeout(() => requestAnimationFrame(() => r(null)), ms)), ms);

async function openEditor(page: Page, frames: number, label: string, budget: number) {
  const t0 = performance.now();
  await page.goto(base);
  await page.waitForSelector(".status.is-on", { timeout: 120_000 });
  const interactive = performance.now() - t0;
  await page.waitForFunction(
    (n) => {
      const hosts = document.querySelectorAll(".frame-host");
      return hosts.length >= n && [...hosts].every((h) => h.shadowRoot && h.shadowRoot.childElementCount > 1);
    },
    frames,
    { timeout: 120_000, polling: 50 },
  );
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  report({ name: `${label}: connected`, ms: interactive, budget });
  report({ name: `${label}: every frame rendered`, ms: performance.now() - t0, budget: budget * 2 });
}

const browser = await chromium.launch();
rmSync(scratch, { recursive: true, force: true });
mkdirSync(join(scratch, "cfg"), { recursive: true });
mkdirSync(out, { recursive: true });

async function newPage() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript({ content: INSTRUMENT });
  page.on("pageerror", (e) => console.log(`page error: ${e.message}`));
  return page;
}
async function connectMcp() {
  const mcp = new Client({ name: "perf", version: "0" });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
  const call = async (name: string, a: Record<string, unknown>) => {
    const r = (await mcp.callTool({ name, arguments: a })) as { isError?: boolean; content: { text?: string }[] };
    if (r.isError) throw new Error(`${name}: ${r.content.map((c) => c.text).join(" ")}`);
    return r.content.map((c) => c.text ?? "").join("\n");
  };
  return { mcp, call };
}

// ================= Part 1: one big page =================
const dir1 = join(scratch, "big.design");
const big: LargeDesign = generateLarge(dir1, { frames: FRAMES, layers: LAYERS });
console.log(`\n# One page: ${big.frames} frames, ${big.layers} layers`);
report({ name: "server start (load design)", ms: await startServer(dir1), budget: 15_000 });
console.log(`  server memory: ${rssMB()} MB`);
{
  const page = await newPage();
  const cdp = await page.context().newCDPSession(page);
  if (TRACE) await browser.startTracing(page, { path: join(out, "perf-one-page.json"), screenshots: false });
  await openEditor(page, big.frames, "load", 5000);
  await settle(page, 1000);
  const viewport = (await page.locator(".viewport").boundingBox())!;
  const cx = viewport.x + viewport.width / 2;
  const cy = viewport.y + viewport.height / 2;
  await page.mouse.move(cx, cy);

  // ---- camera ----
  await measure(page, "pan: 40 wheel steps (trackpad)", 8000, async () => {
    for (let i = 0; i < 40; i++) {
      await page.mouse.wheel(7, 11);
      await page.evaluate(() => new Promise(requestAnimationFrame));
    }
  });
  await measure(page, "zoom: 30 pinch steps", 8000, async () => {
    await page.keyboard.down("Control");
    for (let i = 0; i < 30; i++) {
      await page.mouse.wheel(0, i < 15 ? -6 : 6);
      await page.evaluate(() => new Promise(requestAnimationFrame));
    }
    await page.keyboard.up("Control");
  });
  await measure(page, "pan: drag with the middle button", 6000, async () => {
    await page.mouse.move(cx, cy);
    await page.mouse.down({ button: "middle" });
    for (let i = 1; i <= 30; i++) {
      await page.mouse.move(cx + i * 6, cy + i * 3);
      await page.evaluate(() => new Promise(requestAnimationFrame));
    }
    await page.mouse.up({ button: "middle" });
  });
  await settle(page);

  // ---- selecting ----
  await page.keyboard.press("Shift+1");
  await settle(page, 600);
  // Everything fits; the frames fill the width, so below them is empty canvas.
  const bottom = viewport.y + viewport.height - 6;
  await measure(page, "marquee over many frames", 5000, async () => {
    await page.mouse.move(viewport.x + 6, bottom);
    await page.mouse.down();
    for (let i = 1; i <= 20; i++) await page.mouse.move(viewport.x + 6 + i * 30, bottom - i * 30);
    await page.mouse.up();
  });
  console.log(`  (marquee selected ${await page.locator(".selection-box.is-member").count()})`);
  await settle(page);
  // The overlay follows every selected layer each frame: what that costs while nothing happens.
  await measure(page, "idle 1s with that selection (overlay)", 1500, () => sleep(1000));
  await page.keyboard.press("Escape");
  await settle(page);
  const frameRow = page.locator(`.layer-row[data-id="${big.firstFrame}"]`);
  await measure(page, "select a frame in the Layers panel", 1000, async () => {
    await frameRow.click();
    await page.waitForSelector(`.layer-row.is-selected[data-id="${big.firstFrame}"]`);
  });
  await settle(page);
  await measure(page, "zoom to the selection (Shift+2)", 1500, async () => {
    await page.keyboard.press("Shift+2");
    await sleep(500); // the glide
  });
  await settle(page, 600);
  const card = page.locator(`.frame-host >> [data-id="${big.cardIds[3]}"]`);
  const cardBox = (await card.boundingBox())!;
  await page.mouse.click(viewport.x + 6, bottom);
  await settle(page);
  await measure(page, "select a layer on the canvas (click)", 1000, async () => {
    await page.mouse.click(cardBox.x + cardBox.width / 2, cardBox.y + 6, { modifiers: ["Control"] });
    await page.waitForSelector(".selection-box");
  });
  await settle(page);

  // ---- editing ----
  const label = page.locator(`[data-frame-label="${big.firstFrame}"]`);
  const lb = (await label.boundingBox())!;
  await measure(page, "move a frame (drag its name, 20 steps)", 3000, async () => {
    await page.mouse.move(lb.x + 10, lb.y + lb.height / 2);
    await page.mouse.down();
    for (let i = 1; i <= 20; i++) {
      await page.mouse.move(lb.x + 10 + i * 4, lb.y + lb.height / 2 + i * 2);
      await page.evaluate(() => new Promise(requestAnimationFrame));
    }
    await page.mouse.up();
  });
  await settle(page, 800);
  const moved = (await card.boundingBox())!;
  await page.mouse.click(moved.x + moved.width / 2, moved.y + 6, { modifiers: ["Control"] });
  await settle(page);
  const opacity = page.locator('label.field:is([title="Opacity"], [data-tip="Opacity"]) input').first();
  if (await opacity.count()) {
    await measure(page, "edit a property (opacity, Enter)", 1000, async () => {
      await opacity.click();
      await opacity.fill("80");
      await opacity.press("Enter");
      // Ctrl+click picked the deepest layer under the pointer (the card's image).
      await page.waitForFunction(
        () => [...document.querySelectorAll(".frame-host")].some((h) => h.shadowRoot?.querySelector('[style*="opacity: 0.8"]')),
        null,
        { polling: "raf" },
      );
    });
  } else console.log("  (no opacity field found)");
  await settle(page);
  const nameField = page.locator(".layer-header input").first();
  if (await nameField.count()) {
    await measure(page, "type 20 characters in a panel field", 1500, async () => {
      await nameField.click();
      await page.keyboard.press("End");
      await page.keyboard.type(" quick brown fox ok!", { delay: 0 });
      await page.keyboard.press("Enter");
    });
  } else console.log("  (no name field found)");
  await settle(page);

  // ---- layers panel ----
  const tree = page.locator("[role=tree]");
  const rowsBefore = await page.locator(".layer-row").count();
  await measure(page, "Layers: expand 10 frames' first layers", 2500, async () => {
    for (let i = 0; i < 10; i++) {
      const row = page.locator(`.layer-row[aria-level="2"][aria-expanded="false"]`).first();
      if (!(await row.count())) break;
      await row.locator("button").first().click();
    }
  });
  console.log(`  (rows in the DOM: ${rowsBefore} → ${await page.locator(".layer-row").count()})`);
  await measure(page, "Layers: scroll the whole tree", 3000, async () => {
    await tree.evaluate(async (t) => {
      let el: HTMLElement | null = t as HTMLElement;
      while (el && !(el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
      if (!el) return;
      for (let y = 0; y < el.scrollHeight; y += 600) {
        el.scrollTop = y;
        await new Promise(requestAnimationFrame);
      }
      el.scrollTop = 0;
    });
  });
  await settle(page);

  // ---- an agent edits 50 layers (Follow AI is on by default) ----
  const { mcp, call } = await connectMcp();
  const ids = big.textIds.slice(-60, -10);
  await measure(page, "agent edits 50 layers (MCP edit, Follow AI)", 6000, async () => {
    await call("edit", { look: false, changes: ids.map((id, i) => ({ id, text: `Edited ${i}` })) });
    await page.waitForFunction(
      (id) => {
        for (const h of document.querySelectorAll(".frame-host")) {
          const el = h.shadowRoot?.querySelector(`[data-id="${id}"]`);
          if (el) return el.textContent === "Edited 49";
        }
        return false;
      },
      ids[49],
      { polling: 50 },
    );
    await sleep(800); // the follow glide and agent highlight
  });
  await settle(page, 600);

  // ---- server: save, outline, search, memory ----
  const file = join(dir1, "frames", `screen-${big.frames}.html`);
  const mtime = statSync(file).mtimeMs;
  const t0 = performance.now();
  await call("edit", { look: false, changes: [{ id: big.textIds[big.textIds.length - 1], text: "Saved?" }] });
  while (statSync(file).mtimeMs === mtime && performance.now() - t0 < 10_000) await sleep(20);
  report({ name: "server: edit until saved to disk", ms: performance.now() - t0, budget: 2000 });
  for (const [name, a] of [
    ["outline", {}],
    ["search", { query: "Card" }],
    ["search", { kind: "instance" }],
    ["search", { style: { property: "color", value: "#64748b" } }],
  ] as const) {
    const s = performance.now();
    await call(name, a);
    report({ name: `server: MCP ${name} ${JSON.stringify(a)}`, ms: performance.now() - s, budget: 3000 });
  }
  console.log(`  server memory: ${rssMB()} MB`);
  const heap = await cdp.send("Runtime.getHeapUsage");
  console.log(`  editor JS heap: ${Math.round(heap.usedSize / 1048576)} MB; DOM nodes: ${(await cdp.send("Memory.getDOMCounters")).nodes}`);
  await mcp.close();
  if (TRACE) await browser.stopTracing();

  // ---- the long Layers tree renders only the rows in view: it must still work like the whole tree ----
  console.log("\n# Layers tree checks");
  const rowsInView = (id: string) =>
    page.evaluate((id) => {
      const row = document.querySelector(`.layer-row[data-id="${id}"]`);
      const panel = document.querySelector("[role=tree]")?.closest("[role=tabpanel]");
      if (!row || !panel) return false;
      const r = row.getBoundingClientRect();
      const p = panel.getBoundingClientRect();
      return r.top >= p.top - 1 && r.bottom <= p.bottom + 1;
    }, id);
  const focusedRow = () => page.evaluate(() => document.activeElement?.closest(".layer-row")?.getAttribute("data-id") ?? null);
  check((await page.locator(".layer-row").count()) < 200, "only the rows in view are in the DOM");
  await page
    .locator(".minimap-frame")
    .nth(big.frames - 20)
    .click();
  await sleep(600);
  const far = await page.locator(".layer-row.is-selected").first().getAttribute("data-id");
  check(!!far && (await rowsInView(far)), "selecting a far frame (minimap) scrolls its row into view");
  await page.locator(`.layer-row[data-id="${far}"]`).focus();
  await page.keyboard.press("End");
  await sleep(300);
  const last = await focusedRow();
  check(
    !!last && (await page.locator(`.layer-row.is-selected[data-id="${last}"]`).count()) === 1 && (await rowsInView(last)),
    "End selects and focuses the last row",
  );
  await page.keyboard.press("Home");
  await sleep(300);
  const top = await focusedRow();
  check(top === big.firstFrame && (await rowsInView(top)), "Home goes back to the first row");
  await page
    .locator(".minimap-frame")
    .nth(big.frames - 40)
    .click();
  await sleep(600);
  await page.locator(".viewport").focus();
  await page.keyboard.press("F2");
  await sleep(300);
  check((await page.locator(".layer-rename").count()) === 1, "F2 on the canvas renames a far frame in the tree");
  await page.keyboard.press("Escape");
  await page.context().close();
}
await stopServer();

// ================= Part 2: many pages =================
const dir2 = join(scratch, "pages.design");
const paged = generateLarge(dir2, { frames: FRAMES, layers: LAYERS, pages: PAGES });
console.log(`\n# ${paged.pages} pages: ${paged.frames} frames, ${paged.layers} layers`);
report({ name: "server start (load design)", ms: await startServer(dir2), budget: 15_000 });
{
  const page = await newPage();
  await openEditor(page, Math.ceil(paged.frames / paged.pages) - 1, "load", 5000);
  await settle(page, 600);
  const pageRows = page.locator('[aria-label="Pages and layers"] li');
  const n = await pageRows.count();
  await measure(page, `switch pages ×${Math.min(10, n - 1)}`, 3000, async () => {
    for (let i = 1; i <= Math.min(10, n - 1); i++) {
      await pageRows.nth(i).click();
      await page.waitForFunction(
        () =>
          document.querySelectorAll(".frame-host").length > 0 &&
          [...document.querySelectorAll(".frame-host")].every((h) => (h.shadowRoot?.childElementCount ?? 0) > 1),
      );
    }
  });
  await page.context().close();
}
await stopServer();
await browser.close();

console.log(`\n${over ? `${over} over budget or failed` : "all within budget"}`);
process.exit(over ? 1 : 0);
