/**
 * Per-person settings: the AI provider for the built-in chat (with API keys)
 * and a Figma token for imports. Stored outside design folders so keys never
 * end up in a repository: ~/.config/forma/settings.json in local mode, the
 * user's folder in hosted mode. Files are written readable by the owner only.
 * Keys never go back to the browser; the editor only learns which are set. The same goes for the values of environment
 * variables that hold one.
 */
import { existsSync, readFileSync } from "node:fs";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { type Effort, EFFORTS, type EnvVar, type EnvVars, envProblem, isSecretEnv } from "@forma/core";

/** "claude-code" runs the person's own Claude Code CLI (not on a team's server; it has no key here). */
export const PROVIDERS = ["anthropic", "openai", "openrouter", "local", "claude-code"] as const;
export type Provider = (typeof PROVIDERS)[number];

/**
 * What the chat's Claude Code may do. "design": only this design's tools. The others are full access,
 * as in a terminal (files, commands, web, the person's CLAUDE.md, skills and MCP servers), differing in
 * what it asks first, like Claude Code's own permission modes: "ask" (edits and commands), "edits"
 * (commands only), "all" (nothing).
 */
export const ACCESS = ["design", "ask", "edits", "all"] as const;
export type Access = (typeof ACCESS)[number];

export type Settings = {
  ai: {
    provider: Provider;
    /** Model per provider, so switching back and forth keeps each choice. */
    models: Partial<Record<Provider, string>>;
    /** How hard each provider's model thinks, where it isn't the model's own default. */
    efforts: Partial<Record<Provider, Effort>>;
    keys: Partial<Record<Provider, string>>;
    /** OpenAI-compatible endpoint for local models (Ollama, LM Studio, llama.cpp…). */
    localUrl: string;
    /** Claude Code's access (a personal server allows only "design" unless started with --full-access). */
    access: Access;
    /** Environment variables per provider (core/env.ts). Never on a team's server: they decide what runs there, and where requests go. */
    env: Partial<Record<Provider, EnvVars>>;
  };
  figmaToken?: string;
  /** Display name in local mode (hosted mode uses the account name). */
  name?: string;
};

export type PublicSettings = {
  ai: {
    provider: Provider;
    models: Partial<Record<Provider, string>>;
    efforts: Partial<Record<Provider, Effort>>;
    keys: Partial<Record<Provider, boolean>>;
    localUrl: string;
    access: Access;
    env: Partial<Record<Provider, EnvVar[]>>;
  };
  figmaToken: boolean;
  name?: string;
};

export type SettingsPatch = {
  ai?: {
    provider?: Provider;
    models?: Partial<Record<Provider, string>>;
    /** "" goes back to the model's default. */
    efforts?: Partial<Record<Provider, Effort | "">>;
    /** A key, or "" to remove it. */
    keys?: Partial<Record<Provider, string>>;
    localUrl?: string;
    access?: Access;
    /** The variables that change; null removes one. */
    env?: Partial<Record<Provider, Record<string, string | null>>>;
  };
  figmaToken?: string;
  name?: string;
};

export const DEFAULT_LOCAL_URL = "http://localhost:11434/v1";

const defaults = (): Settings => ({
  ai: { provider: "anthropic", models: {}, efforts: {}, keys: {}, localUrl: DEFAULT_LOCAL_URL, access: "design", env: {} },
});

/** The environment variables a person set for a provider. */
export const envOf = ({ ai }: Settings, provider: Provider): EnvVars => ai.env[provider] ?? {};

export function configDir(): string {
  if (process.env.FORMA_CONFIG_DIR) return process.env.FORMA_CONFIG_DIR;
  const base = process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
  return join(base, "forma");
}

export class SettingsStore {
  private data: Settings;

  constructor(readonly file: string) {
    this.data = defaults();
    if (existsSync(file)) {
      try {
        const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<Settings>;
        this.data = { ...defaults(), ...raw, ai: { ...defaults().ai, ...raw.ai } };
        if (!ACCESS.includes(this.data.ai.access)) this.data.ai.access = "design";
      } catch (e) {
        console.warn(`[design] ignoring unreadable settings file ${file}: ${(e as Error).message}`);
      }
    }
  }

  get(): Settings {
    return this.data;
  }

  view(): PublicSettings {
    const { ai, figmaToken, name } = this.data;
    const keys: Partial<Record<Provider, boolean>> = {};
    const env: PublicSettings["ai"]["env"] = {};
    for (const p of PROVIDERS) {
      keys[p] = !!ai.keys[p];
      const vars = Object.entries(envOf(this.data, p));
      if (vars.length) env[p] = vars.map(([name, value]) => (value && isSecretEnv(name, value) ? { name } : { name, value }));
    }
    return {
      ai: { provider: ai.provider, models: ai.models, efforts: ai.efforts, keys, localUrl: ai.localUrl, access: ai.access, env },
      figmaToken: !!figmaToken,
      name,
    };
  }

  async update(patch: SettingsPatch): Promise<PublicSettings> {
    const ai = this.data.ai;
    if (patch.ai?.provider) {
      if (!PROVIDERS.includes(patch.ai.provider)) throw new Error(`Unknown provider "${patch.ai.provider}".`);
      ai.provider = patch.ai.provider;
    }
    for (const [p, m] of Object.entries(patch.ai?.models ?? {})) {
      if (PROVIDERS.includes(p as Provider) && typeof m === "string") ai.models[p as Provider] = m.trim().slice(0, 200);
    }
    for (const [p, e] of Object.entries(patch.ai?.efforts ?? {})) {
      if (!PROVIDERS.includes(p as Provider)) continue;
      if (!e) delete ai.efforts[p as Provider];
      else if (EFFORTS.includes(e)) ai.efforts[p as Provider] = e;
      else throw new Error(`Unknown level of thinking "${e}".`);
    }
    for (const [p, k] of Object.entries(patch.ai?.keys ?? {})) {
      if (!PROVIDERS.includes(p as Provider) || p === "claude-code" || typeof k !== "string") continue;
      if (k.trim()) ai.keys[p as Provider] = k.trim();
      else delete ai.keys[p as Provider];
    }
    if (typeof patch.ai?.localUrl === "string") {
      const url = patch.ai.localUrl.trim() || DEFAULT_LOCAL_URL;
      if (!/^https?:\/\//.test(url)) throw new Error("The local model URL must start with http:// or https://.");
      ai.localUrl = url.replace(/\/+$/, "");
    }
    if (patch.ai?.access !== undefined) {
      if (!ACCESS.includes(patch.ai.access)) throw new Error(`Unknown access "${patch.ai.access}".`);
      ai.access = patch.ai.access;
    }
    for (const [p, changes] of Object.entries(patch.ai?.env ?? {}) as [Provider, Record<string, string | null>][]) {
      if (!PROVIDERS.includes(p)) continue;
      const vars = { ...ai.env[p] };
      for (const [name, value] of Object.entries(changes ?? {})) {
        if (value === null) {
          delete vars[name];
          continue;
        }
        if (typeof value !== "string" || value.length > 10_000 || value.includes("\0"))
          throw new Error(`${name} needs a value that's text.`);
        const problem = envProblem(p, name, value.trim());
        if (problem) throw new Error(problem);
        vars[name] = value.trim();
      }
      if (Object.keys(vars).length) ai.env[p] = vars;
      else delete ai.env[p];
    }
    if (typeof patch.figmaToken === "string") this.data.figmaToken = patch.figmaToken.trim() || undefined;
    if (typeof patch.name === "string") this.data.name = patch.name.trim().slice(0, 60) || undefined;
    await mkdir(dirname(this.file), { recursive: true });
    await writeFile(this.file, `${JSON.stringify(this.data, null, 2)}\n`, { mode: 0o600 });
    await chmod(this.file, 0o600);
    return this.view();
  }
}
