/**
 * Renders build/icon.svg to build/icon.png (1024px, transparent), which electron-builder turns into the
 * macOS and Windows icons, and to build/icons/<n>x<n>.png for Linux. Linux needs the set: the icon theme
 * (hicolor) has no 1024px folder, so a lone 1024px icon is never found and the dock shows a blank gear.
 * Run after changing the SVG:  npx tsx scripts/icon.ts
 */
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const build = resolve(dirname(fileURLToPath(import.meta.url)), "../build");
const svg = readFileSync(join(build, "icon.svg"), "utf8");
const browser = await chromium.launch();
const page = await browser.newPage();
const render = async (size: number, path: string) => {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
  );
  await page.locator("svg").screenshot({ path, omitBackground: true });
};
await render(1024, join(build, "icon.png"));
mkdirSync(join(build, "icons"), { recursive: true });
for (const size of [16, 24, 32, 48, 64, 128, 256, 512]) await render(size, join(build, "icons", `${size}x${size}.png`));
await browser.close();
console.log("desktop: build/icon.png, build/icons/");
