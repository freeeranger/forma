/**
 * The AI half of the person's settings (GET/PUT /api/settings), shared by the
 * chat panel and the Settings dialog so a save in one shows in the other.
 * Keys stay on the server; the editor only learns which providers have one (and which environment variables hold one).
 */
import {
  answeringModel,
  type ClaudeUpdate,
  defaultModelName,
  type Effort,
  effortOf,
  type EnvVar,
  modelById,
  type ModelList,
  modelName,
  type ModelOption,
} from "@forma/core";
import { create } from "zustand";
import { api } from "../../lib/api";

export type Provider = "anthropic" | "openai" | "openrouter" | "local" | "claude-code";
/** What Claude Code may do in the chat (server/src/settings.ts): the design only, or everything, asking first or not. */
export type Access = "design" | "ask" | "edits" | "all";
/** The person's own Claude Code CLI, as the server finds it (local mode and personal servers). */
export type ClaudeCodeStatus = {
  installed: boolean;
  version?: string;
  loggedIn?: boolean;
  authMethod?: string;
  /** The command that signs it in, when it isn't. */
  signIn?: string;
  hosted?: boolean;
};
export type Settings = {
  ai: {
    provider: Provider;
    models: Partial<Record<Provider, string>>;
    /** How hard each provider's model thinks, where it isn't the model's own default. */
    efforts: Partial<Record<Provider, Effort>>;
    keys: Partial<Record<Provider, boolean>>;
    localUrl: string;
    access: Access;
    /** Environment variables per provider. One without a value has a secret one. */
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
    keys?: Partial<Record<Provider, string>>;
    localUrl?: string;
    access?: Access;
    /** The variables that change; null removes one. */
    env?: Partial<Record<Provider, Record<string, string | null>>>;
  };
  figmaToken?: string;
  name?: string;
};

/**
 * `lists`: its models are few enough for a menu (the others' ids are typed, with suggestions), and the server uses the
 * first of them when none is chosen. `localOnly`: runs on the server's own machine, so a team's server never offers it.
 */
export const PROVIDERS: {
  id: Provider;
  label: string;
  short: string;
  lists?: boolean;
  keyHint: string;
  keyUrl?: string;
  localOnly?: boolean;
}[] = [
  {
    id: "claude-code",
    label: "Claude Code (your Claude plan)",
    short: "Claude Code",
    lists: true,
    localOnly: true,
    keyHint: "Runs your own Claude Code, with its own sign-in. Uses your Claude plan; Forma never sees your credentials.",
  },
  {
    id: "anthropic",
    label: "Anthropic (Claude)",
    short: "Anthropic",
    lists: true,
    keyHint: "console.anthropic.com → API keys",
    keyUrl: "https://console.anthropic.com/settings/keys",
  },
  {
    id: "openai",
    label: "OpenAI",
    short: "OpenAI",
    lists: true,
    keyHint: "platform.openai.com → API keys",
    keyUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    short: "OpenRouter",
    keyHint: "openrouter.ai → Keys. Model ids look like vendor/model.",
    keyUrl: "https://openrouter.ai/keys",
  },
  {
    id: "local",
    label: "Local model (Ollama, LM Studio…)",
    short: "Local",
    keyHint: "Optional: most local servers need no key.",
    localOnly: true,
  },
];
export const providerInfo = (p: Provider) => PROVIDERS.find((x) => x.id === p)!;

/** On a server shared with others? Yours, locally or as a personal server, can also run what's on its machine. */
export const onTeamServer = (s: { hosted: { personal: unknown } | null }) => !!s.hosted && !s.hosted.personal;

/** Providers this server can offer. */
export const providersFor = (team: boolean) => PROVIDERS.filter((p) => !team || !p.localOnly);

/** A provider's models as the server last got them from it. */
export const modelsOf = (p: Provider): ModelOption[] => useAiSettings.getState().models[p]?.models ?? [];

/** The model the server will use: the saved one, else the first of the provider's ("" = Claude Code picks, or it isn't known yet). */
export const modelOf = (s: Settings, p: Provider = s.ai.provider) =>
  s.ai.models[p] || (p !== "claude-code" && providerInfo(p).lists ? (modelsOf(p)[0]?.id ?? "") : "");

const EFFORT_NAMES: Record<Effort, string> = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };

/**
 * How hard the model in use can think, and which of these it does now; null when it can't be told. `id` "": its own
 * default, where the provider doesn't say what that is.
 */
export function thinkingOf(s: Settings, p: Provider = s.ai.provider) {
  const model = optionOf(modelOf(s, p), p);
  if (!model?.efforts) return null;
  const now = effortOf(model, s.ai.efforts[p]) ?? "";
  const levels = [
    ...(model.effort ? [] : [{ id: "" as const, name: "Default" }]),
    ...model.efforts.map((id) => ({ id, name: EFFORT_NAMES[id] })),
  ];
  return { levels, now, name: levels.find((l) => l.id === now)!.name };
}

/** Claude Code is usable: installed and signed in (in its own way; we only ask it). */
export const claudeCodeReady = (st: ClaudeCodeStatus | null) => !!st?.installed && !!st.loggedIn;

/** A variable the person set for a provider ("" leaves out one that Forma was started with: that's none). */
export const hasEnv = (s: Settings, p: Provider, name: string) => !!s.ai.env[p]?.some((v) => v.name === name && v.value !== "");

/** There's a key to ask this provider with. */
const hasKey = (s: Settings, p: Provider) => !!s.ai.keys[p] || (p === "anthropic" && hasEnv(s, p, "ANTHROPIC_AUTH_TOKEN"));

/** How Claude Code is signed in, as part of a sentence. */
export const signedInWith = ({ authMethod }: ClaudeCodeStatus) =>
  authMethod === "claude.ai" ? " with your Claude plan" : authMethod === "api_key" ? " with an API key" : "";

/** Can the chat run with these settings? Local servers need no key; nothing local runs on a team's server. */
export function isReady(s: Settings, team: boolean, p: Provider = s.ai.provider) {
  if (p === "claude-code") return !team && claudeCodeReady(useAiSettings.getState().claudeCode);
  if (p === "local") return !team && !!modelOf(s, p);
  return hasKey(s, p) && (!!providerInfo(p).lists || !!modelOf(s, p));
}

/** What the chat's model button shows: just the model ("Opus 5.5"). */
export function currentLabel(s: Settings): string {
  const p = s.ai.provider;
  const m = modelOf(s);
  if (m) return modelLabel(m, p);
  return p === "claude-code" ? (defaultName() ?? "Claude Code") : "Default model";
}

/** The full story, for the button's tooltip: "Claude Code · Opus 5.5 (opus)". */
export function fullLabel(s: Settings): string {
  const p = s.ai.provider;
  const m = modelOf(s);
  const name = m ? modelLabel(m, p) : (defaultName() ?? "");
  return [providerInfo(p).short, m ? `${name}${name !== m ? ` (${m})` : ""}` : `default model${name && ` (${name})`}`].join(" · ");
}

/** The option a saved model is. */
export const optionOf = (id: string, p: Provider) => modelById(modelsOf(p), id);

/** What Claude Code's default is right now. */
export const defaultName = () => defaultModelName(modelsOf("claude-code"));

const isClaude = (p: Provider) => p === "claude-code" || p === "anthropic";
export const modelLabel = (id: string, p: Provider) => modelName(modelsOf(p), id, isClaude(p));

/** The model that answers the next message, as its reply will name it; undefined while that isn't known. */
export function nextModel(s: Settings | null): string | undefined {
  const p = s?.ai.provider;
  return p && useAiSettings.getState().models[p] ? answeringModel(modelsOf(p), modelOf(s), isClaude(p)) : undefined;
}

type AiSettingsState = {
  settings: Settings | null;
  /** null until checked. */
  claudeCode: ClaudeCodeStatus | null;
  /** Its environment changed: what's known about it is from before. */
  claudeCodeChanged: boolean;
  /** Ask the server whether Claude Code is installed and signed in (`fresh` skips its short cache). */
  checkClaudeCode: (fresh?: boolean) => Promise<void>;
  /** The providers' models, once asked for. */
  models: Partial<Record<Provider, ModelList>>;
  /** Get a provider's models. The server answers with its last list; `url`: a local server that isn't saved yet. */
  loadModels: (p: Provider, opts?: { fresh?: boolean; url?: string }) => Promise<void>;
  /** Whether a newer Claude Code is out, and an update under way; null until checked. */
  claudeUpdate: ClaudeUpdate | null;
  checkClaudeUpdate: (fresh?: boolean) => Promise<void>;
  /** Update it on the server's machine. The state follows it to the end. */
  updateClaudeCode: () => Promise<void>;
  /** Set when loading failed; the chat then works as before and shows server errors. */
  error: string | null;
  load: () => Promise<void>;
  save: (patch: SettingsPatch) => Promise<Settings>;
  /** For the Settings dialog: publish what a PUT returned. */
  set: (settings: Settings) => void;
};

/** Follow an update to its end; then it's another Claude Code, with other models. */
let following = false;
async function followUpdate() {
  if (following) return;
  following = true;
  const { checkClaudeUpdate, checkClaudeCode, loadModels } = useAiSettings.getState();
  while (useAiSettings.getState().claudeUpdate?.state) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await checkClaudeUpdate();
  }
  following = false;
  await checkClaudeCode(true);
  await loadModels("claude-code");
}

export const useAiSettings = create<AiSettingsState>((set, get) => ({
  settings: null,
  claudeCode: null,
  claudeCodeChanged: false,
  models: {},
  claudeUpdate: null,
  error: null,
  async load() {
    try {
      const [settings] = await Promise.all([api<Settings>("/api/settings", { global: true }), get().checkClaudeCode()]);
      set({ settings, error: null });
      const { provider } = settings.ai;
      for (const { id, lists } of PROVIDERS)
        if (id === "claude-code" ? claudeCodeReady(get().claudeCode) : lists ? hasKey(settings, id) : id === provider)
          void get().loadModels(id);
    } catch (e) {
      set({ error: (e as Error).message });
    }
  },
  async checkClaudeCode(fresh = false) {
    try {
      set({ claudeCode: await api<ClaudeCodeStatus>(`/api/chat/claude-code${fresh ? "?fresh=1" : ""}`) });
    } catch {
      set({ claudeCode: { installed: false } });
    }
  },
  async loadModels(p, { fresh, url } = {}) {
    const query = new URLSearchParams({ provider: p, ...(fresh ? { fresh: "1" } : {}), ...(url ? { url } : {}) });
    try {
      const list = await api<ModelList>(`/api/models?${query}`, { global: true });
      set({ models: { ...get().models, [p]: list } });
    } catch {
      // The last list stays.
    }
  },
  async checkClaudeUpdate(fresh = false) {
    try {
      const claudeUpdate = await api<ClaudeUpdate>(`/api/claude-code/update${fresh ? "?fresh=1" : ""}`, { global: true });
      set({ claudeUpdate });
      if (claudeUpdate.state) void followUpdate();
    } catch {
      // The connection dropped: an update goes on without it.
    }
  },
  async updateClaudeCode() {
    try {
      set({ claudeUpdate: await api<ClaudeUpdate>("/api/claude-code/update", { method: "POST", global: true }) });
      void followUpdate();
    } catch (e) {
      set({ claudeUpdate: { ...get().claudeUpdate, error: (e as Error).message } });
    }
  },
  async save(patch) {
    const settings = await api<Settings>("/api/settings", { method: "PUT", global: true, body: patch });
    set({ settings, error: null });
    const { keys = {}, env = {}, localUrl } = patch.ai ?? {};
    if (env["claude-code"]) {
      set({ claudeCodeChanged: true, claudeUpdate: null });
      void get()
        .checkClaudeCode()
        .then(() => set({ claudeCodeChanged: false }));
      void get().checkClaudeUpdate();
    }
    // Another key or server has other models.
    for (const p of new Set([...Object.keys(keys), ...Object.keys(env), ...(localUrl ? ["local"] : [])] as Provider[]))
      void get().loadModels(p);
    return settings;
  },
  set: (settings) => set({ settings, error: null }),
}));
