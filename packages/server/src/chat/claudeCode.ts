/**
 * The "Claude Code" chat provider (local mode only): runs the person's own
 * installed `claude` CLI headless, on whatever login it already has (their
 * Claude plan or their own key), pointed at this design's MCP server.
 *
 * Anthropic's terms allow someone to use the unmodified Claude Code binary
 * with their own subscription, but not apps that handle Claude credentials.
 * So this never reads, stores or passes credentials: it starts the program,
 * and the person signs in through Claude Code itself (`claude auth login`).
 * Hosted servers never offer it (that would run Claude for other people).
 *
 * The spawned Claude Code reaches the design through MCP like any agent. Its
 * requests carry a per-turn token so the server attributes them to this chat
 * turn: one "Undo AI" step and chat highlights, like the other providers.
 *
 * Access (settings): by default it gets only the design's tools. With full access it's Claude Code
 * as in a terminal, working in the folder the design is in: its own tools, the person's CLAUDE.md,
 * skills and MCP servers. What it asks before acting follows Claude Code's permission modes; the
 * questions come to the chat (the design server's `permission` tool) and wait for an answer.
 */
import { spawn, execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { IncomingMessage } from "node:http";
import { PERMISSION_TOOL } from "../mcp";
import { type Access, configDir } from "../settings";
import type { ToolContext } from "../tools";
import { claudeCommand } from "./claudeBin";
import { ChatError, type ChatImage } from "./shared";
import { claudeToolStep, describeStep, permissionQuestion, type Step } from "./steps";

export const TURN_HEADER = "x-design-chat-turn";
const PREFIX = "mcp__design__";

// ---------- turn attribution ----------

const turns = new Map<string, ToolContext>();

/** The chat turn an MCP request belongs to (a Claude Code turn started by the chat), if any. */
export function chatTurnContext(req: IncomingMessage): ToolContext | undefined {
  const token = req.headers[TURN_HEADER];
  return typeof token === "string" ? turns.get(token) : undefined;
}

// ---------- permission questions ----------

/** Questions waiting for the person, by id: answering resolves them. */
const questions = new Map<string, (allow: boolean) => void>();

/** The person's answer from the chat. False if there's no such question (answered, or its turn ended). */
export function answerPermission(id: string, allow: boolean): boolean {
  const answer = questions.get(id);
  answer?.(allow);
  return !!answer;
}

// ---------- availability ----------

export type ClaudeCodeStatus = {
  installed: boolean;
  version?: string;
  loggedIn?: boolean;
  /** "claude.ai" (a Claude plan), "api_key", … as Claude Code reports it. */
  authMethod?: string;
};

function run(args: string[], timeout = 15_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const cmd = claudeCommand();
    execFile(cmd.file, [...cmd.args, ...args], { timeout, env: childEnv(), maxBuffer: 1 << 20 }, (err, stdout) =>
      err ? reject(err) : resolve(stdout),
    );
  });
}

let cached: { at: number; status: ClaudeCodeStatus } | null = null;

/** Is Claude Code installed and signed in? Cached briefly; `fresh` re-checks (after the person signs in). */
export async function claudeCodeStatus(fresh = false): Promise<ClaudeCodeStatus> {
  if (!fresh && cached && Date.now() - cached.at < 30_000) return cached.status;
  let status: ClaudeCodeStatus;
  try {
    const version = (await run(["--version"])).trim().split(/\s/)[0];
    status = { installed: true, version };
    try {
      // Only the status flags are kept (never the account details it also prints).
      const auth = JSON.parse(await run(["auth", "status", "--json"])) as { loggedIn?: boolean; authMethod?: string };
      status.loggedIn = auth.loggedIn === true;
      status.authMethod = typeof auth.authMethod === "string" ? auth.authMethod : undefined;
    } catch (e) {
      // `auth status` exits non-zero when signed out.
      const out = (e as { stdout?: string }).stdout ?? "";
      status.loggedIn = /"loggedIn"\s*:\s*true/.test(out);
    }
  } catch {
    status = { installed: false };
  }
  cached = { at: Date.now(), status };
  return status;
}

/** The child's environment: ours, minus the marker that makes Claude Code think it's nested in another session. */
function childEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;
  return env;
}

// ---------- one turn ----------

type StreamLine = {
  type?: string;
  subtype?: string;
  session_id?: string;
  event?: { type?: string; content_block?: { type?: string }; delta?: { type?: string; text?: string; thinking?: string } };
  parent_tool_use_id?: string | null;
  message?: {
    content?: { type?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string; is_error?: boolean; content?: unknown }[];
  };
  mcp_servers?: { name?: string; status?: string }[];
  rate_limit_info?: { status?: string; resetsAt?: number };
  is_error?: boolean;
  result?: string;
  errors?: string[];
  stop_reason?: string | null;
  terminal_reason?: string;
};

export type ClaudeCodeTurn = {
  /** "" lets Claude Code pick its default model. */
  model: string;
  access: Access;
  /** The design's folder: with full access Claude Code works in the folder it's in. */
  designDir: string;
  /** Claude Code's session id from the previous turn, to continue the conversation. */
  sessionId?: string;
  system: string;
  userText: string;
  /** Images the person attached: sent as image blocks in a stream-json user message. */
  images?: ChatImage[];
  mcpUrl: string;
  /** Tool calls in this turn run with this context (origin = the chat turn). */
  ctx: ToolContext;
  emit: (
    e:
      | { type: "text" | "thinking"; delta: string }
      | ({ type: "tool"; id: string; name: string } & Step)
      | { type: "tool-result"; id: string; ok: boolean; summary: string }
      | { type: "permission"; id: string; title: string; detail: string }
      | { type: "notice"; text: string },
  ) => void;
  signal: AbortSignal;
};

const firstLine = (s: string) => {
  const line = s.split("\n").find((l) => l.trim()) ?? "";
  return line.length > 160 ? `${line.slice(0, 159)}…` : line;
};

function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    const t = content.find((c) => c && typeof c === "object" && (c as { type?: string }).type === "text") as { text?: string } | undefined;
    if (t?.text) return t.text;
    if (content.some((c) => (c as { type?: string })?.type === "image")) return "Rendered";
  }
  return "";
}

/** One user message in Claude Code's stream-json input: the images as base64 image blocks, then the text. */
export function userMessage(text: string, images: ChatImage[]): string {
  const content = [
    ...images.map((img) => ({ type: "image", source: { type: "base64", media_type: img.mediaType, data: img.data } })),
    { type: "text", text },
  ];
  return `${JSON.stringify({ type: "user", message: { role: "user", content }, parent_tool_use_id: null, session_id: "" })}\n`;
}

/** The design's tools always run without asking (they're undoable); the rest per the access setting. */
function accessArgs(access: Access): string[] {
  const asks = ["--permission-prompt-tool", `${PREFIX}${PERMISSION_TOOL}`];
  switch (access) {
    case "design":
      // Only the design's tools: no shell, no file access, no web, none of the person's MCP servers.
      return ["--strict-mcp-config", "--tools", "", "--allowedTools", "mcp__design"];
    case "ask":
      return ["--allowedTools", "mcp__design", "--permission-mode", "default", ...asks];
    case "edits":
      return ["--allowedTools", "mcp__design", "--permission-mode", "acceptEdits", ...asks];
    case "all":
      return ["--allowedTools", "mcp__design", "--dangerously-skip-permissions"];
  }
}

/** Claude Code's own wording for "not signed in" varies by version; match the usual ones. */
const looksSignedOut = (s: string) => /log ?in|sign ?in|not authenticated|invalid api key|oauth|credentials/i.test(s);

/** Run one turn. Resolves with Claude Code's session id and why it stopped. */
export async function claudeCodeTurn(t: ClaudeCodeTurn): Promise<{ sessionId: string; stop: string }> {
  const token = randomUUID();
  const full = t.access !== "design";
  // This turn's questions, answered "no" if the turn ends first.
  const asked = new Set<string>();
  const askPermission = (tool: string, input: unknown) =>
    new Promise<{ allow: boolean; message?: string }>((resolve) => {
      if (t.signal.aborted) return resolve({ allow: false, message: "The person stopped the reply." });
      const id = randomUUID();
      asked.add(id);
      questions.set(id, (allow) => {
        questions.delete(id);
        asked.delete(id);
        resolve(allow ? { allow } : { allow, message: "The person said no. Don't retry it; say what you'd need instead." });
      });
      t.emit({ type: "permission", id, ...permissionQuestion(tool, input) });
    });
  turns.set(token, full && t.access !== "all" ? { ...t.ctx, askPermission } : t.ctx);
  // Design only: a fixed, empty working folder, so no project files or CLAUDE.md of some random
  // directory leak in. Full access: the folder the design is in, as if Claude Code were started there.
  // Either way Claude Code finds its sessions there again for --resume.
  const cwd = full ? dirname(t.designDir) : join(configDir(), "claude-code");
  await mkdir(cwd, { recursive: true });

  const mcpConfig = { mcpServers: { design: { type: "http", url: t.mcpUrl, headers: { [TURN_HEADER]: token } } } };
  // With images the message goes in as one stream-json user message (text otherwise, as plain as it gets).
  const images = t.images ?? [];
  const args = [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--input-format",
    images.length ? "stream-json" : "text",
    "--mcp-config",
    JSON.stringify(mcpConfig),
    ...accessArgs(t.access),
    "--append-system-prompt",
    t.system,
    // No --max-turns: a reply runs until it's done, or the person stops it.
  ];
  if (t.model) args.push("--model", t.model);
  if (t.sessionId) args.push("--resume", t.sessionId);

  try {
    return await new Promise((resolve, reject) => {
      const cmd = claudeCommand();
      const child = spawn(cmd.file, [...cmd.args, ...args], { cwd, env: childEnv(), stdio: ["pipe", "pipe", "pipe"] });
      let sessionId = t.sessionId ?? "";
      let stderr = "";
      let buf = "";
      let limited: { resetsAt?: number } | null = null;
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        t.signal.removeEventListener("abort", onAbort);
        fn();
      };
      const onAbort = () => {
        child.kill("SIGTERM");
        finish(() => resolve({ sessionId, stop: "stopped" }));
      };
      t.signal.addEventListener("abort", onAbort);

      const handle = (line: StreamLine) => {
        if (line.session_id) sessionId = line.session_id;
        // Messages from inside a subagent aren't part of the visible reply.
        if (line.parent_tool_use_id) return;
        switch (line.type) {
          case "system":
            if (line.subtype === "init") {
              const design = line.mcp_servers?.find((s) => s.name === "design");
              if (design && design.status !== "connected") {
                child.kill("SIGTERM");
                finish(() => reject(new Error(`Claude Code couldn't connect to this design (${design.status}).`)));
              }
            }
            return;
          case "rate_limit_event":
            if (line.rate_limit_info?.status && line.rate_limit_info.status !== "allowed")
              limited = { resetsAt: line.rate_limit_info.resetsAt };
            return;
          case "stream_event": {
            const d = line.event?.type === "content_block_delta" ? line.event.delta : undefined;
            if (d?.type === "text_delta" && d.text) t.emit({ type: "text", delta: d.text });
            else if (d?.type === "thinking_delta" && d.thinking) t.emit({ type: "thinking", delta: d.thinking });
            return;
          }
          case "assistant":
            // The complete message: tool calls with their input, for readable titles.
            for (const b of line.message?.content ?? []) {
              if (b.type !== "tool_use" || !b.id || !b.name) continue;
              if (b.name.startsWith(PREFIX)) {
                const name = b.name.slice(PREFIX.length);
                t.emit({ type: "tool", id: b.id, name, ...describeStep(name, b.input, t.ctx.ws.doc) });
              } else t.emit({ type: "tool", id: b.id, name: b.name, ...claudeToolStep(b.name, b.input) });
            }
            return;
          case "user":
            for (const b of line.message?.content ?? []) {
              if (b.type !== "tool_result" || !b.tool_use_id) continue;
              t.emit({ type: "tool-result", id: b.tool_use_id, ok: !b.is_error, summary: firstLine(resultText(b.content)) });
            }
            return;
          case "result": {
            if (!line.is_error && line.subtype === "success")
              return finish(() => resolve({ sessionId, stop: line.stop_reason ?? "end_turn" }));
            const detail = [line.result, ...(line.errors ?? [])].filter(Boolean).join(" ") || "Claude Code stopped with an error.";
            if (limited) {
              const when = limited.resetsAt
                ? ` It resets at ${new Date(limited.resetsAt * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`
                : "";
              return finish(() => reject(new Error(`You've reached your Claude plan's usage limit.${when}`)));
            }
            if (looksSignedOut(detail)) {
              return finish(() =>
                reject(new ChatError("Claude Code isn't signed in. Run `claude auth login` in a terminal, then try again.", "setup")),
              );
            }
            return finish(() => reject(new Error(detail)));
          }
        }
      };

      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        buf += chunk;
        for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
          const raw = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (!raw) continue;
          try {
            handle(JSON.parse(raw) as StreamLine);
          } catch {
            // not a JSON line (a warning printed to stdout): ignore
          }
        }
      });
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (c: string) => (stderr = (stderr + c).slice(-4000)));
      child.on("error", (e: NodeJS.ErrnoException) =>
        finish(() =>
          reject(
            e.code === "ENOENT"
              ? new ChatError("Claude Code isn't installed on this computer. Install it, sign in, then try again.", "setup")
              : e,
          ),
        ),
      );
      child.on("close", (code) => {
        // A last line without a trailing newline.
        if (buf.trim()) {
          try {
            handle(JSON.parse(buf) as StreamLine);
          } catch {
            // ignore
          }
        }
        finish(() => {
          const detail = firstLine(stderr) || `Claude Code exited (code ${code}).`;
          reject(
            looksSignedOut(stderr)
              ? new ChatError("Claude Code isn't signed in. Run `claude auth login` in a terminal, then try again.", "setup")
              : new Error(detail),
          );
        });
      });
      child.stdin.end(images.length ? userMessage(t.userText, images) : t.userText);
    });
  } finally {
    turns.delete(token);
    for (const id of asked) questions.get(id)?.(false);
  }
}
