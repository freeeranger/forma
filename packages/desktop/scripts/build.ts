/**
 * Builds the desktop app into dist/ (what electron-builder packages, and what `electron .` runs):
 *   dist/main.js       the main process, with the design server (@design/core, designhtml) bundled in
 *   dist/preload.cjs   the bridge the editor and the start page use
 *   dist/start/        the start window (recent designs, new, open)
 *   dist/editor/       the editor build, served by the design server
 *   dist/plugins/      the built-in plugins
 * Runtime packages that read their own files (Playwright, the geometry engine's WebAssembly) stay in
 * node_modules; everything else is bundled.
 *   npx tsx scripts/build.ts [--skip-editor]
 */
import { execSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type BuildOptions } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = resolve(root, "../server");
const editor = resolve(root, "../editor");
const dist = join(root, "dist");

if (!process.argv.includes("--skip-editor")) execSync("npm run build", { cwd: editor, stdio: "inherit" });
if (!existsSync(join(editor, "dist", "index.html"))) throw new Error("The editor isn't built (npm run build -w @design/editor).");

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
cpSync(join(editor, "dist"), join(dist, "editor"), { recursive: true });
cpSync(join(server, "plugins"), join(dist, "plugins"), { recursive: true });
cpSync(join(root, "src", "start"), join(dist, "start"), { recursive: true, filter: (f) => !f.endsWith(".ts") });
cpSync(join(root, "build", "icon.png"), join(dist, "icon.png"));
// unicode-properties (under fontkit, bundled) reads its table from beside the module: beside main.js.
const fontkit = createRequire(join(server, "package.json")).resolve("fontkit");
cpSync(createRequire(fontkit).resolve("unicode-properties/data.trie"), join(dist, "data.trie"));

const common: BuildOptions = {
  bundle: true,
  platform: "node",
  target: "node22",
  sourcemap: "linked",
  logLevel: "warning",
  // `ws` tries these native speedups and does without them.
  external: ["electron", "bufferutil", "utf-8-validate"],
};

await build({
  ...common,
  entryPoints: [join(root, "src", "main.ts")],
  outfile: join(dist, "main.js"),
  format: "esm",
  external: [...(common.external ?? []), "playwright", "playwright-core", "pathkit-wasm"],
  // Bundled CommonJS packages (express and friends) expect require, __filename and __dirname.
  banner: {
    js: [
      'import { createRequire as __createRequire } from "node:module";',
      'import { fileURLToPath as __fileURLToPath } from "node:url";',
      'import { dirname as __pathDirname } from "node:path";',
      "const require = __createRequire(import.meta.url);",
      "const __filename = __fileURLToPath(import.meta.url);",
      "const __dirname = __pathDirname(__filename);",
    ].join("\n"),
  },
});
// Preload scripts run sandboxed: one CommonJS file.
await build({ ...common, entryPoints: [join(root, "src", "preload.ts")], outfile: join(dist, "preload.cjs"), format: "cjs" });
await build({
  ...common,
  platform: "browser",
  target: "chrome140",
  entryPoints: [join(root, "src", "start", "start.ts")],
  outfile: join(dist, "start", "start.js"),
  format: "esm",
});

for (const f of [
  "main.js",
  "data.trie",
  "preload.cjs",
  "start/index.html",
  "start/start.js",
  "editor/index.html",
  "plugins/design-plugin.js",
]) {
  if (!existsSync(join(dist, f))) throw new Error(`Build is missing dist/${f}`);
}
console.log("desktop: built dist/");
