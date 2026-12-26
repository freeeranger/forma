/**
 * The AI half of the person's settings (GET/PUT /api/settings), shared by the
 * chat panel and the Settings dialog so a save in one shows in the other.
 * Keys stay on the server; the editor only learns which providers have one.
 */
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
    keys?: Partial<Record<Provider, string>>;
    localUrl?: string;
    access?: Access;
  };
  figmaToken?: string;
  name?: string;
};

/**
 * `models`: the newest of each family, offered first; the first is the server's default for
 * that provider (server/src/chat/agent.ts). `more`: older versions, behind "More models".
 * `localOnly`: runs on the server's own machine, so a team's server never offers it.
 */
const CLAUDE = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"];
const OLDER_CLAUDE = [
  "claude-fable-5-1",
  "claude-fable-5",
  "claude-opus-5",
  "claude-opus-4-8",
  "claude-opus-4-7",
  "claude-opus-4-6",
  "claude-sonnet-5",
  "claude-sonnet-4-6",
  "claude-haiku-4-5",
];

export const PROVIDERS: {
  id: Provider;
  label: string;
  short: string;
  models: string[];
  more?: string[];
  keyHint: string;
  keyUrl?: string;
  localOnly?: boolean;
}[] = [
  {
    id: "claude-code",
    label: "Claude Code (your Claude plan)",
    short: "Claude Code",
    models: CLAUDE,
    more: OLDER_CLAUDE,
    localOnly: true,
    keyHint: "Runs your own Claude Code, with its own sign-in. Uses your Claude plan; Forma never sees your credentials.",
  },
  {
    id: "anthropic",
    label: "Anthropic (Claude)",
    short: "Anthropic",
    models: CLAUDE,
    more: OLDER_CLAUDE,
    keyHint: "console.anthropic.com → API keys",
    keyUrl: "https://console.anthropic.com/settings/keys",
  },
  {
    id: "openai",
    label: "OpenAI",
    short: "OpenAI",
    models: ["gpt-5", "gpt-5-mini"],
    keyHint: "platform.openai.com → API keys",
    keyUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    short: "OpenRouter",
    models: [],
    keyHint: "openrouter.ai → Keys. Model ids look like vendor/model.",
    keyUrl: "https://openrouter.ai/keys",
  },
  {
    id: "local",
    label: "Local model (Ollama, LM Studio…)",
    short: "Local",
    models: [],
    keyHint: "Optional: most local servers need no key.",
    localOnly: true,
  },
];
export const providerInfo = (p: Provider) => PROVIDERS.find((x) => x.id === p)!;

/** On a server shared with others? Yours, locally or as a personal server, can also run what's on its machine. */
export const onTeamServer = (s: { hosted: { personal: unknown } | null }) => !!s.hosted && !s.hosted.personal;

/** Providers this server can offer. */
export const providersFor = (team: boolean) => PROVIDERS.filter((p) => !team || !p.localOnly);

/** The model the server will use: the saved one, else the provider's default ("" = Claude Code picks). */
export const modelOf = (s: Settings, p: Provider = s.ai.provider) =>
  s.ai.models[p] || (p === "anthropic" || p === "openai" ? providerInfo(p).models[0] : "");

/** Claude Code is usable: installed and signed in (in its own way; we only ask it). */
export const claudeCodeReady = (st: ClaudeCodeStatus | null) => !!st?.installed && !!st.loggedIn;

/** Can the chat run with these settings? Local servers need no key; nothing local runs on a team's server. */
export function isReady(s: Settings, team: boolean, p: Provider = s.ai.provider) {
  if (p === "claude-code") return !team && claudeCodeReady(useAiSettings.getState().claudeCode);
  if (p === "local") return !team && !!modelOf(s, p);
  return !!s.ai.keys[p] && !!modelOf(s, p);
}

const NAMES: Record<string, string> = {
  "gpt-5": "GPT-5",
  "gpt-5-mini": "GPT-5 mini",
  opus: "Opus",
  sonnet: "Sonnet",
  haiku: "Haiku",
  fable: "Fable",
};

/** What the chat's model button shows: just the model ("Opus 5.5"); Claude Code on its own default says so. */
export function currentLabel(s: Settings): string {
  const m = modelOf(s);
  if (!m) return s.ai.provider === "claude-code" ? "Claude Code" : "Default model";
  return modelLabel(m).replace(/^Claude /, "");
}

/** The full story, for the button's tooltip: "Claude Code · Claude Opus 5.5 (claude-opus-5-5)". */
export function fullLabel(s: Settings): string {
  const m = modelOf(s);
  const provider = providerInfo(s.ai.provider).short;
  return m ? `${provider} · ${modelLabel(m)}${modelLabel(m) !== m ? ` (${m})` : ""}` : `${provider} · default model`;
}

/** "claude-opus-5-5" → "Claude Opus 5.5"; ids we don't know are shown as they are. */
export function modelLabel(id: string): string {
  if (NAMES[id]) return NAMES[id];
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d))?$/.exec(id);
  if (m) return `Claude ${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ""}`;
  return id;
}

type AiSettingsState = {
  settings: Settings | null;
  /** null until checked. */
  claudeCode: ClaudeCodeStatus | null;
  /** Ask the server whether Claude Code is installed and signed in (`fresh` skips its short cache). */
  checkClaudeCode: (fresh?: boolean) => Promise<void>;
  /** Set when loading failed; the chat then works as before and shows server errors. */
  error: string | null;
  load: () => Promise<void>;
  save: (patch: SettingsPatch) => Promise<Settings>;
  /** For the Settings dialog: publish what a PUT returned. */
  set: (settings: Settings) => void;
};

export const useAiSettings = create<AiSettingsState>((set, get) => ({
  settings: null,
  claudeCode: null,
  error: null,
  async load() {
    try {
      const [settings] = await Promise.all([api<Settings>("/api/settings", { global: true }), get().checkClaudeCode()]);
      set({ settings, error: null });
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
  async save(patch) {
    const settings = await api<Settings>("/api/settings", { method: "PUT", global: true, body: patch });
    set({ settings, error: null });
    return settings;
  },
  set: (settings) => set({ settings, error: null }),
}));
