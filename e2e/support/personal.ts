/** Personal servers for tests (`forma serve --personal`, from source), with the fake Claude Code. */
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { FAKE_CLAUDE, freePort, scratchDir, SERVER_PKG } from "./server";

const tsx = createRequire(join(SERVER_PKG, "package.json")).resolve("tsx/cli");
const CLI = [tsx, join(SERVER_PKG, "src/cli.ts")];
const environment = (config: string, more: Record<string, string> = {}) => ({
  ...process.env,
  FORMA_CONFIG_DIR: config,
  FORMA_CLAUDE_BIN: FAKE_CLAUDE,
  ...more,
});

/** A personal server on `data`, once it answers. */
export async function start(
  data: string,
  { args = [] as string[], env = {} as Record<string, string>, port = 0, host = "localhost" } = {},
) {
  port ||= await freePort();
  const config = join(scratchDir("forma-e2e-personal"), "cfg");
  mkdirSync(config, { recursive: true });
  const child = spawn(process.execPath, [...CLI, "serve", "--personal", "--data", data, "--port", String(port), ...args], {
    env: environment(config, env),
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (d) => (output += String(d)));
  child.stderr.on("data", (d) => (output += String(d)));
  const url = `http://${host}:${port}`;
  const ready = () =>
    fetch(`${url}/pair`).then(
      (r) => r.ok,
      () => false,
    );
  for (const end = Date.now() + 30_000; !(await ready()); ) {
    if (child.exitCode !== null || Date.now() > end) {
      child.kill("SIGKILL");
      throw new Error(`personal server didn't start (${child.exitCode}):\n${output}`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return {
    port,
    url,
    log: () => output,
    stop: () =>
      new Promise<void>((done) => {
        if (child.exitCode !== null) return done();
        child.once("exit", () => done());
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), 5000).unref();
      }),
  };
}

/** Run a command to its end, without a server. */
export const cli = (args: string[], env: Record<string, string> = {}) => {
  const r = spawnSync(process.execPath, [...CLI, ...args], {
    env: environment(scratchDir("forma-e2e-personal-cli"), env),
    encoding: "utf8",
    timeout: 30_000,
  });
  return { ok: r.status === 0, text: `${r.stdout}${r.stderr}` };
};

/** The pairing code in what a command printed. */
export const codeIn = (text: string) => /[2-9A-Z]{4}-[2-9A-Z]{4}/.exec(text)?.[0] ?? "";
