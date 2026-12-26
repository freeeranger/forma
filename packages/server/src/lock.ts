/**
 * One server per design folder. Two servers on the same files each take the
 * other's saves for outside edits and reload them, so whatever someone edits
 * through one is silently overwritten by the other. A lock file in the folder
 * (a dotfile, so the file watcher ignores it) makes the second one refuse to
 * start and say where the first one is. A lock left by a crashed process is
 * taken over.
 */
import { closeSync, existsSync, openSync, readFileSync, unlinkSync, writeSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";

export const LOCK_FILE = ".forma-lock.json";
type LockInfo = { pid: number; host: string; url: string; at: string };

export class LockedError extends Error {}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM"; // exists, owned by someone else
  }
}

const held = new Set<string>();
let exitHook = false;

/**
 * Take the folder's lock for this process, or throw LockedError naming the
 * server that has it. Returns the release function.
 */
export async function acquireLock(dir: string, url: string): Promise<() => void> {
  await mkdir(dir, { recursive: true });
  const file = join(dir, LOCK_FILE);
  const mine: LockInfo = { pid: process.pid, host: hostname(), url, at: new Date().toISOString() };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(file, "wx", 0o644); // fails if it exists: no race between two starting servers
      writeSync(fd, `${JSON.stringify(mine, null, 2)}\n`);
      closeSync(fd);
      held.add(file);
      if (!exitHook) {
        exitHook = true;
        // Ctrl+C or a crash: don't leave locks behind (a stale one is taken over anyway, this is just tidy).
        process.on("exit", () => {
          for (const f of held) releaseFile(f);
        });
      }
      return () => {
        held.delete(file);
        releaseFile(file);
      };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      let other: LockInfo | null = null;
      try {
        other = JSON.parse(readFileSync(file, "utf8")) as LockInfo;
      } catch {
        // unreadable: treat as stale
      }
      const sameHost = !other || other.host === mine.host;
      if (other && other.pid === process.pid && sameHost) throw new LockedError(`This design is already open in this server.`);
      if (other && (!sameHost || alive(other.pid))) {
        const where = sameHost ? `${other.url} (process ${other.pid})` : `${other.url} on ${other.host}`;
        throw new LockedError(
          `This design is already open in another Forma server: ${where}. Use that one, or stop it first. ` +
            `(Two servers on the same folder overwrite each other's changes.) If no such server is running, delete ${file}.`,
        );
      }
      unlinkSync(file); // stale: its process is gone
    }
  }
  throw new LockedError(`Couldn't take the lock ${file}.`);
}

/** The address of the server running on this folder, from its lock. null: none is. */
export function lockedBy(dir: string): string | null {
  try {
    const info = JSON.parse(readFileSync(join(dir, LOCK_FILE), "utf8")) as LockInfo;
    return info.host === hostname() && alive(info.pid) ? info.url : null;
  } catch {
    return null;
  }
}

/** Remove the lock only if it's still ours. */
function releaseFile(file: string) {
  try {
    if (!existsSync(file)) return;
    const info = JSON.parse(readFileSync(file, "utf8")) as LockInfo;
    if (info.pid === process.pid && info.host === hostname()) unlinkSync(file);
  } catch {
    // already gone or unreadable: nothing to release
  }
}
