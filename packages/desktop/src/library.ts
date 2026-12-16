/**
 * What the start window lists: recent and pinned designs (state.ts) and the example designs that ship
 * with the app (dist/examples). Each has a key the design server serves its thumbnail under
 * (/start/<key>/thumbnail, @freeeranger/forma's host.ts); only these folders are served.
 */
import { cpSync, existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { designId } from "@freeeranger/forma/src/host";
import { designName, type State } from "./state";

const EXAMPLES = join(dirname(fileURLToPath(import.meta.url)), "examples");

export type LibraryItem = {
  key: string;
  dir: string;
  name: string;
  /** Null for examples and for pinned designs that left the recent list. */
  openedAt: number | null;
  /** The folder it's in, with the home folder as ~. */
  folder: string;
  exists: boolean;
  pinned: boolean;
};
export type Library = { recent: LibraryItem[]; pinned: LibraryItem[]; examples: LibraryItem[] };

const home = homedir();
const tilde = (path: string) =>
  path === home || path.startsWith(`${home}/`) || path.startsWith(`${home}\\`) ? `~${path.slice(home.length)}` : path;

/** The example designs, in name order ("1 Dashboard.forma" sorts first and shows as "Dashboard"). */
function examples(): { key: string; dir: string; name: string }[] {
  if (!existsSync(EXAMPLES)) return [];
  return readdirSync(EXAMPLES, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name.endsWith(".forma"))
    .map((e) => e.name)
    .sort()
    .map((file) => {
      const name = designName(file).replace(/^\d+\s+/, "");
      return { key: `example-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, dir: join(EXAMPLES, file), name };
    });
}

export function library(state: State): Library {
  const openedAt = new Map(state.recent.map((r) => [r.dir, r.openedAt]));
  const item = (dir: string, name: string): LibraryItem => ({
    key: designId(dir),
    dir,
    name,
    openedAt: openedAt.get(dir) ?? null,
    folder: tilde(dirname(dir)),
    exists: existsSync(dir),
    pinned: state.isPinned(dir),
  });
  return {
    recent: state.recent.map((r) => item(r.dir, r.name)),
    pinned: state.pinned.map((p) => item(p.dir, p.name)),
    examples: examples().map((e) => ({ ...e, openedAt: null, folder: "", exists: true, pinned: false })),
  };
}

/** The folder behind a thumbnail key, if the start window lists it. */
export function listedDir(state: State, key: string): string | undefined {
  const example = examples().find((e) => e.key === key);
  if (example) return example.dir;
  return [...state.recent, ...state.pinned].find((r) => designId(r.dir) === key)?.dir;
}

/** Copy an example into `parent` under a name that's free ("Dashboard.forma", "Dashboard 2.forma", …). */
export function copyExample(key: string, parent: string): string | null {
  const example = examples().find((e) => e.key === key);
  if (!example) return null;
  let dir = join(parent, `${example.name}.forma`);
  for (let n = 2; existsSync(dir); n++) dir = join(parent, `${example.name} ${n}.forma`);
  cpSync(example.dir, dir, { recursive: true });
  return dir;
}
