/**
 * The AI half of the person's settings (GET/PUT /api/settings), shared by the
 * chat panel and the Settings dialog so a save in one shows in the other.
 * Keys stay on the server; the editor only learns which providers have one.
 */
import { type ClaudeUpdate, type Effort, effortOf, type ModelList, type ModelOption } from "@forma/core";
import { create } from "zustand";
import { api } from "../../lib/api";

export type Provider = "anthropic" | "openai" | "openrouter" | "local" | "claude-code";
/** What Claude Code may do in the chat (server/src/settings.ts): the design only, or everything, asking first or not. */
export type Access = "design" | "ask" | "edits" | "all";
/** The person's own Claude Code CLI, as the server finds it (local mode and personal servers). */
export type ClaudeCodeStatus = { installed: boolean; version?: string; loggedIn?: boolean; authMethod?: string; hosted?: boolean };
export type Settings = {
  ai: {
    provider: Provider;
    models: Partial<Record<Provider, string>>;
    /** How hard each provider's model thinks, where it isn't the model's own default. */
    efforts: Partial<Record<Provider, Effort>>;
    keys: Partial<Record<Provider, boolean>>;
    localUrl: string;
    access: Access;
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

/** Can the chat run with these settings? Local servers need no key; nothing local runs on a team's server. */
export function isReady(s: Settings, team: boolean, p: Provider = s.ai.provider) {
  if (p === "claude-code") return !team && claudeCodeReady(useAiSettings.getState().claudeCode);
  if (p === "local") return !team && !!modelOf(s, p);
  return !!s.ai.keys[p] && (!!providerInfo(p).lists || !!modelOf(s, p));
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

/** The option a saved model is: by its id, or as the exact version that one of Claude Code's own names stands for. */
export const optionOf = (id: string, p: Provider) => {
  const models = modelsOf(p);
  return models.find((m) => m.id === id) ?? models.find((m) => m.id && m.exact === id);
};

/** What Claude Code's default is right now. */
export function defaultName(): string | undefined {
  const models = modelsOf("claude-code");
  const exact = models.find((m) => !m.id)?.exact;
  return exact && (models.find((m) => m.id && (m.exact ?? m.id) === exact)?.name ?? modelLabel(exact, "claude-code"));
}

/** A model's name: the provider's, or read from the id ("claude-opus-5-5" → "Opus 5.5"). Others are shown as they are. */
export function modelLabel(id: string, p: Provider): string {
  const known = optionOf(id, p);
  // OpenRouter's have the maker's in front ("Qwen: Qwen3 32B").
  if (known) return known.name.replace(/^[^:]+: (?=.)/, "");
  const m = /^(?:claude-)?([a-z]+)(?:-(\d+)(?:-(\d))?)?$/.exec(id);
  if (!m || (p !== "claude-code" && p !== "anthropic")) return id;
  return `${m[1][0].toUpperCase()}${m[1].slice(1)}${m[2] ? ` ${m[2]}${m[3] ? `.${m[3]}` : ""}` : ""}`;
}

type AiSettingsState = {
  settings: Settings | null;
  /** null until checked. */
  claudeCode: ClaudeCodeStatus | null;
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
  models: {},
  claudeUpdate: null,
  error: null,
  async load() {
    try {
      const [settings] = await Promise.all([api<Settings>("/api/settings", { global: true }), get().checkClaudeCode()]);
      set({ settings, error: null });
      const { provider, keys } = settings.ai;
      for (const { id, lists } of PROVIDERS)
        if (id === "claude-code" ? claudeCodeReady(get().claudeCode) : lists ? keys[id] : id === provider) void get().loadModels(id);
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
    // Another key or server has other models.
    for (const p of [...(Object.keys(patch.ai?.keys ?? {}) as Provider[]), ...(patch.ai?.localUrl ? ["local" as const] : [])])
      void get().loadModels(p);
    return settings;
  },
  set: (settings) => set({ settings, error: null }),
}));
