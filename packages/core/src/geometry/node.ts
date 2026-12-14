/**
 * Load the geometry engine in Node (the server, tests): the WebAssembly is read from disk.
 * Separate from the main entry so the editor's bundle doesn't pull in node:fs.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { initGeometry } from "./engine";
import type { PathKitModule } from "./pathkit";

export function loadGeometry(): Promise<PathKitModule> {
  return initGeometry(async () => {
    const require = createRequire(import.meta.url);
    const init = require("pathkit-wasm/bin/pathkit.js") as (o: object) => Promise<PathKitModule>;
    // Emscripten's promise-like: wrap so it resolves to the module itself.
    const kit = await new Promise<PathKitModule>((resolve, reject) => {
      try {
        init({ wasmBinary: readFileSync(require.resolve("pathkit-wasm/bin/pathkit.wasm")) }).then((k) => resolve(k));
      } catch (e) {
        reject(e);
      }
    });
    return kit;
  });
}
