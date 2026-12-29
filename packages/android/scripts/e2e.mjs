/**
 * The app on a phone or an emulator that adb sees, against a real server on this computer (from source, with the fake
 * Claude Code): `npm run test:device -w @forma/android`. Screenshots end up in build/screenshots.
 *   --apk <file>   this build of the app (default: the release build, made here)
 *   --built        they're built already
 *   --camera <png> also scans a code: the picture the emulator's camera sees (-camera-back imagefile:<png>)
 *   --only <name>  one test, like AppTest#a_firstStart
 */
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { chromium } from "playwright";
import { env, project } from "./gradle.mjs";

const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
const run = (command, args, options = {}) => {
  const r = spawnSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    maxBuffer: 64 * 1024 * 1024,
    env,
    ...options,
  });
  if (r.status !== 0) throw new Error(`${command} ${args.join(" ")} failed (${r.status ?? r.error?.message})\n${r.stdout ?? ""}`);
  return r.stdout ?? "";
};
const adb = join(process.env.ANDROID_HOME ?? join(homedir(), "Android/Sdk"), "platform-tools/adb");

let apk = arg("--apk");
const tasks = apk ? [":tests:assembleDebug"] : [":app:assembleRelease", ":tests:assembleDebug"];
if (!process.argv.includes("--built"))
  run("node", [join(project, "scripts/gradle.mjs"), ...tasks, "-q", "--console=plain"], { stdio: "inherit" });
apk ??= join(project, "app/build/outputs/apk/release/app-release.apk");
run(adb, ["install", "-r", "-t", apk]);
run(adb, ["install", "-r", "-t", join(project, "tests/build/outputs/apk/debug/tests-debug.apk")]);

const freePort = () =>
  new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
const port = await freePort();
const emulator = run(adb, ["get-serialno"]).startsWith("emulator");
const root = join(project, "../..");
const folder = mkdtempSync(join(tmpdir(), "forma-android-"));
const cli = [createRequire(join(root, "packages/server/package.json")).resolve("tsx/cli"), join(root, "packages/server/src/cli.ts")];
const data = join(folder, "data");
const options = {
  env: {
    ...process.env,
    FORMA_CONFIG_DIR: join(folder, "config"),
    FORMA_CLAUDE_BIN: join(root, "e2e/fixtures/fake-claude.mjs"),
    // Nothing answers there: whether a newer Claude Code is out isn't asked.
    FORMA_CLAUDE_RELEASES: "http://127.0.0.1:9",
  },
};
let server;
const start = async () => {
  server = spawn(process.execPath, [...cli, "serve", "--personal", "--data", data, "--port", String(port)], {
    ...options,
    stdio: ["ignore", "inherit", "inherit"],
  });
  for (let i = 0; !(await fetch(`http://127.0.0.1:${port}/api/info`).catch(() => null))?.ok; i++) {
    if (i > 100 || server.exitCode !== null) throw new Error("The server didn't start.");
    await new Promise((r) => setTimeout(r, 200));
  }
};
const stop = () =>
  new Promise((resolve) => {
    if (!server || server.exitCode !== null) return resolve();
    server.once("exit", resolve);
    server.kill("SIGTERM");
  });

/** A picture of a grey wall, with a code on it where the emulator's camera, held upright, looks (the left of a wide picture). */
const photo = async (text) => {
  const { encode } = await import("uqr");
  const { data, size } = text ? encode(text, { border: 4 }) : { data: [], size: 0 };
  const [width, height, dot] = [1280, 960, 8];
  const [left, top] = [360 - ((size * dot) >> 1), (height - size * dot) >> 1];
  // Each row: which filter (none), then red, green and blue.
  const row = 1 + width * 3;
  const pixels = Buffer.alloc(row * height, 128);
  for (let y = 0; y < height; y++) {
    pixels[y * row] = 0;
    for (let x = 0; x < width; x++) {
      const dark = data[Math.floor((y - top) / dot)]?.[Math.floor((x - left) / dot)];
      if (dark !== undefined) pixels.fill(dark ? 0 : 255, y * row + 1 + x * 3, y * row + 4 + x * 3);
    }
  }
  const chunk = (name, content) => {
    const body = Buffer.concat([Buffer.from(name), content]);
    const ends = Buffer.alloc(8);
    ends.writeUInt32BE(content.length, 0);
    ends.writeUInt32BE(crc32(body), 4);
    return Buffer.concat([ends.subarray(0, 4), body, ends.subarray(4)]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8;
  head[9] = 2;
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([signature, chunk("IHDR", head), chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))]);
};

// What the tests need done on this computer (AppTest.kt): a code, the server gone, the server back.
const wishes = {
  "/code": () => /[2-9A-Z]{4}-[2-9A-Z]{4}/.exec(run(process.execPath, [...cli, "pair", "--data", data], options))[0],
  // Holds a code in front of the camera.
  "/show": async () => {
    const link = `http://localhost:${port}/pair/${wishes["/code"]().replace("-", "")}`;
    writeFileSync(arg("--camera"), await photo(link));
  },
  "/stop": stop,
  "/start": start,
};
const helper = createHttpServer(async (req, res) => {
  try {
    res.end(String((await wishes[req.url]()) ?? ""));
  } catch (e) {
    console.error(e);
    res.writeHead(500).end();
  }
}).listen(0, "127.0.0.1");
await once(helper, "listening");
const helperPort = helper.address().port;

let failed = true;
try {
  if (arg("--camera")) writeFileSync(arg("--camera"), await photo(null));
  if (emulator) {
    // A slow one draws fewer pixels (as many dp), gets a moment after starting, and keeps its complaints to itself.
    run(adb, ["shell", "wm size 720x1600; wm density 280; settings put global hide_error_dialogs 1"]);
    for (let i = 0; i < 24 && Number(run(adb, ["shell", "cat", "/proc/loadavg"]).split(" ")[0]) > 3; i++)
      await new Promise((r) => setTimeout(r, 5000));
  }
  await start();
  // The phone's own localhost: a server without HTTPS is only ever used from there.
  for (const p of [port, helperPort]) run(adb, ["reverse", `tcp:${p}`, `tcp:${p}`]);
  run(adb, ["shell", "rm", "-rf", "/sdcard/Pictures/forma"]);
  // Not spawnSync: the helper above has to answer meanwhile.
  const tests = spawn(
    adb,
    [
      ...["shell", "am", "instrument", "-w", "-e", "address", `localhost:${port}`, "-e", "helper", `localhost:${helperPort}`],
      ...["-e", "class", `dev.freeranger.forma.tests.${arg("--only") ?? "AppTest"}`],
      ...(arg("--camera") ? ["-e", "camera", "yes"] : []),
      ...(existsSync(chromium.executablePath()) ? ["-e", "chromium", "yes"] : []),
      "dev.freeranger.forma.tests/androidx.test.runner.AndroidJUnitRunner",
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  let out = "";
  tests.stdout.on("data", (d) => {
    out += d;
    process.stdout.write(d);
  });
  await once(tests, "exit");
  // `am instrument` ends well whatever the tests did.
  failed = !/^OK \(/m.test(out);
} finally {
  await stop();
  helper.close();
  const shots = join(project, "build/screenshots");
  rmSync(shots, { recursive: true, force: true });
  mkdirSync(join(project, "build"), { recursive: true });
  spawnSync(adb, ["pull", "/sdcard/Pictures/forma", shots], { stdio: "ignore" });
  if (failed) writeFileSync(join(project, "build/logcat.txt"), run(adb, ["logcat", "-d"]));
  rmSync(folder, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
