#!/usr/bin/env node
/**
 * A stand-in for the `claude` CLI in tests (FORMA_CLAUDE_BIN). It answers
 * --version and `auth status`, and for -p speaks Claude Code's stream-json:
 * it calls the design's MCP server from --mcp-config (with its headers, like
 * the real one) and streams text, a tool call and a result.
 *   FAKE_CLAUDE_SIGNED_OUT=1   auth status says signed out; -p fails to authenticate
 *   FAKE_CLAUDE_ACCOUNTS=<file>  the config folders that are signed in, one per line (the others are signed out)
 * A prompt containing "LIMIT" ends in a usage-limit error. With --input-format stream-json it reads the
 * first user message (text and image blocks) and says how many images it got; a retried message says so too.
 * The input stays open after it (as the design server keeps it): "STEER" waits for a second user message
 * (steering), echoes it back like --replay-user-messages, and replies with what it read.
 * A message sent with a selection ("[Scope: …]") edits the selected layer, draws a new frame, then edits
 * another existing frame, and says whether each tool result warned about leaving the selection.
 * "SLOWLY" takes its time (40s) before it does anything.
 * "WHAT-BEFORE" replies with what it was told of the conversation before the message (nothing, when it was there), and
 * whether it's a session it had. A session "gone" is one it doesn't have.
 * "SHOW-ARGS" replies with how it was started (access: permission mode, prompt tool, tools, turn limit,
 * working folder), "SHOW-ENV <name>" with an environment variable it was given. "RUN-COMMAND" runs a Bash command, asking first through --permission-prompt-tool
 * (the design server's permission tool) like the real one, and says whether it was allowed.
 * Asked for its models (a control request instead of a message) it has a few made-up ones, one of them too new for it.
 *   FAKE_CLAUDE_STATE=<file>   JSON { version, newest, slow, fail }: `update` installs `newest` (after `slow` ms, or
 *                              fails with `fail`), and the newer version has the newer model
 */
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const args = process.argv.slice(2);
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const accounts = process.env.FAKE_CLAUDE_ACCOUNTS && readFileSync(process.env.FAKE_CLAUDE_ACCOUNTS, "utf8").split("\n");
const signedOut =
  process.env.FAKE_CLAUDE_SIGNED_OUT === "1" || (accounts && !accounts.includes(process.env.CLAUDE_CONFIG_DIR ?? ""));
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);

const stateFile = process.env.FAKE_CLAUDE_STATE;
const state = { version: "9.9.9", ...(stateFile && existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : {}) };

if (args[0] === "--version") {
  console.log(`${state.version} (Claude Code)`);
  process.exit(0);
}
if (args[0] === "update") {
  console.log(`Current version: ${state.version}\nChecking for updates...`);
  await new Promise((resolve) => setTimeout(resolve, state.slow ?? 0));
  if (state.fail) {
    console.error(`Error: Failed to install native update\n${state.fail}`);
    process.exit(1);
  }
  if (state.newest && state.newest !== state.version) {
    writeFileSync(stateFile, JSON.stringify({ ...state, version: state.newest }));
    console.log(`Successfully updated from ${state.version} to version ${state.newest}`);
  } else console.log(`Claude Code is up to date (${state.version})`);
  process.exit(0);
}
if (args[0] === "auth" && args[1] === "status") {
  console.log(JSON.stringify({ loggedIn: !signedOut, authMethod: signedOut ? "none" : "claude.ai" }, null, 2));
  process.exit(signedOut ? 1 : 0);
}
if (!args.includes("-p")) process.exit(2);

// The first line is the message; later ones (steering) come while it works.
const later = [];
let wake = () => {};
let firstLine;
const first = new Promise((resolve) => (firstLine = resolve));
let lines = 0;
createInterface({ input: process.stdin }).on("line", (l) => {
  if (!l.trim()) return;
  if (lines++ === 0) return firstLine(l);
  later.push(l);
  wake();
});
process.stdin.on("end", () => {
  firstLine("");
  wake();
});
let prompt = await first;
let images = 0;

// Asked something about itself, instead of sent a message (chat/claudeModels.ts).
if (/^\{"type":"control_request"/.test(prompt)) {
  const current = state.version !== "9.9.9";
  const newest = current ? ["claude-opus-9-5", "Opus 9.5"] : ["claude-opus-9-1", "Opus 9.1"];
  const model = (value, resolvedModel, displayName, description, more = {}) => ({ value, resolvedModel, displayName, description, ...more });
  const thinks = (n = 5) => ({ supportsEffort: true, supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"].slice(0, n) });
  const models = [
    model("default", newest[0], "Default (recommended)", `${newest[1]} · For complex work`, thinks()),
    model("opus", ...newest, "For complex work", thinks()),
    model("sonnet", "claude-sonnet-9-1", "Sonnet 9.1", "For simpler tasks", thinks(3)),
    model("haiku", "claude-haiku-9", "Haiku 9", "For quick answers"),
    ...(current ? [model("claude-opus-9-1", "claude-opus-9-1", "Opus 9.1", "For complex work", { overflow: true, ...thinks() })] : []),
    model("claude-opus-9", "claude-opus-9", "Opus 9", "For complex work", { overflow: true, ...thinks() }),
  ];
  const tooNew = model("claude-opus-9-5", "claude-opus-9-5", "Opus 9.5", "Not supported in this version of Claude Code", { disabled: true });
  const answer = (line) => {
    const { request_id, request } = JSON.parse(line);
    const all = request.subtype === "list_models" && !current ? [...models, tooNew] : models;
    const response = { models: all, account: { email: "someone@example.com" } };
    out({ type: "control_response", response: { subtype: "success", request_id, response } });
  };
  answer(prompt);
  wake = () => {
    for (const l of later.splice(0)) answer(l);
  };
  wake();
  await new Promise((resolve) => process.stdin.on("end", resolve));
  process.exit(0);
}
if (flag("--input-format") === "stream-json") {
  const msg = JSON.parse(prompt);
  const content = msg.message.content;
  images = content.filter((b) => b.type === "image" && b.source?.type === "base64" && b.source.data).length;
  prompt = content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n");
}
// What it's told about a conversation it wasn't there for (chat/handoff.ts) comes first, and is no message to it.
const told = /^\[(?:Earlier in|Since your|The message below)[\s\S]*\[End of what [^\]]*\]\n\n/.exec(prompt)?.[0] ?? "";
prompt = prompt.slice(told.length);
const retried = /discarded the previous reply/.test(prompt);
const session = flag("--resume") ?? randomUUID();
if (session === "gone") {
  console.error(`No conversation found with session ID: ${session}`);
  process.exit(1);
}
const base = { session_id: session, parent_tool_use_id: null };
const config = JSON.parse(flag("--mcp-config"));
const server = config.mcpServers.forma;
out({
  type: "system",
  subtype: "init",
  ...base,
  tools: [],
  mcp_servers: [{ name: "forma", status: "connected" }],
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

const finish = (reply) => {
  delta(reply);
  out({ type: "result", subtype: "success", is_error: false, ...base, stop_reason: "end_turn", result: reply });
  process.exit(0);
};
const delta = (text) =>
  out({ type: "stream_event", ...base, event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } });
delta(`On it. ${images ? `Got ${images} image${images === 1 ? "" : "s"}. ` : ""}${retried ? "Trying again. " : ""}`);

if (prompt.includes("STEER")) {
  // Wait for a message sent while it works (up to 10s), read it, and say what it read.
  await new Promise((resolve) => {
    if (later.length) return resolve();
    wake = resolve;
    setTimeout(resolve, 10_000);
  });
  const read = later.map((l) => JSON.parse(l));
  for (const m of read) out({ type: "user", ...base, uuid: m.uuid, message: m.message, isReplay: true });
  const texts = read.map((m) => m.message.content.find((b) => b.type === "text").text.split("\n").pop());
  finish(texts.length ? `Read while working: ${texts.join(" / ")}.` : "Nothing came.");
}

// Long enough to go and do something else.
if (prompt.includes("SLOWLY")) await new Promise((resolve) => setTimeout(resolve, 40_000));

if (prompt.includes("WHAT-BEFORE")) finish(`resumed=${args.includes("--resume")} told: ${told.replace(/\s+/g, " ").trim() || "nothing"}`);

if (prompt.includes("SHOW-ARGS")) {
  const tools = args.includes("--tools") ? `"${flag("--tools")}"` : "all";
  finish(
    `mode=${flag("--permission-mode") ?? "none"} ask=${flag("--permission-prompt-tool") ?? "none"} strict=${args.includes("--strict-mcp-config")} ` +
      `tools=${tools} skip=${args.includes("--dangerously-skip-permissions")} turns=${flag("--max-turns") ?? "unlimited"} ` +
      `effort=${flag("--effort") ?? "none"} cwd=${process.cwd()}`,
  );
}

const asksFor = /SHOW-ENV (\w+)/.exec(prompt)?.[1];
if (asksFor) finish(`${asksFor}=${process.env[asksFor] ?? "(none)"}`);

const client = new Client({ name: "claude-code", version: "9.9.9" });
await client.connect(new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers: server.headers } }));
let n = 0;
const call = async (name, input) => {
  const id = `toolu_${++n}`;
  out({ type: "assistant", ...base, message: { content: [{ type: "tool_use", id, name: `mcp__forma__${name}`, input }] } });
  const r = await client.callTool({ name, arguments: input });
  out({ type: "user", ...base, message: { content: [{ type: "tool_result", tool_use_id: id, is_error: !!r.isError, content: r.content }] } });
  return r.content.map((c) => c.text ?? "").join("\n");
};
if (prompt.includes("RUN-COMMAND")) {
  const id = "toolu_bash";
  const input = { command: "echo hi", description: "Say hi" };
  out({ type: "assistant", ...base, message: { content: [{ type: "tool_use", id, name: "Bash", input }] } });
  const tool = flag("--permission-prompt-tool");
  let allowed = args.includes("--dangerously-skip-permissions");
  if (tool) {
    const r = await client.callTool({ name: tool.replace(/^mcp__forma__/, ""), arguments: { tool_name: "Bash", input, tool_use_id: id } });
    allowed = JSON.parse(r.content[0].text).behavior === "allow";
  }
  out({ type: "user", ...base, message: { content: [{ type: "tool_result", tool_use_id: id, is_error: !allowed, content: allowed ? "hi" : "denied" }] } });
  await client.close();
  finish(`Command ${allowed ? "allowed" : "denied"}.`);
}

// More than fits on a line, in every way a reply can have it.
if (prompt.includes("LONG-LINES")) {
  for (const n of ["first", "second", "third"])
    await call("draw", { html: `<div data-name="The ${n} of the frames with a long name" style="width: 200px; height: 100px"></div>`, look: false });
  await client.close();
  const word = "a-word-that-goes-on/".repeat(12);
  const cells = "| a column with words ".repeat(8);
  finish(`Long: \`${word}\` and https://example.com/${word}\n\n${cells}|\n${"|---".repeat(8)}|\n${cells}|\n\n\`\`\`css\n${word}\n\`\`\``);
}

const warned = (text) => /Outside the selection/.test(text);

const scoped = /\[Scope:[^\]]*\]\n#(\w+) "/.exec(prompt);
if (scoped) {
  const sel = scoped[1];
  const inside = await call("edit", { changes: [{ id: sel, style: { padding: "24px" } }], look: false });
  const made = await call("draw", { html: `<div data-name="Stray frame" style="width: 200px; height: 100px"></div>`, look: false });
  const mine = /#(\w+)/.exec(made.slice(made.indexOf("Stray frame")))?.[1];
  const found = await call("search", { kind: "frame" });
  const other = [...found.matchAll(/^frame "[^"]*" #(\w+)/gm)].map((m) => m[1]).find((id) => id !== sel && id !== mine);
  const outside = await call("edit", { changes: [{ id: other, style: { opacity: "0.9" } }], look: false });
  await client.close();
  const reply = `Scoped to #${sel}. Inside: ${warned(inside) ? "flagged" : "clean"}. New frame: ${warned(made) ? "flagged" : "clean"}. Outside: ${warned(outside) ? "flagged" : "missed"}.`;
  delta(reply);
  out({ type: "result", subtype: "success", is_error: false, ...base, stop_reason: "end_turn", result: reply });
  process.exit(0);
}

await call("draw", { html: `<div data-name="Claude Code frame" style="width: 400px"><p>Resumed: ${flag("--resume") ? "yes" : "no"}</p></div>` });
await client.close();

delta("Made a **frame** for you.");
out({ type: "result", subtype: "success", is_error: false, ...base, stop_reason: "end_turn", result: "On it. Made a frame for you." });
