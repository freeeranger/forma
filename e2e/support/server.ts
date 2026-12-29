/**
 * Design servers for end-to-end tests: each test gets its own, on a free port, with a fresh
 * design folder and config folder, and the fake `claude` (a test must never run the person's
 * real Claude Code on their plan).
 *
 * By default the built server (`packages/server/dist/cli.js`, with the built editor) runs:
 * `npm run build` first. `fromSource` runs `src/cli.ts` with tsx instead (suites that restart
 * servers or test server code paths), still serving the built editor.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const ROOT = resolve(import.meta.dirname, "../..");
export const SERVER_PKG = join(ROOT, "packages/server");
export const FAKE_CLAUDE = join(ROOT, "e2e/fixtures/fake-claude.mjs");
/** Nothing answers there. */
const NOWHERE = "http://127.0.0.1:9";
/**
 * What every server in a test gets: the fake Claude Code, with settings of its own, and no way out to where it's
 * released or to the providers' lists of models (a test that's about those gives its own addresses).
 */
export const TEST_ENV = {
  FORMA_CLAUDE_BIN: FAKE_CLAUDE,
  CLAUDE_CONFIG_DIR: join(tmpdir(), "forma-e2e-no-claude-settings"),
  FORMA_CLAUDE_RELEASES: NOWHERE,
  ANTHROPIC_BASE_URL: NOWHERE,
  FORMA_OPENAI_URL: NOWHERE,
  FORMA_OPENROUTER_URL: NOWHERE,
};
const tsx = createRequire(join(SERVER_PKG, "package.json")).resolve("tsx/cli");

/** A free TCP port (the OS picks one; it's released before the server takes it). */
export function freePort(): Promise<number> {
  return new Promise((ok, fail) => {
    const s = createServer();
    s.unref();
    s.on("error", fail);
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => ok(port));
    });
  });
}

/** Two free ports next to each other (port and port+1), for suites that run a second server beside the first. */
export async function freePortPair(): Promise<number> {
  for (let i = 0; i < 50; i++) {
    const p = await freePort();
    const ok = await new Promise<boolean>((r) => {
      const s = createServer();
      s.once("error", () => r(false));
      s.listen(p + 1, "127.0.0.1", () => s.close(() => r(true)));
    });
    if (ok) return p;
  }
  throw new Error("no free port pair");
}

export const scratchDir = (name = "forma-e2e") => mkdtempSync(join(tmpdir(), `${name}-`));

export type ServerOptions = {
  /** Folder to open (created if missing). Default: a fresh d.forma in a scratch folder. */
  design?: string;
  port?: number;
  fromSource?: boolean;
  /** Extra CLI arguments (e.g. ["serve", "--data", dir] for hosted mode: then `design` is ignored). */
  args?: string[];
  env?: Record<string, string | undefined>;
};

export type DesignServer = {
  port: number;
  url: string;
  /** The design folder (local mode). */
  design: string;
  /** FORMA_CONFIG_DIR of this server. */
  config: string;
  /** Everything the server printed (for debugging failures). */
  log: () => string;
  stop: () => Promise<void>;
};

export async function startServer(opts: ServerOptions = {}): Promise<DesignServer> {
  const scratch = scratchDir();
  const design = opts.design ?? join(scratch, "d.forma");
  const config = opts.env?.FORMA_CONFIG_DIR ?? join(scratch, "cfg");
  mkdirSync(config, { recursive: true });
  const port = opts.port ?? (await freePort());
  const cli = opts.fromSource ? [tsx, join(SERVER_PKG, "src/cli.ts")] : [join(SERVER_PKG, "dist/cli.js")];
  const args = opts.args ?? [design];
  let output = "";
  const child: ChildProcess = spawn(process.execPath, [...cli, ...args, "--port", String(port)], {
    env: { ...process.env, ...TEST_ENV, FORMA_CONFIG_DIR: config, ...opts.env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.on("data", (d) => (output += String(d)));
  child.stderr?.on("data", (d) => (output += String(d)));
  const url = `http://localhost:${port}`;
  const started = Date.now();
  while (Date.now() - started < 30_000) {
    if (child.exitCode !== null) throw new Error(`design server exited (${child.exitCode}):\n${output}`);
    const ok = await fetch(`${url}/api/info`).then(
      (r) => r.ok,
      () => false,
    );
    if (ok) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  if (
    !(await fetch(`${url}/api/info`).then(
      (r) => r.ok,
      () => false,
    ))
  ) {
    child.kill("SIGKILL");
    throw new Error(`design server on ${port} didn't start:\n${output}`);
  }
  return {
    port,
    url,
    design,
    config,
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
