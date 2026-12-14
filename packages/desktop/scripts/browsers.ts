/**
 * Downloads the headless Chromium the design server renders with (pictures for agents, exports, page
 * capture) into build/ms-playwright, which electron-builder ships in the app's resources. It's the
 * build that matches the bundled Playwright, for this machine's system and processor; each platform's
 * app is built on that platform.
 *   npx tsx scripts/browsers.ts
 */
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readdirSync, rmSync } from "node:fs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const target = join(root, "build", "ms-playwright");
rmSync(target, { recursive: true, force: true });
const cli = join(dirname(createRequire(import.meta.url).resolve("playwright/package.json")), "cli.js");
execFileSync(process.execPath, [cli, "install", "--only-shell", "chromium"], {
  stdio: "inherit",
  env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: target },
});
const installed = readdirSync(target).filter((d) => d.startsWith("chromium_headless_shell"));
if (!installed.length) throw new Error(`No headless Chromium in ${target}`);
console.log(`desktop: ${installed.join(", ")} in build/ms-playwright`);
