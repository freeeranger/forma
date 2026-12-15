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
