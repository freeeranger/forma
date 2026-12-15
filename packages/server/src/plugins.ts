/**
 * Plugins: small web apps that extend the editor. A plugin is a folder with
 * a manifest.json and an HTML entry:
 *
 *   plugins/contrast/manifest.json   { "name": "Contrast checker", "description": "…", "main": "index.html" }
 *   plugins/contrast/index.html
 *
 * The editor runs a plugin in a sandboxed iframe (no same-origin, no network)
 * and talks to it with postMessage; see docs/plugins.md. Plugins come from
 * the design's plugins/ folder and from the built-in set that ships here.
 */
import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { isInside } from "./paths";
import { fileURLToPath } from "node:url";

export type PluginInfo = { id: string; name: string; description: string; main: string; builtin: boolean; width?: number; height?: number };

const here = dirname(fileURLToPath(import.meta.url));
/** Built-in plugins: dist/plugins in the package, packages/server/plugins in the repo. */
const BUILTIN = [resolve(here, "plugins"), resolve(here, "../plugins")].find((d) => existsSync(d)) ?? resolve(here, "../plugins");
const SDK = "design-plugin.js";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".woff2": "font/woff2",
};

async function readPlugin(root: string, id: string, builtin: boolean): Promise<PluginInfo | null> {
  if (!/^[\w-]+$/.test(id)) return null;
  const manifest = join(root, id, "manifest.json");
  if (!existsSync(manifest)) return null;
  try {
    const m = JSON.parse(await readFile(manifest, "utf8")) as Partial<PluginInfo>;
    const main = typeof m.main === "string" && /^[\w./-]+$/.test(m.main) && !m.main.includes("..") ? m.main : "index.html";
    return {
      id,
      builtin,
      main,
      name: String(m.name ?? id).slice(0, 60),
      description: String(m.description ?? "").slice(0, 300),
      width: Number(m.width) || undefined,
      height: Number(m.height) || undefined,
    };
  } catch {
    return null;
  }
}

async function pluginsIn(root: string, builtin: boolean): Promise<PluginInfo[]> {
  if (!existsSync(root)) return [];
  const out: PluginInfo[] = [];
  for (const id of await readdir(root)) {
    if ((await stat(join(root, id))).isDirectory()) {
      const p = await readPlugin(root, id, builtin);
      if (p) out.push(p);
    }
  }
  return out;
}

/** Built-in plugins first, then the design's own (a design plugin with the same id wins). */
export async function listPlugins(designDir: string): Promise<PluginInfo[]> {
  const own = await pluginsIn(join(designDir, "plugins"), false);
  const builtin = (await pluginsIn(BUILTIN, true)).filter((b) => !own.some((o) => o.id === b.id));
  return [...builtin, ...own].sort((a, b) => a.name.localeCompare(b.name));
}

/** A file inside a plugin folder (the SDK is available to every plugin). */
export async function pluginFile(designDir: string, id: string, rel: string): Promise<{ data: Buffer; type: string } | null> {
  if (!/^[\w-]+$/.test(id)) return null;
  for (const root of [join(designDir, "plugins"), BUILTIN]) {
    const base = resolve(root, id);
    if (!existsSync(join(base, "manifest.json"))) continue;
    const file = resolve(base, rel || "index.html");
    if (!isInside(base, file)) return null;
    const path = existsSync(file) ? file : rel === SDK ? join(BUILTIN, SDK) : null;
    if (!path) return null;
    return { data: await readFile(path), type: TYPES[extname(path).toLowerCase()] ?? "application/octet-stream" };
  }
  return null;
}
