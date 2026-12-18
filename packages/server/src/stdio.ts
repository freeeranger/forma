/**
 * `forma mcp-stdio [url]`: a bridge for MCP clients that only launch stdio
 * servers (e.g. Claude Desktop's config file). It relays JSON-RPC between
 * stdin/stdout and a running Forma server's HTTP endpoint, unchanged. Its requests carry the
 * client's own name (from `initialize`) as their User-Agent, so the server can tell who is connected.
 * Everything human-readable goes to stderr: stdout belongs to the protocol.
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export async function runStdioBridge(url: string, opts: { token?: string } = {}) {
  const target = new URL(url);
  const stdio = new StdioServerTransport();
  // Read on every request (the transport doesn't copy them).
  const headers: Record<string, string> = opts.token ? { authorization: `Bearer ${opts.token}` } : {};
  const http = new StreamableHTTPClientTransport(target, { requestInit: { headers } });
  const log = (msg: string) => process.stderr.write(`[forma mcp-stdio] ${msg}\n`);

  stdio.onmessage = (message) => {
    const client = "method" in message && message.method === "initialize" ? clientName(message.params) : null;
    if (client) headers["user-agent"] = `${client} (forma mcp-stdio)`;
    http.send(message).catch((e: Error) => {
      log(`can't reach ${target.href}: ${e.message}. Is the Forma server running?`);
      // Answer requests so the client doesn't hang waiting.
      if ("id" in message && "method" in message) {
        void stdio.send({
          jsonrpc: "2.0",
          id: message.id,
          error: { code: -32000, message: `Forma server unreachable at ${target.href}` },
        });
      }
    });
  };
  http.onmessage = (message) => void stdio.send(message);
  http.onerror = (e) => log(e.message);
  stdio.onclose = () => void http.close().finally(() => process.exit(0));

  await http.start();
  await stdio.start();
  log(`relaying to ${target.href}`);
}

/** "claude-ai/0.14.0" from an initialize request's clientInfo (names only of safe characters). */
function clientName(params: unknown): string | null {
  const info = (params as { clientInfo?: { name?: unknown; version?: unknown } } | undefined)?.clientInfo;
  const clean = (v: unknown) => (typeof v === "string" ? v.replace(/[^\w.\- ]/g, "").slice(0, 60) : "");
  const name = clean(info?.name);
  const version = clean(info?.version);
  return name ? (version ? `${name}/${version}` : name) : null;
}
