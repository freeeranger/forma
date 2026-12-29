/**
 * Which program to start for "claude". On macOS and Linux that's `claude` on the PATH. On Windows,
 * Node can only start .exe files without a shell, and the chat's arguments (a JSON config, the system
 * prompt) aren't safe to pass through one. The native installer gives claude.exe; an npm install gives
 * a claude.cmd shim, so the program the shim runs is started instead (cli.js with node, or an .exe).
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";

export type Command = { file: string; args: string[] };

/** `env`: what it starts with, so its PATH is where it's looked for. */
export function claudeCommand(env: NodeJS.ProcessEnv): Command {
  const custom = env.FORMA_CLAUDE_BIN;
  if (custom) return { file: custom, args: [] };
  if (process.platform !== "win32") return { file: "claude", args: [] };
  return windowsCommand(env) ?? { file: "claude", args: [] };
}

function windowsCommand(env: NodeJS.ProcessEnv): Command | null {
  const dirs = (env.PATH ?? env.Path ?? "").split(delimiter).filter(Boolean);
  // Where the native installer puts it, in case the PATH this app started with doesn't have it yet.
  dirs.push(join(homedir(), ".local", "bin"));
  for (const dir of dirs) {
    const exe = join(dir, "claude.exe");
    if (existsSync(exe)) return { file: exe, args: [] };
  }
  for (const dir of dirs) {
    const shim = join(dir, "claude.cmd");
    if (existsSync(shim)) {
      const target = shimTarget(shim);
      if (target) return target;
    }
  }
  return null;
}

/** The program an npm .cmd shim runs: `"%dp0%\node_modules\…\cli.js" %*` (with node) or an .exe. */
export function shimTarget(shim: string): Command | null {
  let text: string;
  try {
    text = readFileSync(shim, "utf8");
  } catch {
    return null;
  }
  const dir = dirname(shim);
  const paths = [...text.matchAll(/"%~?dp0%?\\([^"]+)"/gi)].map((m) => join(dir, ...m[1].split("\\")));
  const target = paths.find((p) => /\.(js|cjs|mjs|exe)$/i.test(p) && !/[\\/]node\.exe$/i.test(p));
  if (!target || !existsSync(target)) return null;
  if (/\.exe$/i.test(target)) return { file: target, args: [] };
  const localNode = join(dir, "node.exe");
  return { file: existsSync(localNode) ? localNode : "node", args: [target] };
}
