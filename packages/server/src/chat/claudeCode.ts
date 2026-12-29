/**
 * The "Claude Code" chat provider (local mode and personal servers): runs the person's own
 * installed `claude` CLI headless, on whatever login it already has (their
 * Claude plan or their own key), pointed at this design's MCP server.
 *
 * Anthropic's terms allow someone to use the unmodified Claude Code binary
 * with their own subscription, but not apps that handle Claude credentials.
 * So this never reads, stores or passes a Claude sign-in: it starts the program,
 * and the person signs in through Claude Code itself (`claude auth login`).
 * (Settings can give it environment variables, a key or a gateway's token among them, but not that sign-in's: core/env.ts.)
 * A team's server never offers it (that would run Claude for other people); a personal server has one person,
 * who it belongs to.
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
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { IncomingMessage } from "node:http";
import type { Effort, EnvVars } from "@forma/core";
import { PERMISSION_TOOL } from "../mcp";
import { type Access, configDir } from "../settings";
import type { ToolContext } from "../tools";
import { claudeCommand } from "./claudeBin";
import { ChatError, steerText, type ChatImage, type SteerMessage, type Steering } from "./shared";
import { claudeToolStep, describeStep, permissionQuestion, type Step } from "./steps";

export const TURN_HEADER = "x-design-chat-turn";
const PREFIX = "mcp__forma__";

// ---------- turn attribution ----------

const turns = new Map<string, ToolContext>();

/** Called when the last turn under way ends. */
const idle = new Set<() => void>();
/** While Claude Code updates itself: new turns wait for it (an npm install is replaced where it is). */
let updating: Promise<void> | null = null;

/** Run `update` once no reply is running; replies asked for meanwhile wait until it's done. */
export async function betweenTurns(start: () => void, update: () => Promise<void>): Promise<void> {
  while (turns.size) await new Promise<void>((resolve) => idle.add(resolve));
  start();
  updating = update().finally(() => {
    updating = null;
    statuses.clear();
  });
  await updating;
}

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
  /** What signs it in, typed in a terminal on this machine; missing when it is. */
  signIn?: string;
};

/** Run it to its end, without anything to read. A failure has what it said (`stdout`, `stderr`). */
export function runClaude(args: string[], vars: EnvVars, timeout = 15_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const env = childEnv(vars);
    const cmd = claudeCommand(env);
    const child = execFile(cmd.file, [...cmd.args, ...args], { timeout, env, maxBuffer: 1 << 20 }, (err, stdout, stderr) =>
      err ? reject(Object.assign(err, { stdout, stderr })) : resolve(stdout),
    );
    child.stdin?.end();
  });
}

/** By the variables it's started with, as each profile can have its own. */
const statuses = new Map<string, { at: number; status: Promise<ClaudeCodeStatus> }>();

/**
 * Is Claude Code installed and signed in, with the variables the person set for it? Cached briefly; `fresh` re-checks
 * (after the person signs in).
 */
export function claudeCodeStatus(vars: EnvVars, fresh = false): Promise<ClaudeCodeStatus> {
  const set = JSON.stringify(vars);
  const known = statuses.get(set);
  // While it's being replaced it may not run: that doesn't mean it's gone.
  if (known && (updating || (!fresh && Date.now() - known.at < 30_000))) return known.status;
  if (statuses.size > 20) statuses.clear();
  const status = askStatus(vars);
  statuses.set(set, { at: Date.now(), status });
  return status;
}

async function askStatus(vars: EnvVars): Promise<ClaudeCodeStatus> {
  // (`auth status` exits non-zero when signed out.)
  const auth = runClaude(["auth", "status", "--json"], vars).catch((e: { stdout?: string }) => e.stdout ?? "");
  let version: string;
  try {
    version = (await runClaude(["--version"], vars)).trim().split(/\s/)[0];
  } catch {
    return { installed: false };
  }
  const said = await auth;
  // Only the status flags are kept (never the account details it also prints).
  let flags: { loggedIn?: unknown; authMethod?: unknown };
  try {
    flags = JSON.parse(said);
  } catch {
    flags = { loggedIn: /"loggedIn"\s*:\s*true/.test(said) };
  }
  const loggedIn = flags.loggedIn === true;
  return {
    installed: true,
    version,
    loggedIn,
    authMethod: typeof flags.authMethod === "string" ? flags.authMethod : undefined,
    ...(loggedIn ? {} : { signIn: signInCommand(vars) }),
  };
}

/** No shell reads what's typed in Settings, so a "~" at the start is turned into the home folder here. */
const withHome = (value: string) => value.replace(/^~(?=$|[\\/])/, homedir());

/**
 * The child's environment: ours, minus the marker that makes Claude Code think it's nested in another session, and with
 * the variables the person set for it.
 */
export function childEnv(vars: EnvVars): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;
  for (const [name, value] of Object.entries(vars)) {
    // On Windows "Path" is "PATH", and only one of them would count.
    if (process.platform === "win32") for (const same of Object.keys(env)) if (same.toUpperCase() === name.toUpperCase()) delete env[same];
    if (value) env[name] = withHome(value);
    else delete env[name];
  }
  return env;
}

/** What signs Claude Code in, in a terminal: with a folder of its own for its settings, there. */
export function signInCommand({ CLAUDE_CONFIG_DIR: dir }: EnvVars, platform = process.platform): string {
  const command = "claude auth login";
  if (!dir) return command;
  if (platform === "win32") return `$env:CLAUDE_CONFIG_DIR = '${withHome(dir).replaceAll("'", "''")}'; ${command}`;
  const plain = /^[\w~./-]+$/.test(dir) ? dir : `'${withHome(dir).replaceAll("'", "'\\''")}'`;
  return `CLAUDE_CONFIG_DIR=${plain} ${command}`;
}

const signedOut = (vars: EnvVars) =>
  new ChatError(`Claude Code isn't signed in. Run \`${signInCommand(vars)}\` in a terminal, then try again.`, "setup");

/** Where Claude Code works when it only has the design's tools: a folder of its own, empty. */
export const designOnlyDir = () => join(configDir(), "claude-code");

// ---------- one turn ----------

type StreamLine = {
  type?: string;
  subtype?: string;
  session_id?: string;
  /** A user message's id (steering messages echoed back carry the one sent). */
  uuid?: string;
  event?: { type?: string; content_block?: { type?: string }; delta?: { type?: string; text?: string; thinking?: string } };
  parent_tool_use_id?: string | null;
  message?: {
    content?: {
      type?: string;
      id?: string;
      name?: string;
      input?: unknown;
      tool_use_id?: string;
      is_error?: boolean;
      content?: unknown;
      text?: string;
    }[];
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
  /** How hard it thinks; as Claude Code is set up by itself, when missing. */
  effort?: Effort;
  access: Access;
  /** Environment variables the person set for it. */
  vars: EnvVars;
  /** The design's folder: with full access Claude Code works in the folder it's in. */
  designDir: string;
  /** Claude Code's session id from the previous turn, to continue the conversation. */
  sessionId?: string;
  /** The session it's in, as soon as there is one: a turn that fails is still part of it. */
  onSession: (id: string) => void;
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
      | { type: "notice"; text: string }
      | { type: "steered"; ids: string[] },
  ) => void;
  signal: AbortSignal;
  /** Messages the person sends while this runs: passed on as they come, read after the current tool calls. */
  steering: Steering;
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

/**
 * One user message in Claude Code's stream-json input: the images as base64 image blocks, then the text.
 * `steer`: sent while it works, with priority "next": read as soon as the tool calls under way finish, in
 * the same turn (or, if the turn ends first, it starts the next one). Its uuid comes back when it's read.
 */
export function userMessage(text: string, images: ChatImage[], steer?: { uuid: string }): string {
  const content = [
    ...images.map((img) => ({ type: "image", source: { type: "base64", media_type: img.mediaType, data: img.data } })),
    { type: "text", text },
  ];
  const extra = steer ? { priority: "next", uuid: steer.uuid } : {};
  return `${JSON.stringify({ type: "user", message: { role: "user", content }, parent_tool_use_id: null, session_id: "", ...extra })}\n`;
}

/** The design's tools always run without asking (they're undoable); the rest per the access setting. */
function accessArgs(access: Access): string[] {
  const asks = ["--permission-prompt-tool", `${PREFIX}${PERMISSION_TOOL}`];
  switch (access) {
    case "design":
      // Only the design's tools: no shell, no file access, no web, none of the person's MCP servers.
      return ["--strict-mcp-config", "--tools", "", "--allowedTools", "mcp__forma"];
    case "ask":
      return ["--allowedTools", "mcp__forma", "--permission-mode", "default", ...asks];
    case "edits":
      return ["--allowedTools", "mcp__forma", "--permission-mode", "acceptEdits", ...asks];
    case "all":
      return ["--allowedTools", "mcp__forma", "--dangerously-skip-permissions"];
  }
}

/** Claude Code's own wording for "not signed in" varies by version; match the usual ones. */
const looksSignedOut = (s: string) => /log ?in|sign ?in|not authenticated|invalid api key|oauth|credentials/i.test(s);

/** Run one turn. Resolves with why it stopped. */
export async function claudeCodeTurn(t: ClaudeCodeTurn): Promise<string> {
  if (updating) t.emit({ type: "notice", text: "Claude Code is updating. The reply starts when it's done." });
  while (updating && !t.signal.aborted)
    await Promise.race([updating.catch(() => {}), new Promise((resolve) => t.signal.addEventListener("abort", resolve, { once: true }))]);
  if (t.signal.aborted) return "stopped";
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
  const cwd = full ? dirname(t.designDir) : designOnlyDir();
  await mkdir(cwd, { recursive: true });

  const mcpConfig = { mcpServers: { forma: { type: "http", url: t.mcpUrl, headers: { [TURN_HEADER]: token } } } };
  // The message goes in as a stream-json user message, and the input stays open for messages the person
  // sends while it works (steering), until the turn's result. Claude Code echoes each one back as it reads it.
  const images = t.images ?? [];
  const args = [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--input-format",
    "stream-json",
    "--replay-user-messages",
    "--mcp-config",
    JSON.stringify(mcpConfig),
    ...accessArgs(t.access),
    "--append-system-prompt",
    t.system,
    // No --max-turns: a reply runs until it's done, or the person stops it.
  ];
  if (t.model) args.push("--model", t.model);
  // One the model doesn't have, it takes for the next lower.
  if (t.effort) args.push("--effort", t.effort);
  if (t.sessionId) args.push("--resume", t.sessionId);

  try {
    return await new Promise((resolve, reject) => {
      const env = childEnv(t.vars);
      const cmd = claudeCommand(env);
      const child = spawn(cmd.file, [...cmd.args, ...args], { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
      let stderr = "";
      let buf = "";
      let limited: { resetsAt?: number } | null = null;
      let settled = false;
      // Steering messages passed on and not yet read, by uuid (= the message's id), with the text sent.
      const passed = new Map<string, string>();
      // Taking steering messages; the input is open.
      let taking = true;
      let ended = false;
      const pass = (m: SteerMessage) => {
        if (!taking || ended || passed.has(m.id)) return;
        const text = steerText([m]);
        passed.set(m.id, text);
        child.stdin.write(userMessage(text, [], { uuid: m.id }));
      };
      const unlisten = t.steering.listen(pass);
      const close = () => {
        taking = false;
        unlisten();
        if (ended) return;
        ended = true;
        child.stdin.end();
      };
      // After a result with a passed message still unread, Claude Code starts a turn with it: wait for that
      // (but not forever, if it doesn't).
      let lingering: ReturnType<typeof setTimeout> | undefined;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(lingering);
        t.signal.removeEventListener("abort", onAbort);
        close();
        fn();
      };
      const onAbort = () => {
        child.kill("SIGTERM");
        finish(() => resolve("stopped"));
      };
      t.signal.addEventListener("abort", onAbort);

      const handle = (line: StreamLine) => {
        if (lingering) {
          clearTimeout(lingering);
          lingering = undefined;
        }
        // Messages from inside a subagent aren't part of the visible reply.
        if (line.parent_tool_use_id) return;
        switch (line.type) {
          case "system":
            if (line.subtype === "init") {
              if (line.session_id) t.onSession(line.session_id);
              const design = line.mcp_servers?.find((s) => s.name === "forma");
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
          case "user": {
            // A steering message, echoed back as Claude Code reads it.
            const echoed =
              (line.uuid && passed.has(line.uuid) ? line.uuid : undefined) ??
              [...passed].find(([, text]) => line.message?.content?.some((b) => b.type === "text" && b.text === text))?.[0];
            if (echoed) {
              passed.delete(echoed);
              if (t.steering.read(echoed)) t.emit({ type: "steered", ids: [echoed] });
              return;
            }
            for (const b of line.message?.content ?? []) {
              if (b.type !== "tool_result" || !b.tool_use_id) continue;
              t.emit({ type: "tool-result", id: b.tool_use_id, ok: !b.is_error, summary: firstLine(resultText(b.content)) });
            }
            return;
          }
          case "result": {
            if (!line.is_error && line.subtype === "success") {
              const done = () => finish(() => resolve(line.stop_reason ?? "end_turn"));
              if (!passed.size) return done();
              // A message it hasn't read yet: it goes on with it in a new turn. No more come in meanwhile.
              taking = false;
              unlisten();
              lingering = setTimeout(done, 15_000);
              return;
            }
            const detail = [line.result, ...(line.errors ?? [])].filter(Boolean).join(" ") || "Claude Code stopped with an error.";
            if (limited) {
              const when = limited.resetsAt
                ? ` It resets at ${new Date(limited.resetsAt * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`
                : "";
              return finish(() => reject(new Error(`You've reached your Claude plan's usage limit.${when}`)));
            }
            if (looksSignedOut(detail)) {
              return finish(() => reject(signedOut(t.vars)));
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
          reject(looksSignedOut(stderr) ? signedOut(t.vars) : new Error(detail));
        });
      });
      child.stdin.on("error", () => {
        // It exited before reading everything: "close" reports why.
      });
      child.stdin.write(userMessage(t.userText, images));
      // Messages sent while it was starting.
      for (const m of t.steering.pending) pass(m);
    });
  } finally {
    turns.delete(token);
    if (!turns.size) {
      for (const wake of idle) wake();
      idle.clear();
    }
    for (const id of asked) questions.get(id)?.(false);
  }
}
