/**
 * Checks URL capture against a local fixture landing page:
 *   npx tsx packages/server/scripts/capture-test.ts [out-dir]
 * Serves scripts/fixtures/capture-page.html, captures it, checks the HTML,
 * loads it into a frame, renders the original page and the frame to PNGs in
 * out-dir (plus a diff image) and prints how many pixels differ. Also checks
 * the SSRF guard. Exits non-zero on any failure.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as Y from "yjs";
import { createFrame, parseHTML } from "@design/core";
import { captureUrl } from "../src/capture";
import { isPrivateAddress as isPrivateIp } from "../src/net";
import { closeRenderer, getBrowser, renderLayer } from "../src/render";

const MAX_DIFF = 3;
const out = resolve(process.argv[2] ?? join(tmpdir(), "design-capture-test"));
mkdirSync(out, { recursive: true });
const fixture = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures/capture-page.html"), "utf8");

let failures = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? "✔" : "✘"} ${what}`);
  if (!ok) failures++;
};
const rejects = async (p: Promise<unknown>, pattern: RegExp, what: string) => {
  try {
    await p;
    check(false, `${what} (no error)`);
  } catch (e) {
    check(pattern.test((e as Error).message), `${what}: ${(e as Error).message}`);
  }
};

const PHOTO = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="600" viewBox="0 0 960 600">
<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1e1b4b"/><stop offset="1" stop-color="#f97316"/></linearGradient></defs>
<rect width="960" height="600" fill="url(#sky)"/><circle cx="720" cy="140" r="60" fill="#fde68a"/>
<path d="M440 520 L480 220 L520 520 Z" fill="#e2e8f0"/><rect x="380" y="520" width="200" height="80" fill="#334155"/></svg>`;

const server = createServer((req, res) => {
  const path = (req.url ?? "/").split("?")[0];
  if (path === "/") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(fixture);
  } else if (path === "/fixture.css") {
    res.writeHead(200, { "content-type": "text/css" });
    res.end("footer span:first-child { letter-spacing: 0.02em; }");
  } else if (path === "/img/photo.svg") {
    res.writeHead(200, { "content-type": "image/svg+xml" });
    res.end(PHOTO);
  } else {
    res.writeHead(404);
    res.end();
  }
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

try {
  // --- SSRF guard
  await rejects(captureUrl(`${origin}/`), /private or local/, "refuses 127.0.0.1 without allowPrivate");
  await rejects(captureUrl(`http://localhost:${new URL(origin).port}/`), /private or local/, "refuses localhost");
  await rejects(captureUrl("http://[::1]/"), /private or local/, "refuses [::1]");
  await rejects(captureUrl("http://169.254.169.254/latest/meta-data/"), /private or local/, "refuses cloud metadata address");
  await rejects(captureUrl("file:///etc/passwd"), /only http\(s\) urls/i, "refuses file:///etc/passwd");
  await rejects(captureUrl("not a url"), /isn.t a valid url/i, "refuses garbage");
  const ranges: [string, boolean][] = [
    ["8.8.8.8", false], ["10.1.2.3", true], ["172.20.0.1", true], ["172.32.0.1", false], ["192.168.1.1", true],
    ["0.0.0.0", true], ["::ffff:127.0.0.1", true], ["::ffff:7f00:1", true], ["fd12::1", true], ["fe80::1", true],
    ["2606:4700::1111", false],
  ];
  check(ranges.every(([ip, priv]) => isPrivateIp(ip) === priv), "classifies private address ranges");

  // --- Capture
  const t0 = Date.now();
  const cap = await captureUrl(`${origin}/`, { allowPrivate: true });
  console.log(`captured in ${Date.now() - t0}ms: ${cap.width}×${cap.height}, ${cap.html.length} chars, background ${cap.background}`);
  if (cap.warnings.length) console.log(`warnings: ${cap.warnings.join(" | ")}`);
  writeFileSync(join(out, "capture.html"), cap.html);
  const { html } = cap;
  const tagOf = (text: string) => new RegExp(`<(\\w+)([^>]*)>(?:<[^>]*>)*${text}`).exec(html)?.[2] ?? "";

  check(cap.title === "Acme Rockets — Launch faster", `title: ${cap.title}`);
  check(cap.width === 1440 && cap.height > 1000, `size ${cap.width}×${cap.height}`);
  check(cap.background === "rgb(248, 250, 252)", `background: ${cap.background}`);
  check(html.includes("Added by JavaScript"), "JavaScript ran (runtime element captured)");
  check(!/<script|onsubmit|SECRET_HIDDEN_TEXT/i.test(html), "no scripts, handlers or hidden content");
  check(!/ (class|id)="/.test(html.replace(/<svg[\s\S]*?<\/svg>/g, "")), "no class or id attributes");
  check(/@font-face[^}]*Fixture Display[^}]*url\("http:\/\/127\.0\.0\.1:\d+\/fonts\/fixture-display\.woff2"\)/.test(html), "used @font-face captured with absolute URL");
  check(!html.includes("never-used"), "unused @font-face left out");
  check(/grid-template-columns: repeat\(3, 1fr\)/.test(html), "grid from the active media query (repeat(3, 1fr))");
  check(/linear-gradient\(135deg/.test(html), "hero gradient");
  check(/box-shadow: rgba\(15, 23, 42, 0\.08\) 0px 1px 3px 0px/.test(html) && /border-radius: 16px/.test(html), "card shadow and radius");
  check(/data-name="header\.site-header"[^>]*position: relative/.test(html), "sticky header became relative, named header.site-header");
  const badge = tagOf("Status: all systems go");
  check(/position: absolute/.test(badge) && /top: 84px/.test(badge) && /left: \d+/.test(badge), `fixed badge → absolute at its spot (${badge.trim().slice(0, 120)}…)`);
  check(/data-name="::before"[^>]*>★ <\/span>New in 2026/.test(html), "::before became a span");
  check(new RegExp(`<img[^>]*src="${origin}/img/photo\\.svg"[^>]*alt="Rocket on the pad"[^>]*width: 480px; height: 300px`).test(html), "img with absolute src, alt and size");
  check(/<svg[^>]*viewBox="0 0 24 24"[^>]*>[\s\S]*?stroke="rgb\(109, 40, 217\)"/.test(html) || /<svg[^>]*stroke="rgb\(109, 40, 217\)"/.test(html), "svg icon keeps CSS stroke as attribute");
  check(/<img data-name="canvas#chart" src="data:image\/webp;base64,[^"]{200,}" style="display: inline; width: 320px; height: 80px/.test(html), "script-drawn canvas captured as an image");
  check(/<input[^>]*type="email"[^>]*placeholder="you@company\.com"/.test(html), "input keeps type and placeholder");
  check(/max-width: 1120px/.test(html) && /margin: 0px auto/.test(html), "centered container keeps max-width and auto margins");
  check(new RegExp(`href="${origin}/pricing"`).test(html), "links are absolute");
  check(/(<span style="margin: 0px [\d.]+px 0px 0px">\w+\.?<\/span>){3}<span>Promise\.<\/span>/.test(html),
    "spaces between and at the edges of inline elements kept (as margin)");

  const parsed = parseHTML(html);
  check(parsed.warnings.length === 0, `parses cleanly${parsed.warnings.length ? `: ${parsed.warnings.join(", ")}` : ""}`);

  // --- Into a frame
  const doc = new Y.Doc();
  const { ids, warnings } = createFrame(doc, { name: cap.title, html, width: cap.width, height: cap.height, background: cap.background }, "test");
  check(ids.length === 1 && warnings.length === 0, `createFrame → ${ids[0]}${warnings.length ? ` (warnings: ${warnings.join(", ")})` : ""}`);

  // --- Render both and compare
  const browser = await getBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(`${origin}/`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const original = await page.screenshot({ fullPage: true, animations: "disabled" });
  const captured = (await renderLayer(doc, ids[0])).png;
  writeFileSync(join(out, "original.png"), original);
  writeFileSync(join(out, "captured.png"), captured);

  await page.setContent("<!doctype html><body></body>");
  await page.evaluate("globalThis.__name = (f) => f"); // tsx's keepNames helper, referenced by the function below
  const url = (png: Buffer) => `data:image/png;base64,${png.toString("base64")}`;
  const result = await page.evaluate(async ([a, b]) => {
    const load = (src: string) => new Promise<HTMLImageElement>((ok, fail) => {
      const img = new Image();
      img.onload = () => ok(img);
      img.onerror = fail;
      img.src = src;
    });
    const [ia, ib] = await Promise.all([load(a), load(b)]);
    const w = Math.max(ia.width, ib.width);
    const h = Math.max(ia.height, ib.height);
    const pixels = (img: HTMLImageElement) => {
      const c = new OffscreenCanvas(w, h).getContext("2d")!;
      c.drawImage(img, 0, 0);
      return c.getImageData(0, 0, w, h).data;
    };
    const pa = pixels(ia);
    const pb = pixels(ib);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const dc = canvas.getContext("2d")!;
    const diff = dc.createImageData(w, h);
    let differing = 0;
    for (let i = 0; i < pa.length; i += 4) {
      const d = Math.max(Math.abs(pa[i] - pb[i]), Math.abs(pa[i + 1] - pb[i + 1]), Math.abs(pa[i + 2] - pb[i + 2]), Math.abs(pa[i + 3] - pb[i + 3]));
      const gray = (pa[i] + pa[i + 1] + pa[i + 2]) / 3;
      const bad = d > 48;
      if (bad) differing++;
      diff.data.set(bad ? [255, 0, 0, 255] : [gray, gray, gray, 80], i);
    }
    dc.putImageData(diff, 0, 0);
    return { sizes: [ia.width, ia.height, ib.width, ib.height], percent: (differing / (w * h)) * 100, diff: canvas.toDataURL("image/png") };
  }, [url(original), url(captured)] as const);
  writeFileSync(join(out, "diff.png"), Buffer.from(result.diff.split(",")[1], "base64"));
  await ctx.close();

  const [ow, oh, cw, ch] = result.sizes;
  check(ow === cw && oh === ch, `same size: original ${ow}×${oh}, captured ${cw}×${ch}`);
  check(result.percent < MAX_DIFF, `pixel difference ${result.percent.toFixed(2)}% (limit ${MAX_DIFF}%)`);
  console.log(`images: ${join(out, "original.png")}, ${join(out, "captured.png")}, ${join(out, "diff.png")}`);
} catch (e) {
  console.error(e);
  failures++;
} finally {
  server.close();
  await closeRenderer();
}

console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
