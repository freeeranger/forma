/**
 * Compiles the server (with @design/core bundled in) to dist/cli.js and copies
 * the editor build to dist/editor, so the published package runs on plain Node.
 *   npx tsx scripts/build.ts
 */
import { execSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const dist = join(root, "dist");
rmSync(dist, { recursive: true, force: true });

// Editor first: dist/editor is served as the UI.
const editor = resolve(root, "../editor");
execSync("npm run build", { cwd: editor, stdio: "inherit" });
cpSync(join(editor, "dist"), join(dist, "editor"), { recursive: true });
// npm shows the package folder's README and ships its LICENSE: use the repo's.
for (const f of ["README.md", "LICENSE"]) cpSync(resolve(root, "../..", f), join(root, f));
// Built-in plugins (and the plugin SDK) are served from dist/plugins.
cpSync(join(root, "plugins"), join(dist, "plugins"), { recursive: true });

await build({
  entryPoints: [join(root, "src/cli.ts")],
  outfile: join(dist, "cli.js"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  // Runtime dependencies stay external (installed from npm); workspace code is bundled.
  external: Object.keys(pkg.dependencies ?? {}),
  banner: { js: "#!/usr/bin/env node" },
  sourcemap: "linked",
  logLevel: "info",
});
if (!existsSync(join(dist, "editor", "index.html"))) throw new Error("editor build missing");
if (!existsSync(join(dist, "plugins", "design-plugin.js"))) throw new Error("plugins missing");
