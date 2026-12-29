/**
 * Per-person settings: the AI provider for the built-in chat (with API keys)
 * and a Figma token for imports. Stored outside design folders so keys never
 * end up in a repository: ~/.config/forma/settings.json in local mode, the
 * user's folder in hosted mode. Files are written readable by the owner only.
 * Keys never go back to the browser; the editor only learns which are set. The same goes for the values of environment
 * variables that hold one.
 *
 * A person can have several profiles, for separate accounts: each has all of these settings, and only their name is
 * shared. A design remembers which it's used with, in the person's folder for it (where its chats are, chat/chats.ts).
 */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  type Effort,
  EFFORTS,
  type EnvVar,
  type EnvVars,
  envProblem,
  FIRST_PROFILE,
  isSecretEnv,
  type ProfileName,
  profileNameProblem,
} from "@forma/core";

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
  /** The profile these are of, when it isn't the only one there ever was. */
  profile?: ProfileName;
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
  /** The profile these are of, and all of the person's. */
  profile: string;
  profiles: ProfileName[];
  /** An earlier profile whose Claude Code this one's is: the same folder, so the same sign-in. */
  sameClaude?: string;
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

const MAX_PROFILES = 20;

type ProfileData = ProfileName & Pick<Settings, "ai" | "figmaToken">;
/** What's in the file: the first profile's settings at the top, where they were before there were more. */
type SettingsFile = Pick<Settings, "ai" | "figmaToken" | "name"> & {
  profile?: ProfileName;
  /** The others. */
  profiles?: ProfileData[];
  /** The one used last. */
  current?: string;
};

const defaultAi = (): Settings["ai"] => ({
  provider: "anthropic",
  models: {},
  efforts: {},
  keys: {},
  localUrl: DEFAULT_LOCAL_URL,
  access: "design",
  env: {},
});
const readAi = (saved: Partial<Settings["ai"]> | undefined): Settings["ai"] => {
  const ai = { ...defaultAi(), ...saved };
  return ACCESS.includes(ai.access) ? ai : { ...ai, access: "design" };
};

/** The environment variables a person set for a provider. */
export const envOf = ({ ai }: Settings, provider: Provider): EnvVars => ai.env[provider] ?? {};

export function configDir(): string {
  if (process.env.FORMA_CONFIG_DIR) return process.env.FORMA_CONFIG_DIR;
  const base = process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
  return join(base, "forma");
}

/** Where a person's folder for a design says which profile it's used with. */
const PROFILE_FILE = "profile";

/** One person's settings: their profiles, each with what the chat and imports use. */
export class SettingsStore {
  private name?: string;
  /** The first one is everybody's. */
  private all: ProfileData[] = [{ id: FIRST_PROFILE, name: "Default", ai: defaultAi() }];
  private current = FIRST_PROFILE;
  private readonly handles = new Map<string, Profile>();
  /** When the file was last changed, as far as we know. */
  private at?: number;

  constructor(readonly file: string) {
    this.read();
  }

  /** What's in the file, if it changed: another Forma on this computer (the app, a server) may have written it. */
  private read() {
    const at = statSync(this.file, { throwIfNoEntry: false })?.mtimeMs;
    if (at === undefined || at === this.at) return;
    this.at = at;
    try {
      const { ai, figmaToken, name, profile, profiles, current } = JSON.parse(readFileSync(this.file, "utf8")) as Partial<SettingsFile>;
      const first = { id: profile?.id ?? FIRST_PROFILE, name: profile?.name ?? "Default", ai: readAi(ai), figmaToken };
      this.all = [first, ...(profiles ?? []).map((p) => ({ ...p, ai: readAi(p.ai) }))];
      this.name = name;
      this.current = this.all.some((p) => p.id === current) ? current! : first.id;
    } catch (e) {
      console.warn(`[design] ignoring unreadable settings file ${this.file}: ${(e as Error).message}`);
    }
  }

  private write() {
    const [{ id, name, ai, figmaToken }, ...profiles] = this.all;
    const plain = !profiles.length && id === FIRST_PROFILE && name === "Default";
    const data: SettingsFile = {
      ai,
      figmaToken,
      name: this.name,
      ...(plain ? {} : { profile: { id, name }, profiles, current: this.current }),
    };
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    chmodSync(this.file, 0o600);
    this.at = statSync(this.file).mtimeMs;
  }

  // ---------- profiles ----------

  /** Everyone's names, in the order they were made. */
  names(): ProfileName[] {
    this.read();
    return this.all.map(({ id, name }) => ({ id, name }));
  }

  profile(id: string): Profile | undefined {
    if (!this.names().some((p) => p.id === id)) return undefined;
    const known = this.handles.get(id) ?? new Profile(this, id);
    this.handles.set(id, known);
    return known;
  }

  /**
   * The profile a design is used with, by the person's folder for it; without one, or for a design they have yet to
   * use, the one they used last.
   */
  of(dir?: string): Profile {
    const first = this.names()[0].id;
    const last = this.profile(this.current)!;
    if (!dir || this.all.length === 1 || !existsSync(dir)) return last;
    const file = join(dir, PROFILE_FILE);
    const own = existsSync(file) && this.profile(readFileSync(file, "utf8").trim());
    // Its chats are from before there was a choice (or from a profile that's gone).
    return own || (readdirSync(dir).some((name) => name.endsWith(".json")) ? this.profile(first)! : last);
  }

  /** Use a profile from here on, for a design (by the person's folder for it) and for the ones that come. */
  use(id: string, dir?: string) {
    if (!this.profile(id)) throw new Error("That profile is gone.");
    if (this.current !== id) {
      this.current = id;
      this.write();
    }
    if (!dir || this.all.length === 1) return;
    const file = join(dir, PROFILE_FILE);
    if (existsSync(file) && readFileSync(file, "utf8").trim() === id) return;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(file, `${id}\n`, { mode: 0o600 });
  }

  /** A new profile, with the provider and models of one there is. Its keys, variables and tokens are its own to come. */
  add(name: string, from: Profile): Profile {
    this.named(name);
    if (this.all.length >= MAX_PROFILES) throw new Error(`That's ${MAX_PROFILES} profiles, as many as there can be.`);
    const { ai } = structuredClone(from.data);
    const id = randomBytes(6).toString("hex");
    this.all.push({ id, name: name.trim(), ai: { ...ai, keys: {}, env: {} } });
    this.write();
    return this.profile(id)!;
  }

  rename(id: string, name: string) {
    this.named(name, id);
    if (!this.profile(id)) throw new Error("That profile is gone.");
    this.all = this.all.map((p) => (p.id === id ? { ...p, name: name.trim() } : p));
    this.write();
  }

  /** Delete a profile, with its keys. Designs used with it go on with the first one. */
  remove(id: string) {
    if (!this.profile(id)) return;
    if (this.all.length === 1) throw new Error("There has to be one profile.");
    rmSync(this.profile(id)!.modelsFile, { force: true });
    this.all = this.all.filter((p) => p.id !== id);
    this.handles.delete(id);
    if (this.current === id) this.current = this.all[0].id;
    this.write();
  }

  private named(name: string, id?: string) {
    const others = this.names().filter((p) => p.id !== id);
    const problem = profileNameProblem(
      name,
      others.map((p) => p.name),
    );
    if (problem) throw new Error(problem);
  }

  /** An earlier profile whose Claude Code has the same folder as this one's. */
  sameClaude(id: string): string | undefined {
    const at = this.all.findIndex((p) => p.id === id);
    const folder = ({ ai }: ProfileData) => ai.env["claude-code"]?.CLAUDE_CONFIG_DIR || "";
    return this.all.slice(0, Math.max(0, at)).find((p) => folder(p) === folder(this.all[at]))?.name;
  }

  // ---------- what's in them ----------

  /** A profile's settings as they are now; undefined when it was deleted. */
  data(id: string): (ProfileData & { shared?: string; only: boolean }) | undefined {
    this.read();
    const found = this.all.find((p) => p.id === id);
    return found && { ...found, shared: this.name, only: this.all.length === 1 && id === FIRST_PROFILE };
  }

  save(id: string, { ai, figmaToken }: Pick<Settings, "ai" | "figmaToken">, name: string | undefined) {
    if (!this.profile(id)) throw new Error("That profile is gone.");
    this.all = this.all.map((p) => (p.id === id ? { ...p, ai, figmaToken } : p));
    this.name = name;
    this.write();
  }

  /** The profile used last, for who isn't about a design. */
  get(): Settings {
    return this.of().get();
  }

  view(): PublicSettings {
    return this.of().view();
  }

  async update(patch: SettingsPatch): Promise<PublicSettings> {
    return this.of().update(patch);
  }
}

/** One of a person's profiles. */
export class Profile {
  private last?: NonNullable<ReturnType<SettingsStore["data"]>>;

  constructor(
    private readonly person: SettingsStore,
    readonly id: string,
  ) {}

  /** (A reply under way ends with what it had when its profile is deleted.) */
  get data() {
    this.last = this.person.data(this.id) ?? this.last!;
    return this.last;
  }

  /** Where the providers' lists of models are kept (chat/models.ts). */
  get modelsFile(): string {
    return join(dirname(this.person.file), this.id === FIRST_PROFILE ? "models.json" : `models-${this.id}.json`);
  }

  get(): Settings {
    const { id, name, ai, figmaToken, shared, only } = this.data;
    return { ...(only ? {} : { profile: { id, name } }), ai, figmaToken, name: shared };
  }

  view(): PublicSettings {
    const settings = this.get();
    const { ai, figmaToken, name } = settings;
    const keys: Partial<Record<Provider, boolean>> = {};
    const env: PublicSettings["ai"]["env"] = {};
    for (const p of PROVIDERS) {
      keys[p] = !!ai.keys[p];
      const vars = Object.entries(envOf(settings, p));
      if (vars.length) env[p] = vars.map(([name, value]) => (value && isSecretEnv(name, value) ? { name } : { name, value }));
    }
    return {
      profile: this.id,
      profiles: this.person.names(),
      sameClaude: this.person.sameClaude(this.id),
      ai: { provider: ai.provider, models: ai.models, efforts: ai.efforts, keys, localUrl: ai.localUrl, access: ai.access, env },
      figmaToken: !!figmaToken,
      name,
    };
  }

  /** Change some of it: all of the patch, or nothing when something in it can't be. */
  async update(patch: SettingsPatch): Promise<PublicSettings> {
    let { ai, figmaToken, name } = structuredClone(this.get());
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
    if (typeof patch.figmaToken === "string") figmaToken = patch.figmaToken.trim() || undefined;
    if (typeof patch.name === "string") name = patch.name.trim().slice(0, 60) || undefined;
    this.person.save(this.id, { ai, figmaToken }, name);
    return this.view();
  }
}
