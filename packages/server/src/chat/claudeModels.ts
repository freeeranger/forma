/**
 * Which models Claude Code offers. It knows that itself (for the version that's installed, and the plan it's
 * signed in with) and says so over the stream-json input its own Agent SDK uses: a control request, without a
 * message, so nothing goes to a model. Anthropic doesn't document this for other programs: whatever it answers
 * is read with care, and when it doesn't the chat gets by on Claude Code's names for its newest models.
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { EFFORTS, type EnvVars, type ModelOption } from "@forma/core";
import { claudeCommand } from "./claudeBin";
import { childEnv, designOnlyDir } from "./claudeCode";

/** Claude Code's names for the newest of each family. They have always worked, whatever the version. */
export const CLAUDE_NAMES: ModelOption[] = [
  { id: "", name: "Default" },
  { id: "opus", name: "Opus" },
  { id: "fable", name: "Fable" },
  { id: "sonnet", name: "Sonnet" },
  { id: "haiku", name: "Haiku" },
];

const TIMEOUT = 20_000;
/** The second question is only for more: not worth a long wait. */
const MORE_TIMEOUT = 3000;
const text = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 200) : "");

/** Claude Code's list as ours. Entries that don't look like a model are left out. */
export function claudeModels(raw: unknown): ModelOption[] {
  const out: ModelOption[] = [];
  for (const m of Array.isArray(raw) ? (raw as Record<string, unknown>[]) : []) {
    const value = text(m?.value);
    if (!value || out.some((o) => o.id === value)) continue;
    const about = text(m.description);
    const levels = Array.isArray(m.supportedEffortLevels) ? (m.supportedEffortLevels as unknown[]) : [];
    const efforts = EFFORTS.filter((e) => levels.includes(e));
    const thinks = efforts.length ? { efforts } : {};
    const exact = text(m.resolvedModel);
    if (value === "default") {
      out.unshift({ id: "", name: "Default", ...(exact ? { exact } : {}), ...thinks });
      continue;
    }
    // Turned off because it's too new for this version; for another reason (the plan) it's of no use here.
    const needsUpdate = m.disabled === true;
    if (needsUpdate && !/version of Claude Code/i.test(about)) continue;
    out.push({
      id: value,
      name: (text(m.displayName) || value).replace(/^Claude /, ""),
      ...(about && !needsUpdate ? { about } : {}),
      ...(exact && exact !== value ? { exact } : {}),
      ...(m.overflow === true ? { older: true } : {}),
      ...(needsUpdate ? { needsUpdate } : thinks),
    });
  }
  return out;
}

type Answer = { type?: string; response?: { subtype?: string; request_id?: string; response?: { models?: unknown } } };

/** Ask the installed Claude Code. Only its models are kept: the answer has the person's account in it too. */
export async function askClaudeModels(vars: EnvVars): Promise<ModelOption[]> {
  const cwd = designOnlyDir();
  await mkdir(cwd, { recursive: true });
  const env = childEnv(vars);
  const cmd = claudeCommand(env);
  const args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--no-session-persistence"];
  // Nothing of the person's own setup starts for this.
  const quiet = ["--strict-mcp-config", "--settings", JSON.stringify({ disableAllHooks: true })];
  return new Promise((resolve, reject) => {
    const child = spawn(cmd.file, [...cmd.args, ...args, ...quiet], { cwd, env, stdio: ["pipe", "pipe", "ignore"] });
    let models: ModelOption[] = [];
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdin.end();
      // It goes by itself once its input ends.
      setTimeout(() => child.kill(), 3000).unref();
      if (models.length) resolve(models);
      else reject(error ?? new Error("Claude Code didn't say which models it has."));
    };
    let timer = setTimeout(() => finish(), TIMEOUT);
    const ask = (id: string, subtype: string) =>
      child.stdin.write(`${JSON.stringify({ type: "control_request", request_id: id, request: { subtype } })}\n`);
    const read = (line: Answer) => {
      if (line.type !== "control_response" || !line.response) return;
      const { subtype, request_id, response } = line.response;
      const found = subtype === "success" ? claudeModels(response?.models) : [];
      if (found.length) models = found;
      // The second list also has the models that need a newer version. An older Claude Code doesn't know the question.
      if (request_id !== "models" || subtype !== "success") return finish();
      ask("all", "list_models");
      clearTimeout(timer);
      timer = setTimeout(() => finish(), MORE_TIMEOUT);
    };
    let buf = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buf += chunk;
      for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        try {
          read(JSON.parse(line) as Answer);
        } catch {
          // not JSON: a warning
        }
      }
    });
    child.stdin.on("error", () => {});
    child.on("error", finish);
    child.on("close", () => finish());
    ask("models", "initialize");
  });
}
