/** The design folder format's names: `Name.forma/` with `forma.json` in it. */
import { existsSync } from "node:fs";
import { join } from "node:path";

export const EXT = ".forma";
export const MANIFEST = "forma.json";

/** Is this folder a design (it has forma.json)? */
export const isDesignFolder = (dir: string) => existsSync(join(dir, MANIFEST));
