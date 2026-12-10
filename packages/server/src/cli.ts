/**
 * design [folder.design] [--port 7777]
 *
 * Starts the local server: editor UI, live sync and the MCP endpoint.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createMcpHandler } from "./mcp";
import { closeRenderer } from "./render";
import { DesignStore } from "./store";
import { SyncServer } from "./sync";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);

if (args.includes("--version") || args.includes("-v")) {
  console.log(JSON.parse(readFileSync(resolve(here, "../package.json"), "utf8")).version);
  process.exit(0);
}
if (args.includes("--help") || args.includes("-h")) {
  console.log(`
  design [folder.design] [--port 7777]

  Opens (or creates) a design folder and starts the editor and MCP server.

  Options
    --port <n>   Port for the editor and MCP endpoint (default 7777, or $PORT)
    --dev        Serve only the API; use the Vite dev server for the editor
    -v, --version
    -h, --help

  Connect an agent (Claude Code shown; any MCP client works):
    claude mcp add --transport http design http://localhost:7777/mcp
`);
  process.exit(0);
}
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args.splice(i, 2)[1] : undefined;
};
const devMode = args.includes("--dev") && !!args.splice(args.indexOf("--dev"), 1);
const port = Number(flag("--port") ?? process.env.PORT ?? 7777);
const dir = resolve(args[0] ?? "untitled.design");

// dist/editor in the published package; the editor workspace's build in the repo.
const editorDist = [resolve(here, "editor"), resolve(here, "../../editor/dist")].find((d) => existsSync(join(d, "index.html"))) ?? resolve(here, "../../editor/dist");

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
};

const IMAGE_EXT: Record<string, string> = {
  "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif",
  "image/webp": ".webp", "image/avif": ".avif", "image/svg+xml": ".svg",
};
const MAX_UPLOAD = 25 * 1024 * 1024;

async function main() {
  const store = new DesignStore(dir);
  await store.open();

  const mcpUrl = `http://localhost:${port}/mcp`;
  const sync = new SyncServer(store, mcpUrl);
  const mcp = createMcpHandler(store, sync, port);

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname === "/mcp") return mcp(req, res);

    // Images live in <design>/assets/ and frames reference them as ../assets/<file>.
    if (url.pathname === "/assets" && req.method === "POST") {
      const ext = IMAGE_EXT[(req.headers["content-type"] ?? "").split(";")[0]];
      if (!ext) return void res.writeHead(415).end("Only images can be uploaded.");
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_UPLOAD) return void res.writeHead(413).end("Image is larger than 25 MB.");
        chunks.push(chunk);
      }
      const data = Buffer.concat(chunks);
      const name = createHash("sha1").update(data).digest("hex").slice(0, 12) + ext;
      await mkdir(join(dir, "assets"), { recursive: true });
      if (!existsSync(join(dir, "assets", name))) await writeFile(join(dir, "assets", name), data);
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ src: `../assets/${name}` }));
      return;
    }
    if (url.pathname.startsWith("/assets/")) {
      const assets = resolve(dir, "assets");
      const file = resolve(assets, decodeURIComponent(url.pathname.slice("/assets/".length)));
      if (!file.startsWith(assets + "/") || !existsSync(file)) return void res.writeHead(404).end();
      res.writeHead(200, {
        "content-type": MIME[extname(file).toLowerCase()] ?? "application/octet-stream",
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'", // SVGs can't run scripts
      });
      res.end(await readFile(file));
      return;
    }
    if (devMode) {
      res.writeHead(200, { "content-type": "text/plain" }).end("Dev mode: open the Vite URL (http://localhost:5173).");
      return;
    }
    // Static editor build (single-page app).
    const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    let file = resolve(editorDist, rel);
    if (!file.startsWith(editorDist) || !existsSync(file)) file = join(editorDist, "index.html");
    if (!existsSync(file)) {
      res.writeHead(500, { "content-type": "text/plain" }).end("Editor not built. Run `npm run build` first.");
      return;
    }
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
    res.end(await readFile(file));
  });

  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const origin = req.headers.origin ?? "";
    // Only local pages may connect to the live document.
    if (url.pathname !== "/ws" || (origin && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) {
      socket.destroy();
      return;
    }
    sync.handleUpgrade(req, socket, head);
  });

  server.on("error", (e: NodeJS.ErrnoException) => {
    if (e.code === "EADDRINUSE") {
      console.error(`Port ${port} is already in use (another design server?). Try --port ${port + 1}.`);
      process.exit(1);
    }
    throw e;
  });
  server.listen(port, "127.0.0.1", () => {
    const editorUrl = devMode ? "http://localhost:5173" : `http://localhost:${port}`;
    console.log(`
  design: ${store.name}  (${dir})

  Editor   ${editorUrl}
  MCP      ${mcpUrl}

  Connect Claude Code:
    claude mcp add --transport http design ${mcpUrl}
`);
  });

  const shutdown = async () => {
    await store.close();
    await closeRenderer();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
