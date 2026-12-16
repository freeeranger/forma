/**
 * forma [folder.forma] [--port 7777]     open a design locally
 * forma serve --data <dir> [--port …]     host designs for a team (accounts, sharing, remote MCP)
 * forma mcp-stdio [url]                   stdio ⇄ HTTP bridge for MCP clients that need stdio
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);

const HELP = `
  forma [folder.forma] [--port 7777]
    Opens (or creates) a design folder and starts the editor and MCP server on this machine.

  forma serve --data <dir> [--port 7777] [--public-url https://forma.example.com]
    Hosts designs for a team: accounts, files, share links, live collaboration,
    and a remote MCP endpoint with OAuth for claude.ai and ChatGPT connectors.
    Put it behind HTTPS (a reverse proxy) and set --public-url to its address.

  forma mcp-stdio [http://localhost:7777/mcp] [--token <t>]
    Bridges stdio to a running Forma server, for MCP clients that only start stdio servers.

  Options
    --port <n>       Port (default 7777, or $PORT)
    --host <addr>    Interface to listen on (local default 127.0.0.1; serve default 0.0.0.0)
    --dev            Serve only the API; use the Vite dev server for the editor
    --no-signup      (serve) Only existing accounts can sign in
    -v, --version
    -h, --help

  Connect an agent (Claude Code shown; any MCP client works):
    claude mcp add --transport http forma http://localhost:7777/mcp
`;

function flag(name: string): string | undefined {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const value = args[i + 1];
  if (value === undefined || value.startsWith("--")) {
    console.error(`${name} needs a value.`);
    process.exit(2);
  }
  args.splice(i, 2);
  return value;
}
function bool(name: string): boolean {
  const i = args.indexOf(name);
  if (i >= 0) args.splice(i, 1);
  return i >= 0;
}

async function main() {
  if (bool("--version") || bool("-v")) {
    console.log(JSON.parse(readFileSync(resolve(here, "../package.json"), "utf8")).version);
    return;
  }
  if (bool("--help") || bool("-h")) {
    console.log(HELP);
    return;
  }
  const port = Number(flag("--port") ?? process.env.PORT ?? 7777);
  const host = flag("--host");
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new Error(`Invalid port.`);

  if (args[0] === "mcp-stdio") {
    const token = flag("--token");
    const { runStdioBridge } = await import("./stdio");
    await runStdioBridge(args[1] ?? `http://localhost:${port}/mcp`, { token });
    return;
  }
  if (args[0] === "serve") {
    const data = flag("--data") ?? process.env.FORMA_DATA;
    if (!data) throw new Error("forma serve needs --data <dir> (where accounts and files are stored).");
    const { startHosted } = await import("./hosted/server");
    await startHosted({
      dataDir: resolve(data),
      port,
      host: host ?? "0.0.0.0",
      publicUrl: flag("--public-url") ?? process.env.FORMA_PUBLIC_URL ?? `http://localhost:${port}`,
      dev: bool("--dev"),
      allowSignup: !bool("--no-signup"),
    });
    return;
  }
  const dev = bool("--dev");
  const { startLocal } = await import("./local");
  const { upgradeFolder } = await import("./format");
  await startLocal({ dir: upgradeFolder(resolve(args[0] ?? "untitled.forma")), port, host, dev });
}

// Last resort: a stray rejection is logged, not fatal (one bad request must not stop the server).
process.on("unhandledRejection", (e) => console.error("[design] unhandled:", e));

main().catch((e: Error) => {
  console.error(e.message);
  process.exit(1);
});
