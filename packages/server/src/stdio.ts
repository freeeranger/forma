/**
 * `design mcp-stdio [url]`: a bridge for MCP clients that only launch stdio
 * servers (e.g. Claude Desktop's config file). It relays JSON-RPC between
 * stdin/stdout and a running design server's HTTP endpoint, unchanged.
 * Everything human-readable goes to stderr: stdout belongs to the protocol.
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export async function runStdioBridge(url: string, opts: { token?: string } = {}) {
  const target = new URL(url);
  const stdio = new StdioServerTransport();
  const http = new StreamableHTTPClientTransport(target, {
    requestInit: opts.token ? { headers: { authorization: `Bearer ${opts.token}` } } : undefined,
  });
  const log = (msg: string) => process.stderr.write(`[design mcp-stdio] ${msg}\n`);

  stdio.onmessage = (message) => {
    http.send(message).catch((e: Error) => {
      log(`can't reach ${target.href}: ${e.message}. Is the design server running?`);
      // Answer requests so the client doesn't hang waiting.
      if ("id" in message && "method" in message) {
        void stdio.send({
          jsonrpc: "2.0",
          id: message.id,
          error: { code: -32000, message: `design server unreachable at ${target.href}` },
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
