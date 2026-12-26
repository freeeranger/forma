import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import path from "node:path";

type PlatformPath = typeof path.posix;

/**
 * Whether `file` is inside the folder `dir` (both absolute), with this platform's separators
 * (`\` on Windows). `p`: the path rules to use (tests pass path.win32).
 */
export function isInside(dir: string, file: string, p: PlatformPath = path): boolean {
  const rel = p.relative(dir, file);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${p.sep}`) && !p.isAbsolute(rel);
}

/** A design folder's id: the same every time it's opened from the same place, before it exists and after. */
export function designId(dir: string): string {
  return createHash("sha256")
    .update(realPath(path.resolve(dir)))
    .digest("hex")
    .slice(0, 12);
}

/** The path through any symlinks; for a folder not made yet, through its nearest existing parent's. */
function realPath(file: string): string {
  try {
    return realpathSync(file);
  } catch {
    const parent = path.dirname(file);
    return parent === file ? file : path.join(realPath(parent), path.basename(file));
  }
}
