/**
 * Runs the built app from source (npm start). Ubuntu 24.04 and later don't let unprivileged programs make
 * the user namespaces Chromium's sandbox uses, and the Electron in node_modules has no setuid helper to
 * fall back on, so there (only there) it runs without the sandbox. Installed builds don't need this:
 * the .deb brings an AppArmor profile and the AppImage checks for itself.
 *   npx tsx scripts/run.ts [electron args…]
 */
import { spawn, spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import electron from "electron";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const restricted = process.platform === "linux" && spawnSync("unshare", ["-Ur", "true"]).status !== 0;
const args = [root, ...(restricted ? ["--no-sandbox"] : []), ...process.argv.slice(2)];
const child = spawn(electron as unknown as string, args, { stdio: "inherit" });
child.on("exit", (code, signal) => process.exit(signal ? 1 : (code ?? 0)));
