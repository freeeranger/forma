/**
 * Builds the app and publishes it to the phones that have it (docs/development.md): `npm run nightly -w @forma/android`,
 * or `npm run release …` for the Stable channel. It needs ~/dev/app-updates and the key the app is signed with, so it
 * only works on the machine that has them. Options go on to its publish.py (`--check <folder>`: only build and check).
 *
 * The number that says which build is newer counts the commits, so it publishes what's committed, and only that.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { env, project } from "./gradle.mjs";

const publisher = join(homedir(), "dev/app-updates/publish.py");
if (!existsSync(publisher)) {
  console.error(`${publisher} isn't here: only the machine that publishes the app can.`);
  process.exit(1);
}
const args = process.argv.slice(2);
const changed = execFileSync("git", ["status", "--porcelain", "."], { cwd: project, encoding: "utf8" }).trim();
if (changed && !args.includes("--check")) {
  console.error(`Commit these first:\n${changed}`);
  process.exit(1);
}
const r = spawnSync("python3", ["-I", publisher, project, ...args], { env, stdio: "inherit" });
process.exit(r.status ?? 1);
