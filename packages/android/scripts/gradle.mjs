/**
 * Gradle, with what an ARM computer needs: Android's compilers only come for x86, and run in qemu with these libraries.
 * So does Robolectric (`-Px86Tests` is for ~/.gradle/init.d there, which has the tests run in an x86 Java).
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const project = join(import.meta.dirname, "..");
export const env = { ...process.env };
const x86 = join(homedir(), ".local/share/aapt2-x86/root");
const emulated = process.arch === "arm64" && process.platform === "linux" && existsSync(x86);
if (emulated) env.QEMU_LD_PREFIX = x86;

if (process.argv[1] === import.meta.filename) {
  const r = spawnSync(join(project, "gradlew"), [...process.argv.slice(2), ...(emulated ? ["-Px86Tests"] : [])], {
    cwd: project,
    env,
    stdio: "inherit",
  });
  process.exit(r.status ?? 1);
}
