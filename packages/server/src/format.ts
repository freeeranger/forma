/**
 * The design folder format's names: `Name.forma/` with `forma.json` in it. Folders from before
 * the app was called Forma (`Name.design/` with `design.json`) are converted when they're opened.
 */
import { existsSync, renameSync } from "node:fs";
import { basename, dirname, join } from "node:path";

export const EXT = ".forma";
export const MANIFEST = "forma.json";
const OLD_EXT = /\.design$/i;
const OLD_MANIFEST = "design.json";

/** Is this folder a design (it has forma.json, or design.json from before)? */
export const isDesignFolder = (dir: string) => existsSync(join(dir, MANIFEST)) || existsSync(join(dir, OLD_MANIFEST));

/** design.json from before becomes forma.json (before anything reads or writes the folder). */
export function upgradeManifest(dir: string) {
  if (existsSync(join(dir, OLD_MANIFEST)) && !existsSync(join(dir, MANIFEST))) renameSync(join(dir, OLD_MANIFEST), join(dir, MANIFEST));
}

/**
 * Bring an older design folder up to date: design.json becomes forma.json and `Name.design` becomes
 * `Name.forma` (unless that name is taken). Returns where the design is now; anything else is left alone.
 */
export function upgradeFolder(dir: string): string {
  if (!existsSync(dir)) return dir;
  upgradeManifest(dir);
  // An older server may have it open (its lock file is there): moving the folder would pull it out from under it.
  if (!OLD_EXT.test(dir) || !existsSync(join(dir, MANIFEST)) || existsSync(join(dir, ".design-lock.json"))) return dir;
  const to = join(dirname(dir), basename(dir).replace(OLD_EXT, EXT));
  if (existsSync(to)) return dir;
  try {
    renameSync(dir, to);
    return to;
  } catch {
    return dir; // in use or read-only: it still opens where it is
  }
}
