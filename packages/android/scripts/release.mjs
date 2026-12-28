/**
 * The Android app of a release: build/release/Forma-android.apk, which .github/workflows/desktop.yml publishes with the
 * desktop app's installers. In two steps, so that nothing the build runs ever sees the key:
 *   node scripts/release.mjs build <version>
 *   node scripts/release.mjs sign     with the key (a PKCS12 file as base64) in ANDROID_KEY, its password in ANDROID_KEY_PASSWORD
 */
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { env, project } from "./gradle.mjs";

const RELEASES = "https://github.com/freeeranger/forma/releases";
/** Forma's certificate. Phones only take an update signed with its key, so a build signed with any other is never published. */
const CERTIFICATE = "8392358e8ea86e60d3b5d4b04e4bc91359aad39c2d83141bb8c043b30dc9411b";
/** Up to 0.3.3 the app had another key. This is that key's word that Forma's may take over. */
const LINEAGE = join(project, "signing.lineage");

const folder = join(project, "build/release");
const unsigned = join(folder, "unsigned.apk");
export const apk = join(folder, "Forma-android.apk");

const sdk = () => {
  if (process.env.ANDROID_HOME) return process.env.ANDROID_HOME;
  try {
    const set = /^sdk\.dir=(.+)$/m.exec(readFileSync(join(project, "local.properties"), "utf8"));
    if (set) return set[1].trim();
  } catch {}
  return join(homedir(), "Android/Sdk");
};
export const apksigner = (...args) =>
  execFileSync(join(sdk(), "build-tools/37.0.0/apksigner"), args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });

/** The release build into `to`, not signed with a key that matters yet. Gives the number Android compares. */
export function build(to, version, { releases = RELEASES, code } = {}) {
  const options = [`-Pforma.version=${version}`, `-Pforma.releases=${releases}`, ...(code ? [`-Pforma.code=${code}`] : [])];
  const gradle = join(project, "scripts/gradle.mjs");
  const r = spawnSync(process.execPath, [gradle, ":app:assembleRelease", "--console=plain", ...options], { env, stdio: "inherit" });
  if (r.status !== 0) throw new Error("The build failed.");
  const out = join(project, "app/build/outputs/apk/release");
  const [built] = JSON.parse(readFileSync(join(out, "output-metadata.json"), "utf8")).elements;
  copyFileSync(join(out, built.outputFile), to);
  return built.versionCode;
}

/** Signs it with the key in `store`, whose password is in the variable `password`, and checks it's the one with `certificate`. */
export function sign(file, { store, password, lineage = LINEAGE, certificate = CERTIFICATE }) {
  apksigner(
    ...["sign", "--ks", store, "--ks-pass", `env:${password}`, "--min-sdk-version", "31"],
    ...(lineage ? ["--lineage", lineage, "--rotation-min-sdk-version", "28"] : []),
    ...["--v1-signing-enabled", "false", "--v2-signing-enabled", "false", "--v4-signing-enabled", "false", file],
  );
  const signers = apksigner("verify", "--min-sdk-version", "31", "--print-certs", file).matchAll(/certificate SHA-256 digest: (\w+)/g);
  const found = [...new Set([...signers].map((m) => m[1]))];
  if (found.length !== 1 || found[0] !== certificate)
    throw new Error(`Signed with ${found.join(" and ") || "nothing"}, not with ${certificate}.`);
}

if (process.argv[1] === import.meta.filename) {
  const [step, version] = process.argv.slice(2);
  if (step === "build" && version) {
    const git = (...args) => execFileSync("git", args, { cwd: project, encoding: "utf8" }).trim();
    // The number Android compares counts the commits: with only some of them here it would be too low, for good.
    if (git("rev-parse", "--is-shallow-repository") === "true") throw new Error("This needs the whole history (fetch-depth: 0).");
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder, { recursive: true });
    const code = build(unsigned, version);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `code=${code}\n`);
    console.log(`Built ${version} (${code}).`);
  } else if (step === "sign") {
    if (!process.env.ANDROID_KEY || !process.env.ANDROID_KEY_PASSWORD) throw new Error("ANDROID_KEY and ANDROID_KEY_PASSWORD aren't set.");
    const secret = mkdtempSync(join(tmpdir(), "forma-key-"));
    try {
      const store = join(secret, "forma.p12");
      writeFileSync(store, Buffer.from(process.env.ANDROID_KEY, "base64"), { mode: 0o600 });
      sign(unsigned, { store, password: "ANDROID_KEY_PASSWORD" });
    } finally {
      rmSync(secret, { recursive: true, force: true });
    }
    renameSync(unsigned, apk);
    console.log(`Signed: ${apk}`);
  } else {
    console.error("usage: node scripts/release.mjs build <version> | sign");
    process.exit(1);
  }
}
