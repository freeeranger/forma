/**
 * The AI half of the person's settings (GET/PUT /api/settings), shared by the
 * chat panel and the Settings dialog so a save in one shows in the other.
 * Keys stay on the server; the editor only learns which providers have one.
 */
import { create } from "zustand";
import { api } from "../../api";

export type Provider = "anthropic" | "openai" | "openrouter" | "local";
export type Settings = {
  ai: { provider: Provider; models: Partial<Record<Provider, string>>; keys: Partial<Record<Provider, boolean>>; localUrl: string };
  figmaToken: boolean;
  name?: string;
};
export type SettingsPatch = {
  ai?: { provider?: Provider; models?: Partial<Record<Provider, string>>; keys?: Partial<Record<Provider, string>>; localUrl?: string };
  figmaToken?: string;
  name?: string;
};

/** The first model listed is the server's default for that provider (server/src/chat/agent.ts). */
export const PROVIDERS: { id: Provider; label: string; short: string; models: string[]; keyHint: string; keyUrl?: string }[] = [
  { id: "anthropic", label: "Anthropic (Claude)", short: "Anthropic", models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"], keyHint: "console.anthropic.com → API keys", keyUrl: "https://console.anthropic.com/settings/keys" },
  { id: "openai", label: "OpenAI", short: "OpenAI", models: ["gpt-5", "gpt-5-mini"], keyHint: "platform.openai.com → API keys", keyUrl: "https://platform.openai.com/api-keys" },
  { id: "openrouter", label: "OpenRouter", short: "OpenRouter", models: [], keyHint: "openrouter.ai → Keys. Model ids look like vendor/model.", keyUrl: "https://openrouter.ai/keys" },
  { id: "local", label: "Local model (Ollama, LM Studio…)", short: "Local", models: [], keyHint: "Optional: most local servers need no key." },
];
export const providerInfo = (p: Provider) => PROVIDERS.find((x) => x.id === p)!;

/** The model the server will use: the saved one, else the provider's default. */
export const modelOf = (s: Settings, p: Provider = s.ai.provider) => s.ai.models[p] || (p === "anthropic" || p === "openai" ? providerInfo(p).models[0] : "");

/** Can the chat run with these settings? A local server needs no key but isn't allowed when hosted. */
export function isReady(s: Settings, hosted: boolean, p: Provider = s.ai.provider) {
  if (p === "local") return !hosted && !!modelOf(s, p);
  return !!s.ai.keys[p] && !!modelOf(s, p);
}

const NAMES: Record<string, string> = { "gpt-5": "GPT-5", "gpt-5-mini": "GPT-5 mini" };

/** "claude-opus-5-5" → "Claude Opus 5.5"; ids we don't know are shown as they are. */
export function modelLabel(id: string): string {
  if (NAMES[id]) return NAMES[id];
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d))?$/.exec(id);
  if (m) return `Claude ${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ""}`;
  return id;
}

type AiSettingsState = {
  settings: Settings | null;
  /** Set when loading failed; the chat then works as before and shows server errors. */
  error: string | null;
  load: () => Promise<void>;
  save: (patch: SettingsPatch) => Promise<Settings>;
  /** For the Settings dialog: publish what a PUT returned. */
  set: (settings: Settings) => void;
};

export const useAiSettings = create<AiSettingsState>((set) => ({
  settings: null,
  error: null,
  async load() {
    try {
      set({ settings: await api<Settings>("/api/settings", { global: true }), error: null });
    } catch (e) {
      set({ error: (e as Error).message });
    }
  },
  async save(patch) {
    const settings = await api<Settings>("/api/settings", { method: "PUT", global: true, body: patch });
    set({ settings, error: null });
    return settings;
  },
  set: (settings) => set({ settings, error: null }),
}));
