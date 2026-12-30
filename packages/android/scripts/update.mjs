/**
 * The app updates itself, on an emulator or a phone that adb sees: `npm run test:update -w @forma/android`. This
 * computer plays GitHub, with three builds signed for the test. The first has another key than the next two, as the
 * app did up to 0.3.3. It asks the first time (UpdateTest.asks), and does the next one by itself (byItself).
 * It replaces the app that's on the phone.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { env, project } from "./gradle.mjs";
import { apksigner, build, sign } from "./release.mjs";

const adb = join(process.env.ANDROID_HOME ?? join(homedir(), "Android/Sdk"), "platform-tools/adb");
const run = (command, args, options = {}) => {
  const r = spawnSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    env,
    maxBuffer: 64 * 1024 * 1024,
    ...options,
  });
  if (r.status !== 0) throw new Error(`${command} ${args.join(" ")} failed (${r.status})\n${r.stdout}`);
  return r.stdout;
};
const folder = mkdtempSync(join(tmpdir(), "forma-update-"));

// The releases, as GitHub has them.
const served = join(folder, "releases");
mkdirSync(served);
const server = createServer((req, res) => {
  const name = /^\/download\/canary\/([\w.-]+)$/.exec(req.url)?.[1];
  try {
    const file = readFileSync(join(served, name));
    console.log(`→ ${name}`);
    res.end(file);
  } catch {
    res.writeHead(404).end();
  }
}).listen(0, "127.0.0.1");
await once(server, "listening");
const releases = `http://localhost:${server.address().port}`;

process.env.KEY_PASSWORD = "only for this test";
const key = (name) => {
  const store = join(folder, `${name}.p12`);
  const at = ["-keystore", store, "-alias", name, "-storepass:env", "KEY_PASSWORD"];
  execFileSync("keytool", ["-genkeypair", ...at, "-storetype", "PKCS12", "-keyalg", "RSA", "-keysize", "2048", "-dname", `CN=${name}`]);
  const certificate = createHash("sha256")
    .update(execFileSync("keytool", ["-exportcert", ...at]))
    .digest("hex");
  return { store, certificate, password: "KEY_PASSWORD" };
};
const [before, now] = [key("before"), key("now")];
const lineage = join(folder, "lineage");
const by = ({ store }) => ["--ks", store, "--ks-pass", "env:KEY_PASSWORD"];
apksigner("rotate", "--out", lineage, "--old-signer", ...by(before), "--new-signer", ...by(now));

const versions = [1, 2, 3].map((n) => ({ code: 1000 + n, version: `0.1.0-canary.${n}`, apk: join(folder, `${n}.apk`) }));
for (const { code, version, apk } of versions) build(apk, version, { releases, code });
const [first, second, third] = versions;
apksigner("sign", ...by(before), "--v3-signing-enabled", "false", first.apk);
for (const { apk } of [second, third]) sign(apk, { ...now, lineage });

/** Puts it out as the canary build, described as a real one is. */
const publish = ({ code, version, apk }) => {
  copyFileSync(apk, join(served, "Forma-android.apk"));
  const describe = join(project, "../desktop/scripts/update-manifest.mjs");
  const options = { env: { ...process.env, GITHUB_REPOSITORY: "a/b", ANDROID_VERSION_CODE: String(code) } };
  run(process.execPath, [describe, served, version, "canary", "canary"], options);
  const file = join(served, "forma-update.json");
  writeFileSync(file, readFileSync(file, "utf8").replaceAll("https://github.com/a/b/releases", releases));
};

// `am instrument` runs until the test is done, so this doesn't hold up the server above.
const test = async (name, version) => {
  const tests = spawn(
    adb,
    [
      ...["shell", "am", "instrument", "-w", "-e", "version", version, "-e", "class", `dev.freeranger.forma.tests.UpdateTest#${name}`],
      "dev.freeranger.forma.tests/androidx.test.runner.AndroidJUnitRunner",
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  let out = "";
  tests.stdout.on("data", (d) => (out += d));
  await once(tests, "exit");
  console.log(out);
  if (!/^OK \(/m.test(out)) throw new Error(`${name} failed`);
};

let failed = true;
try {
  run(process.execPath, [join(project, "scripts/gradle.mjs"), ":tests:assembleDebug", "-q", "--console=plain"]);
  run(adb, ["install", "-r", "-t", join(project, "tests/build/outputs/apk/debug/tests-debug.apk")]);
  if (run(adb, ["get-serialno"]).startsWith("emulator"))
    run(adb, ["shell", "wm size 720x1600; wm density 280; settings put global hide_error_dialogs 1"]);
  // Another build of the app, a newer one or signed with another key, would be in its way.
  spawnSync(adb, ["uninstall", "dev.freeranger.forma"], { stdio: "ignore" });
  run(adb, ["install", first.apk]);
  const { port } = server.address();
  run(adb, ["reverse", `tcp:${port}`, `tcp:${port}`]);
  publish(second);
  await test("asks", second.version);
  publish(third);
  await test("byItself", third.version);
  failed = false;
} finally {
  server.close();
  const shots = join(project, "build/screenshots");
  rmSync(shots, { recursive: true, force: true });
  mkdirSync(join(project, "build"), { recursive: true });
  spawnSync(adb, ["pull", "/sdcard/Pictures/forma", shots], { stdio: "ignore" });
  if (failed)
    writeFileSync(join(project, "build/logcat.txt"), spawnSync(adb, ["logcat", "-d"], { maxBuffer: 64 * 1024 * 1024 }).stdout ?? "");
  rmSync(folder, { recursive: true, force: true });
}
