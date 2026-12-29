/**
 * Keeping the installed Claude Code up to date: whether a newer one is out, and its own `claude update` when the
 * person asks for it. Never by itself: a release that doesn't work would take the chat with it. One that came from
 * a package manager is updated there, so for that there's only the command to show.
 */
import { accessSync, constants, existsSync, realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import type { ClaudeUpdate, EnvVars } from "@forma/core";
import { claudeCommand } from "./claudeBin";
import { betweenTurns, childEnv, claudeCodeStatus, runClaude } from "./claudeCode";

/** Where Claude Code's installer looks for the newest version: `<channel>` is a text file with its number. */
const RELEASES = process.env.FORMA_CLAUDE_RELEASES ?? "https://downloads.claude.ai/claude-code-releases";
const FRESH_MS = 6 * 3600_000;
/** It downloads a few hundred megabytes. */
const UPDATE_TIMEOUT = 20 * 60_000;

/** Is version `a` newer than `b`? */
export function newer(a: string, b: string): boolean {
  const parts = (v: string) => v.split(/[.-]/).slice(0, 3).map(Number);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

// ---------- how it was installed ----------

/** The program behind `claude`, through its links. */
function installedAt(env: NodeJS.ProcessEnv): string | null {
  const { file, args } = claudeCommand(env);
  // Through node (an npm install on Windows), the script.
  const program = args[0] ?? file;
  const paths = isAbsolute(program)
    ? [program]
    : (env.PATH ?? "")
        .split(delimiter)
        .filter(Boolean)
        .map((dir) => join(dir, program));
  const found = paths.find((p) => existsSync(p));
  try {
    return found ? realpathSync(found) : null;
  } catch {
    return null;
  }
}

const canWrite = (path: string) => {
  try {
    accessSync(path, constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

/** The command that updates a Claude Code installed at `path`; undefined when `claude update` does it. */
export function updateCommand(path: string, has: (p: string) => boolean = existsSync, writable = canWrite): string | undefined {
  const p = path.replaceAll("\\", "/");
  const cask = /\/(?:Caskroom|Cellar)\/(claude-code[^/]*)\//.exec(p);
  if (cask) return `brew upgrade ${cask[1]}`;
  if (/\/WinGet\//i.test(p)) return "winget upgrade Anthropic.ClaudeCode";
  const npm = /^(.*\/node_modules)\/@anthropic-ai\/claude-code\//.exec(p);
  if (npm) return writable(npm[1]) ? undefined : "sudo npm install -g @anthropic-ai/claude-code@latest";
  if (!/^\/usr\/(bin|lib|libexec|share)\//.test(p)) return;
  if (has("/usr/bin/apt")) return "sudo apt update && sudo apt upgrade claude-code";
  if (has("/usr/bin/dnf")) return "sudo dnf upgrade claude-code";
  if (has("/sbin/apk")) return "sudo apk update && sudo apk upgrade claude-code";
}

// ---------- what's out ----------

/** What the person has told Claude Code about updating itself: only that is read from its settings. */
async function wishes(env: NodeJS.ProcessEnv): Promise<{ channel: "latest" | "stable"; never: boolean }> {
  let own: { autoUpdatesChannel?: unknown; env?: Record<string, unknown> } = {};
  try {
    own = JSON.parse(await readFile(join(env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "settings.json"), "utf8")) ?? {};
  } catch {
    // none, or not readable
  }
  const on = (name: string) => /^(1|true|yes|on)$/i.test(String(env[name] ?? own.env?.[name] ?? ""));
  return {
    channel: own.autoUpdatesChannel === "stable" ? "stable" : "latest",
    never: on("DISABLE_UPDATES") || on("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC"),
  };
}

let looked: { at: number; channel: string; version?: string } | null = null;
/** What Claude Code itself doesn't update to (a minimum version, a slower channel), so it isn't offered again. */
let turnedDown: string | undefined;

async function newest(env: NodeJS.ProcessEnv, fresh: boolean): Promise<string | undefined> {
  const { channel, never } = await wishes(env);
  if (never || process.env.FORMA_NO_UPDATE_CHECK) return;
  if (!fresh && looked?.channel === channel && Date.now() - looked.at < FRESH_MS) return looked.version;
  try {
    const res = await fetch(`${RELEASES}/${channel}`, { signal: AbortSignal.timeout(5000), redirect: "error" });
    const version = res.ok ? (await res.text()).trim() : "";
    if (/^\d+\.\d+\.\d+$/.test(version)) looked = { at: Date.now(), channel, version };
  } catch {
    // No network: what was found last, if anything.
  }
  return looked?.channel === channel ? looked.version : undefined;
}

// ---------- updating ----------

let state: ClaudeUpdate["state"];
let error: string | undefined;

/** The installed version, whether a newer one is out, and an update under way. `fresh` looks again. */
export async function claudeUpdate(vars: EnvVars, fresh = false): Promise<ClaudeUpdate> {
  const env = childEnv(vars);
  const [status, latest] = await Promise.all([claudeCodeStatus(vars, fresh), newest(env, fresh)]);
  const { version } = status;
  if (!version) return {};
  const out: ClaudeUpdate = { version, ...(state ? { state } : {}), ...(error && !state ? { error } : {}) };
  if (!latest || latest === turnedDown || !newer(latest, version)) return out;
  const at = installedAt(env);
  const command = at ? updateCommand(at) : undefined;
  return { ...out, latest, ...(command ? { command } : {}) };
}

/** What went wrong, in the program's words: "Error: Failed to install native update", then why, then what to try. */
export function reason(e: { stdout?: string; stderr?: string; killed?: boolean; message?: string }): string {
  if (e.killed) return "It took too long.";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: terminal colors
  const said = `${e.stdout ?? ""}\n${e.stderr ?? ""}`.replace(/\u001b\[[0-9;]*m/g, "");
  const lines = said
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const failed = lines.findIndex((l) => /error|fail|denied|unable|cannot|couldn/i.test(l));
  const next = failed < 0 ? undefined : lines[failed + 1];
  const why = next && !/^(try|run|please)\b/i.test(next) ? next : lines.at(failed);
  const line = (why ?? e.message ?? "It stopped.").replace(/^error: /i, "");
  return line.length > 200 ? `${line.slice(0, 199)}…` : line;
}

/** Update it, once no reply is running. Resolves right away; claudeUpdate says how it goes. */
export async function startClaudeUpdate(vars: EnvVars): Promise<void> {
  if (state) return;
  const { version, latest, command } = await claudeUpdate(vars);
  if (state || !version || !latest || command) return;
  state = "waiting";
  error = undefined;
  void betweenTurns(
    () => {
      state = "updating";
    },
    async () => {
      await runClaude(["update"], vars, UPDATE_TIMEOUT).catch((e) => {
        error = `Claude Code couldn't update: ${reason(e)}`;
      });
    },
  ).finally(async () => {
    const now = await claudeCodeStatus(vars, true);
    // It ran, and says there's nothing for it to update to.
    if (!error && now.version === version) {
      turnedDown = latest;
      error = "Claude Code found nothing newer to install.";
    }
    state = undefined;
  });
}
