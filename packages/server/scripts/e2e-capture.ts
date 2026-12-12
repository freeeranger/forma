/**
 * End-to-end checks for URL capture keeping its web fonts. Starts its own
 * design server (from source) and a fixture site on port+1:
 *   npx tsx packages/server/scripts/e2e-capture.ts <port> <scratch-dir> <out-dir>
 * The fixture serves its font without CORS headers, as many sites do, so a
 * capture that only links the font loses it in the editor. Checks that the
 * capture copies the font into assets/fonts/, points the @font-face at the copy
 * (keeping the original URL after it), skips files that aren't fonts or that the
 * page never requested, fetches each file once, and that the editor and an
 * agent's inspect both render the text in that font.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { chromium } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const [port = "7890", scratch = "", out = "."] = process.argv.slice(2);
if (!scratch) throw new Error("usage: e2e-capture.ts <port> <scratch-dir> <out-dir>");
const base = `http://localhost:${port}`;
const sitePort = Number(port) + 1;
const site = `http://localhost:${sitePort}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? "✔" : "✘"} ${what}`);
  if (!ok) failures++;
};

// ---------- the fixture site ----------

const FONT = readFileSync(join(import.meta.dirname, "fixtures/capture-box.woff2"));
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Fonts fixture</title><style>
@font-face { font-family: "Capture Box"; font-weight: 400; src: url("/fonts/box.woff2") format("woff2"), url("/fonts/box.woff") format("woff"); }
@font-face { font-family: "Capture Box"; font-weight: 700; src: url("/fonts/box.woff2?bold") format("woff2"); }
@font-face { font-family: "Capture Box"; src: url("/fonts/cyrillic.woff2") format("woff2"); unicode-range: U+0400-04FF; }
@font-face { font-family: "Fake Face"; src: url("/fonts/fake.woff2") format("woff2"); }
body { margin: 0; padding: 40px; font: 16px/1.4 sans-serif; }
h1 { font: 700 40px/1.2 "Capture Box", sans-serif; margin: 0 0 16px; }
p.box { font-family: "Capture Box", sans-serif; }
p.fake { font-family: "Fake Face", serif; }
</style></head><body>
<h1 id="title">Hello fonts</h1><p class="box">Regular weight</p><p class="fake">Not really a font</p>
</body></html>`;
const fetched: Record<string, number> = {};
const siteServer = createServer((req, res) => {
  const path = req.url ?? "/";
  // Count the server's own downloads (the capture browser requests these too).
  if (req.headers["user-agent"] === "design-canvas") fetched[path] = (fetched[path] ?? 0) + 1;
  // No access-control-allow-origin anywhere: other origins can't load these fonts.
  if (path === "/") return void res.writeHead(200, { "content-type": "text/html" }).end(PAGE);
  if (path.startsWith("/fonts/box.woff2") || path === "/fonts/cyrillic.woff2") return void res.writeHead(200, { "content-type": "font/woff2" }).end(FONT);
  if (path === "/fonts/fake.woff2") return void res.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><p>Not found</p>");
  res.writeHead(404).end();
});
await new Promise<void>((r) => siteServer.listen(sitePort, "127.0.0.1", r));

// ---------- the design server ----------

rmSync(scratch, { recursive: true, force: true });
mkdirSync(scratch, { recursive: true });
mkdirSync(out, { recursive: true });
const dir = join(scratch, "d.design");
const tsx = createRequire(import.meta.url).resolve("tsx/cli");
const server = spawn(process.execPath, [tsx, join(import.meta.dirname, "../src/cli.ts"), dir, "--port", port], {
  stdio: ["ignore", "pipe", "pipe"],
  env: {
    ...process.env,
    DESIGN_CONFIG_DIR: join(scratch, "cfg"),
    DESIGN_CLAUDE_BIN: join(import.meta.dirname, "fixtures/fake-claude.mjs"),
  },
});
let serverLog = "";
server.stdout.on("data", (d) => (serverLog += d));
server.stderr.on("data", (d) => (serverLog += d));
for (let i = 0; i < 80 && !(await fetch(`${base}/api/info`).then((r) => r.ok).catch(() => false)); i++) await sleep(250);

const browser = await chromium.launch();
try {
  // Captured from the editor's Import dialog route.
  const res = await fetch(`${base}/api/capture`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({ url: `${site}/` }),
  });
  const cap = (await res.json()) as { id?: string; warnings?: string[]; error?: string };
  check(res.ok && !!cap.id, `capture succeeds (${cap.error ?? cap.id})`);
  console.log(`  warnings: ${JSON.stringify(cap.warnings)}`);

  const fontsDir = join(dir, "assets", "fonts");
  let frameHtml = "";
  for (let i = 0; i < 40 && !frameHtml.includes("../assets/fonts/"); i++) {
    await sleep(250);
    frameHtml = existsSync(join(dir, "frames"))
      ? readdirSync(join(dir, "frames")).map((f) => readFileSync(join(dir, "frames", f), "utf8")).join("\n")
      : "";
  }
  const files = existsSync(fontsDir) ? readdirSync(fontsDir) : [];
  check(files.length === 1 && files[0].endsWith(".woff2"), `the font is copied once into assets/fonts/ (${files.join(", ")})`);
  check(!!files[0] && readFileSync(join(fontsDir, files[0])).equals(FONT), "the copy has the font's bytes");
  const local = `url("../assets/fonts/${files[0]}") format("woff2")`;
  const faces = [...frameHtml.matchAll(/@font-face\s*\{[^}]*\}/g)].map((m) => m[0]);
  const regular = faces.find((f) => f.includes("box.woff2\"") && /font-weight:\s*400/.test(f)) ?? "";
  check(regular.includes(`src: ${local}, url("${site}/fonts/box.woff2")`), "the @font-face loads the local copy first and keeps the original URL");
  check(faces.some((f) => f.includes("box.woff2?bold") && f.includes(local)), "a second rule for the same bytes reuses the copy");
  check(faces.some((f) => f.includes("cyrillic.woff2") && !f.includes("../assets/")), "a subset the page never requested stays linked");
  check(faces.some((f) => f.includes("fake.woff2") && !f.includes("../assets/")), "a file that isn't a font isn't copied");
  check((cap.warnings ?? []).some((w) => /Couldn't copy 1 font file/.test(w)), "the capture warns about the font it couldn't copy");
  check(fetched["/fonts/box.woff2"] === 1 && fetched["/fonts/box.woff2?bold"] === 1, `each font URL is downloaded once (${JSON.stringify(fetched)})`);

  const assetRes = await fetch(`${base}/assets/fonts/${files[0]}`);
  check(assetRes.ok && assetRes.headers.get("content-type") === "font/woff2", "the design server serves the copy as font/woff2");

  // The editor: the copy loads (the site's own URL can't, no CORS), and the heading is set in it.
  for (const scheme of ["light", "dark"] as const) {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 }, colorScheme: scheme });
    const page = await ctx.newPage();
    await page.goto(base);
    await page.locator(".frame-host").first().waitFor({ timeout: 15_000 });
    if (scheme === "light") {
      await page.waitForFunction(() => [...document.fonts].some((f) => f.family.replace(/"/g, "") === "Capture Box" && f.status === "loaded"), null, { timeout: 10_000 })
        .then(() => check(true, "the editor loads the captured font"), () => check(false, "the editor loads the captured font"));
      const ratio = await page.evaluate(() => {
        for (const host of document.querySelectorAll(".frame-host")) {
          const h1 = host.shadowRoot?.querySelector("h1");
          if (!h1) continue;
          const range = document.createRange();
          range.selectNodeContents(h1);
          return range.getBoundingClientRect().width / h1.getBoundingClientRect().height;
        }
        return 0;
      });
      // Every glyph in the fixture font is a 1em-wide box: "Hello fonts" is ~10.4em, a system font ~5em.
      check(ratio > 7, `the heading renders in the captured font (width/height ${ratio.toFixed(1)})`);
      const direct = await page.evaluate((url) => new FontFace("Direct", `url(${url})`).load().then(() => "loaded", () => "blocked"), `${site}/fonts/box.woff2`);
      check(direct === "blocked", "control: the site's own font URL doesn't load in the editor (no CORS)");
    }
    await page.screenshot({ path: join(out, `capture-fonts-${scheme}.png`) });
    await ctx.close();
  }

  // An agent's capture (MCP) and inspect: same copy, no refetch, and the font counts as loaded.
  const mcp = new Client({ name: "e2e-capture", version: "0" });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
  const call = async (name: string, args: Record<string, unknown>) =>
    ((await mcp.callTool({ name, arguments: args })) as { content: { text?: string }[] }).content.map((c) => c.text ?? "").join("\n");
  const again = await call("capture_url", { url: `${site}/` });
  check(/\b(id|frame)\b/i.test(again), "an agent can capture the same page");
  check(fetched["/fonts/box.woff2"] === 1, "capturing the same site again doesn't refetch the font");
  check(readdirSync(fontsDir).length === 1, "…and doesn't duplicate the file");
  const inspect = await call("inspect", { id: cap.id ?? "" });
  const fontsLine = /Fonts: .*/.exec(inspect)?.[0] ?? "";
  check(/capture box/i.test(fontsLine) && !/capture box \(NOT loaded\)/i.test(fontsLine), `inspect renders with the font loaded (${fontsLine})`);
  await mcp.close();
} finally {
  await browser.close();
  server.kill();
  siteServer.close();
}
if (failures) console.log(serverLog.slice(-3000));
console.log(failures ? `\n${failures} check(s) failed` : "\nall capture checks passed");
process.exit(failures ? 1 : 0);
