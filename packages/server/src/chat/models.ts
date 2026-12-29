/**
 * The models each provider has, asked from the provider itself: Claude Code (claudeModels.ts), Anthropic's
 * Models API, OpenAI, OpenRouter, or the server on this machine. So a new model is there the day it's out, and
 * nothing here names one, but for what to use when a provider doesn't answer.
 *
 * The last list is kept beside the person's settings. It's what they see at once, and all they see when the
 * provider can't be reached; behind it a new one is asked for a few times a day, and whenever Claude Code has
 * another version or the key changes.
 */
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { EFFORTS, type EnvVars, type ModelOption } from "@forma/core";
import { envOf, type Provider, type Settings, type SettingsStore } from "../settings";
import { anthropicClient, FALLBACK_BETA } from "./anthropic";
import { claudeCodeStatus } from "./claudeCode";
import { askClaudeModels, CLAUDE_NAMES } from "./claudeModels";
import { OPENROUTER_URL } from "./completions";
import { openaiAt } from "./responses";

/** A model, with what a request to it may have (Anthropic says). */
export type KnownModel = ModelOption & { adaptive?: boolean; fallbacks?: boolean; maxTokens?: number };
type Thinking = Pick<ModelOption, "efforts" | "effort">;

/** `for`: what the list was asked with (a version, a key, variables), so another one asks again. */
type Kept = { for: string; at: number; models: KnownModel[] };
/** What's kept of a model. With another number, what an earlier Forma kept is asked for again. */
const FORMAT = 2;
type KeptLists = { format: number } & Partial<Record<Provider, Kept>>;
type Source = { for: string; ask: () => Promise<KnownModel[]> };

const FRESH_MS = 6 * 3600_000;
const TIMEOUT = 10_000;
const NAMES: Partial<Record<Provider, string>> = { anthropic: "Anthropic", openai: "OpenAI", openrouter: "OpenRouter" };

/** Why a provider gave no list, for the person. */
class ListError extends Error {}

// ---------- asking ----------

/** The order Claude's families are offered in: the first is the default. Another family goes after these. */
const LINES = ["opus", "fable", "sonnet", "haiku"];

type AnthropicModel = Pick<
  Anthropic.Beta.BetaModelInfo,
  "id" | "display_name" | "line" | "lifecycle" | "capabilities" | "max_tokens" | "allowed_fallback_models"
>;

/**
 * Anthropic's models, newest first as it gives them: the newest of each family, then the rest as older ones. (A gateway
 * may say no more than their ids.)
 */
export function anthropicModels(list: AnthropicModel[]): KnownModel[] {
  const active = list.filter((m) => (m.lifecycle ?? "active") === "active");
  const place = (line: string) => (LINES.includes(line) ? LINES.indexOf(line) : LINES.length);
  const newest = active
    .filter((m) => m.line && active.find((x) => x.line === m.line) === m)
    .sort((a, b) => place(a.line!) - place(b.line!));
  const thinking = (m: AnthropicModel): Thinking => {
    const efforts = EFFORTS.filter((e) => m.capabilities?.effort[e]?.supported);
    // Design is worth some thought.
    return efforts.length ? { efforts, effort: efforts.includes("high") ? "high" : efforts.at(-1) } : {};
  };
  const option = (m: AnthropicModel, older: boolean): KnownModel => ({
    id: m.id,
    name: (m.display_name ?? m.id).replace(/^Claude /, ""),
    ...(older && newest.length ? { older } : {}),
    ...(m.capabilities ? { adaptive: !!m.capabilities.thinking.types.adaptive.supported } : {}),
    ...thinking(m),
    fallbacks: !!m.allowed_fallback_models?.length,
    ...(m.max_tokens ? { maxTokens: m.max_tokens } : {}),
  });
  return [...newest.map((m) => option(m, false)), ...active.filter((m) => !newest.includes(m)).map((m) => option(m, true))];
}

async function askAnthropic(apiKey: string, vars: EnvVars): Promise<KnownModel[]> {
  const client = anthropicClient(apiKey, vars, { timeout: TIMEOUT, maxRetries: 1 });
  const all: AnthropicModel[] = [];
  // The beta is for `allowed_fallback_models`.
  for await (const m of client.beta.models.list({ limit: 1000, betas: [FALLBACK_BETA] })) all.push(m);
  return anthropicModels(all);
}

/** What GPT-5 came in, before it had lines with names: older ones once there are. */
const GPT_SIZES = ["", "mini", "nano"];
/** The order OpenAI's are offered in, like Claude's: Sol is the one for most work, Astra the larger one. */
const GPT_LINES = ["sol", "astra", "terra", "luna", ...GPT_SIZES];
/** Made for something else, or priced for it. */
const GPT_OTHER = ["chat", "codex", "cyber", "pro"];

/**
 * OpenAI's list has everything it makes, by id only: the GPT models that can design are picked out by their names,
 * from GPT-5 on. The newest of each line comes first, then the rest as older ones.
 */
export function openaiModels(ids: string[]): KnownModel[] {
  const all = ids.flatMap((id) => {
    const [, major, minor, line = ""] = /^gpt-(\d+)(?:\.(\d+))?(?:-([a-z]+))?$/.exec(id) ?? [];
    if (!(Number(major) >= 5) || GPT_OTHER.includes(line)) return [];
    const name = `GPT-${major}${minor ? `.${minor}` : ""}`;
    const label = GPT_SIZES.includes(line) ? line : line[0].toUpperCase() + line.slice(1);
    return [{ id, line, version: Number(major) + Number(minor ?? 0) / 100, name: label ? `${name} ${label}` : name }];
  });
  // Its list doesn't say. Some older ones don't think unless they're told to, so they all are.
  const thinking = (version: number): Thinking => ({
    efforts: EFFORTS.slice(0, version >= 5.06 ? 5 : version >= 5.02 ? 4 : 3),
    effort: "medium",
  });
  const place = (line: string) => (GPT_LINES.includes(line) ? GPT_LINES.indexOf(line) : GPT_LINES.length);
  all.sort((a, b) => b.version - a.version || place(a.line) - place(b.line));
  const lines = all.filter((m) => !GPT_SIZES.includes(m.line));
  const newest = (lines.length ? lines : all)
    .filter((m, _, among) => among.find((x) => x.line === m.line) === m)
    .sort((a, b) => place(a.line) - place(b.line));
  return [
    ...newest.map(({ id, name, version }) => ({ id, name, ...thinking(version) })),
    ...all.filter((m) => !newest.includes(m)).map(({ id, name, version }) => ({ id, name, older: true, ...thinking(version) })),
  ];
}

/** GET a list in OpenAI's format. */
async function getList<T extends { id: string }>(base: string, key?: string, headers?: Record<string, string>): Promise<T[]> {
  const res = await fetch(`${base}/models`, {
    headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...headers },
    signal: AbortSignal.timeout(TIMEOUT),
    redirect: "error",
  });
  if (!res.ok) throw Object.assign(new Error(`${res.status} ${res.statusText}`), { status: res.status });
  const data = ((await res.json()) as { data?: unknown }).data;
  return Array.isArray(data) ? data.filter((m): m is T => typeof m?.id === "string" && m.id.length <= 200) : [];
}

type RouterModel = {
  id: string;
  name?: string;
  supported_parameters?: string[];
  reasoning?: { supported_efforts?: string[] | null; default_effort?: string; default_enabled?: boolean } | null;
};

async function askOpenRouter(): Promise<KnownModel[]> {
  const list = await getList<RouterModel>(OPENROUTER_URL);
  const thinking = ({ reasoning: r }: RouterModel): Thinking => {
    const efforts = EFFORTS.filter((e) => r?.supported_efforts?.includes(e));
    const effort = r?.default_enabled === false ? undefined : efforts.find((e) => e === r?.default_effort);
    return efforts.length ? { efforts, ...(effort ? { effort } : {}) } : {};
  };
  // The chat works through tools. A ":batch" model answers hours later.
  return list
    .filter((m) => m.supported_parameters?.includes("tools") && !m.id.endsWith(":batch"))
    .map((m) => ({ id: m.id, name: m.name ?? m.id, ...thinking(m) }));
}

const plain = (ids: string[]): KnownModel[] => ids.filter((id) => !/embed/i.test(id)).map((id) => ({ id, name: id }));

const askLocal = async (url: string, key?: string): Promise<KnownModel[]> => plain((await getList(url, key)).map((m) => m.id));

async function askOpenAI(key: string, vars: EnvVars): Promise<KnownModel[]> {
  const { baseUrl, headers } = openaiAt(vars);
  const ids = (await getList(baseUrl, key, headers)).map((m) => m.id);
  const models = openaiModels(ids);
  // A gateway has what its owner put there, under any name.
  return vars.OPENAI_BASE_URL ? [...models, ...plain(ids.filter((id) => !models.some((m) => m.id === id)))] : models;
}

/** What to ask, or null when there's nothing to ask with yet. */
async function sourceOf(provider: Provider, settings: Settings, localUrl = settings.ai.localUrl): Promise<Source | null> {
  const { ai } = settings;
  const key = ai.keys[provider];
  const vars = envOf(settings, provider);
  const set = Object.keys(vars).length ? JSON.stringify(vars) : "";
  const mark = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 12);
  switch (provider) {
    case "claude-code": {
      const { installed, loggedIn, version } = await claudeCodeStatus(vars);
      const asked = [version, set && mark(set)].filter(Boolean).join(" ");
      return installed && loggedIn ? { for: asked, ask: () => askClaudeModels(vars) } : null;
    }
    case "anthropic": {
      const secret = vars.ANTHROPIC_AUTH_TOKEN || key;
      return secret ? { for: mark(secret + set), ask: () => askAnthropic(key ?? "", vars) } : null;
    }
    case "openai":
      return key ? { for: mark(key + set), ask: () => askOpenAI(key, vars) } : null;
    case "openrouter":
      return { for: "", ask: askOpenRouter };
    case "local":
      return { for: mark(`${localUrl} ${key ?? ""}`), ask: () => askLocal(localUrl, key) };
  }
}

/** Somewhere other than the provider itself, that the person's variables send its requests to. */
const gatewayOf = (settings: Settings, provider: Provider) =>
  provider === "claude-code" ? undefined : envOf(settings, provider)[`${provider.toUpperCase()}_BASE_URL`];

function explain(provider: Provider, e: unknown, localUrl: string, gateway?: string): string {
  if (e instanceof ListError) return e.message;
  const status = (e as { status?: number }).status;
  if (provider === "claude-code") return "Claude Code didn't say which models it has.";
  if (provider === "local") return status ? `${localUrl} has no list of models.` : `Nothing answers at ${localUrl}.`;
  const name = gateway ? new URL(gateway).host : NAMES[provider];
  if (status === 401 || status === 403) return `${name} doesn't accept this ${gateway ? "key" : "API key"}.`;
  return `Couldn't get the list of models from ${name}.`;
}

// ---------- keeping ----------

export class ModelLists {
  private lists: Promise<KeptLists> | null = null;
  private asking = new Map<string, Promise<KnownModel[]>>();
  private readonly file: string;

  constructor(private readonly settings: SettingsStore) {
    this.file = join(dirname(settings.file), "models.json");
  }

  private load() {
    this.lists ??= readFile(this.file, "utf8")
      .then((s) => JSON.parse(s) as KeptLists)
      .catch(() => null)
      .then((lists) => (lists?.format === FORMAT ? lists : { format: FORMAT }));
    return this.lists;
  }

  /** Ask now, once however many want to know, and keep the answer. */
  private ask(provider: Provider, source: Source): Promise<KnownModel[]> {
    const id = `${provider} ${source.for}`;
    let asked = this.asking.get(id);
    if (!asked) {
      asked = (async () => {
        const models = await source.ask();
        if (!models.length) throw new ListError("There are no models to choose from.");
        const kept = await this.load();
        kept[provider] = { for: source.for, at: Date.now(), models };
        await writeFile(this.file, `${JSON.stringify(kept)}\n`, { mode: 0o600 }).catch(() => {});
        return models;
      })().finally(() => this.asking.delete(id));
      this.asking.set(id, asked);
    }
    return asked;
  }

  /**
   * A provider's models. `fresh` asks again whatever is kept; `localUrl`: the server on this machine to ask, when
   * it isn't the saved one yet.
   */
  async get(
    provider: Provider,
    { fresh = false, localUrl }: { fresh?: boolean; localUrl?: string } = {},
  ): Promise<{ models: KnownModel[]; error?: string }> {
    const settings = this.settings.get();
    const names = provider === "claude-code" ? CLAUDE_NAMES : [];
    const source = await sourceOf(provider, settings, localUrl);
    const kept = (await this.load())[provider];
    // Claude Code didn't answer this time, or is signed out: what it had is more than its names for the newest ones.
    if (!source) return { models: (provider === "claude-code" && kept?.models) || names };
    if (kept?.for === source.for && !fresh) {
      if (Date.now() - kept.at > FRESH_MS) void this.ask(provider, source).catch(() => {});
      return { models: kept.models };
    }
    try {
      return { models: await this.ask(provider, source) };
    } catch (e) {
      const gateway = gatewayOf(settings, provider);
      // Another server's models are no help.
      const last = (provider === "local" || gateway) && kept?.for !== source.for ? undefined : kept?.models;
      return { models: last ?? names, error: explain(provider, e, localUrl ?? settings.ai.localUrl, gateway) };
    }
  }

  /** The last list it gave, without asking for one. */
  async kept(provider: Provider): Promise<KnownModel[]> {
    return (await this.load())[provider]?.models ?? [];
  }

  /** A model by its id, or the one to use when none is chosen: the first. */
  async find(provider: Provider, id: string | undefined): Promise<KnownModel | undefined> {
    const { models } = await this.get(provider);
    return id ? models.find((m) => m.id === id) : models[0];
  }
}

const lists = new WeakMap<SettingsStore, ModelLists>();
/** The lists that go with a person's settings. */
export function modelLists(settings: SettingsStore): ModelLists {
  const known = lists.get(settings) ?? new ModelLists(settings);
  lists.set(settings, known);
  return known;
}
