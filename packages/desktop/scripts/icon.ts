/**
 * Renders build/icon.svg to build/icon.png (1024px, transparent), which electron-builder turns into the
 * macOS, Windows and Linux icons. Run after changing the SVG:  npx tsx scripts/icon.ts
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const build = resolve(dirname(fileURLToPath(import.meta.url)), "../build");
const svg = readFileSync(join(build, "icon.svg"), "utf8");
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block}</style>${svg}`);
await page.locator("svg").screenshot({ path: join(build, "icon.png"), omitBackground: true });
await browser.close();
console.log("desktop: build/icon.png");
