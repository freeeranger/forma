/**
 * Apps started from the Dock, Finder or a desktop launcher don't get the PATH your terminal has, so the
 * built-in chat couldn't find `claude` (installed in ~/.local/bin, by Homebrew, by npm…). This asks your
 * login shell for its PATH once at startup, and adds the usual install folders. Windows passes the PATH
 * to apps already.
 */
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

const MARK = "__DESIGN_PATH__";

function loginShellPath(): Promise<string | null> {
  const shell = process.env.SHELL || (process.platform === "darwin" ? "/bin/zsh" : "/bin/bash");
  return new Promise((resolve) => {
    execFile(
      shell,
      ["-ilc", `printf '${MARK}%s${MARK}' "$PATH"`],
      // No prompts or update checks from shell frameworks; a slow or broken profile just gets skipped.
      { timeout: 4000, env: { ...process.env, DISABLE_AUTO_UPDATE: "true", ZSH_DISABLE_COMPFIX: "true" } },
      (err, stdout) => {
        const m = new RegExp(`${MARK}(.*)${MARK}`).exec(stdout ?? "");
        resolve(!err || m ? (m?.[1] ?? null) : null);
      },
    );
  });
}

export async function fixPath(): Promise<void> {
  if (process.platform === "win32") return;
  const home = homedir();
  const extra = [
    join(home, ".local", "bin"),
    join(home, ".claude", "local"),
    join(home, ".npm-global", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
  const parts = [(await loginShellPath()) ?? "", process.env.PATH ?? "", extra.join(delimiter)]
    .join(delimiter)
    .split(delimiter)
    .filter(Boolean);
  process.env.PATH = [...new Set(parts)].join(delimiter);
}
