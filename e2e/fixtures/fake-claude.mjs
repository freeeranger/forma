#!/usr/bin/env node
/**
 * A stand-in for the `claude` CLI in tests (DESIGN_CLAUDE_BIN). It answers
 * --version and `auth status`, and for -p speaks Claude Code's stream-json:
 * it calls the design's MCP server from --mcp-config (with its headers, like
 * the real one) and streams text, a tool call and a result.
 *   FAKE_CLAUDE_SIGNED_OUT=1   auth status says signed out; -p fails to authenticate
 * A prompt containing "LIMIT" ends in a usage-limit error. With --input-format stream-json it reads one
 * user message (text and image blocks) and says how many images it got; a retried message says so too.
 */
import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const args = process.argv.slice(2);
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const signedOut = process.env.FAKE_CLAUDE_SIGNED_OUT === "1";
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);

if (args[0] === "--version") {
  console.log("9.9.9 (Claude Code)");
  process.exit(0);
}
if (args[0] === "auth" && args[1] === "status") {
  console.log(JSON.stringify({ loggedIn: !signedOut, authMethod: signedOut ? "none" : "claude.ai" }, null, 2));
  process.exit(signedOut ? 1 : 0);
}
if (!args.includes("-p")) process.exit(2);

let prompt = "";
for await (const c of process.stdin) prompt += c;
let images = 0;
if (flag("--input-format") === "stream-json") {
  const msg = JSON.parse(prompt.trim().split("\n")[0]);
  const content = msg.message.content;
  images = content.filter((b) => b.type === "image" && b.source?.type === "base64" && b.source.data).length;
  prompt = content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n");
}
const retried = /discarded your previous reply/.test(prompt);
const session = flag("--resume") ?? randomUUID();
const base = { session_id: session, parent_tool_use_id: null };
const config = JSON.parse(flag("--mcp-config"));
const server = config.mcpServers.design;
out({
  type: "system",
  subtype: "init",
  ...base,
  tools: [],
  mcp_servers: [{ name: "design", status: "connected" }],
  model: flag("--model") ?? "claude-fake",
});

if (signedOut) {
  out({ type: "result", subtype: "success", is_error: true, ...base, result: "Not logged in · Please run /login" });
  process.exit(1);
}
if (prompt.includes("LIMIT")) {
  out({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: Math.floor(Date.now() / 1000) + 3600 } });
  out({ type: "result", subtype: "error_during_execution", is_error: true, ...base, result: "Usage limit reached" });
  process.exit(1);
}

const delta = (text) =>
  out({ type: "stream_event", ...base, event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } });
delta(`On it. ${images ? `Got ${images} image${images === 1 ? "" : "s"}. ` : ""}${retried ? "Trying again. " : ""}`);
const input = { html: `<div data-name="Claude Code frame" style="width: 400px"><p>Resumed: ${flag("--resume") ? "yes" : "no"}</p></div>` };
out({ type: "assistant", ...base, message: { content: [{ type: "tool_use", id: "toolu_1", name: "mcp__design__draw", input }] } });

const client = new Client({ name: "claude-code", version: "9.9.9" });
await client.connect(new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers: server.headers } }));
const r = await client.callTool({ name: "draw", arguments: input });
await client.close();
out({
  type: "user",
  ...base,
  message: { content: [{ type: "tool_result", tool_use_id: "toolu_1", is_error: !!r.isError, content: r.content }] },
});

delta("Made a **frame** for you.");
out({ type: "result", subtype: "success", is_error: false, ...base, stop_reason: "end_turn", result: "On it. Made a frame for you." });
