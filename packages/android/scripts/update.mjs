/**
 * The published app updates itself, on an emulator or a phone that adb sees. It installs the nightly that's out now,
 * waits for the next one to be published and has the app get it (asking, the first time), then the one after that
 * (by itself). Publish both while this runs: `npm run nightly -w @forma/android`, from another computer.
 *   --built   the tests are built already
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { env, project } from "./gradle.mjs";

const NIGHTLY = "https://apps.t.freeranger.dev/forma-nightly";
const adb = join(process.env.ANDROID_HOME ?? join(homedir(), "Android/Sdk"), "platform-tools/adb");
const run = (command, args) => {
  const r = spawnSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], env, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`${command} ${args.join(" ")} failed (${r.status})\n${r.stdout}`);
  return r.stdout;
};
const newest = async () => (await fetch(`${NIGHTLY}.json`, { cache: "no-store" })).json();
const after = async (code) => {
  for (const until = Date.now() + 40 * 60_000; Date.now() < until; await new Promise((r) => setTimeout(r, 10_000))) {
    const n = await newest().catch(() => null);
    if (n && n.versionCode > code) return n;
  }
  throw new Error(`Nothing newer than ${code} was published.`);
};
const test = (name, version) => {
  const out = run(adb, [
    ...["shell", "am", "instrument", "-w", "-e", "version", version, "-e", "class", `dev.freeranger.forma.tests.UpdateTest#${name}`],
    "dev.freeranger.forma.tests/androidx.test.runner.AndroidJUnitRunner",
  ]);
  console.log(out);
  if (!/^OK \(/m.test(out)) throw new Error(`${name} failed`);
};

if (!process.argv.includes("--built")) run("node", [join(project, "scripts/gradle.mjs"), ":tests:assembleDebug", "-q", "--console=plain"]);
run(adb, ["install", "-r", "-t", join(project, "tests/build/outputs/apk/debug/tests-debug.apk")]);
if (run(adb, ["get-serialno"]).startsWith("emulator"))
  run(adb, ["shell", "wm size 720x1600; wm density 280; settings put global hide_error_dialogs 1"]);
const first = await newest();
const apk = join(project, "build/published.apk");
mkdirSync(join(project, "build"), { recursive: true });
writeFileSync(apk, Buffer.from(await (await fetch(`${NIGHTLY}.apk`)).arrayBuffer()));
// Another build of the app, a newer one or signed with another key, would be in its way.
spawnSync(adb, ["uninstall", "dev.freeranger.forma"], { stdio: "ignore" });
run(adb, ["install", apk]);
try {
  console.log(`Installed ${first.versionName}. Waiting for a newer one…`);
  const second = await after(first.versionCode);
  test("asks", second.versionName);
  console.log(`Updated to ${second.versionName}. Waiting for one more…`);
  const third = await after(second.versionCode);
  test("byItself", third.versionName);
  console.log(`Updated to ${third.versionName}, by itself.`);
} finally {
  const shots = join(project, "build/screenshots");
  rmSync(shots, { recursive: true, force: true });
  spawnSync(adb, ["pull", "/sdcard/Pictures/forma", shots], { stdio: "ignore" });
}
