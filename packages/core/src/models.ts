/** The models the built-in chat can use, as their provider lists them, and how the Claude Code behind some of them is doing. */

/** How hard a model thinks before it answers, least first. */
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

export type ModelOption = {
  /**
   * What's saved, and what the provider gets: an exact id, or Claude Code's own name for the newest of a family
   * ("opus"), which moves on by itself. "" is Claude Code's default.
   */
  id: string;
  /** "Opus 5.5". */
  name: string;
  /** What it's for, in the provider's words. */
  about?: string;
  /** The model behind `id` right now, when that isn't exact. */
  exact?: string;
  /** A previous version: under "More models". */
  older?: boolean;
  /** Too new for the Claude Code that's installed. */
  needsUpdate?: boolean;
  /** How hard it can be told to think; missing when there's no choice. */
  efforts?: Effort[];
  /** …and how hard it thinks when nothing is chosen, where that's known. */
  effort?: Effort;
};

/** How hard a model is to think: as chosen, if it can. One we know nothing about gets what was chosen. */
export const effortOf = (model: ModelOption | undefined, chosen: Effort | undefined): Effort | undefined =>
  !model || (chosen && model.efforts?.includes(chosen)) ? chosen : model.effort;

/** The option a saved model is: by its id, or as the exact version that one of Claude Code's own names stands for. */
export const modelById = (models: ModelOption[], id: string): ModelOption | undefined =>
  models.find((m) => m.id === id) ?? models.find((m) => m.id && m.exact === id);

/** A model's name: the provider's, or (`claude`) read from the id: "claude-opus-5-5" is "Opus 5.5". Others are shown as they are. */
export function modelName(models: ModelOption[], id: string, claude: boolean): string {
  const known = modelById(models, id);
  // OpenRouter's have the maker's in front ("Qwen: Qwen3 32B").
  if (known) return known.name.replace(/^[^:]+: (?=.)/, "");
  const m = claude && /^(?:claude-)?([a-z]+)(?:-(\d+)(?:-(\d))?)?$/.exec(id);
  if (!m) return id;
  return `${m[1][0].toUpperCase()}${m[1].slice(1)}${m[2] ? ` ${m[2]}${m[3] ? `.${m[3]}` : ""}` : ""}`;
}

/** What Claude Code's default ("") is right now. */
export function defaultModelName(models: ModelOption[]): string | undefined {
  const exact = models.find((m) => !m.id)?.exact;
  return exact && (models.find((m) => m.id && (m.exact ?? m.id) === exact)?.name ?? modelName(models, exact, true));
}

/** The name of the model that answers with this one saved; undefined while it's only known as "Opus", not which one. */
export function answeringModel(models: ModelOption[], id: string, claude: boolean): string | undefined {
  const name = id ? modelName(models, id, claude) : defaultModelName(models);
  return name && (!claude || /\d/.test(name)) ? name : undefined;
}

/** `error`: why this is the last list the provider gave (or none), and not a new one. */
export type ModelList = { models: ModelOption[]; error?: string };

export type ClaudeUpdate = {
  /** The installed version; missing when there's none. */
  version?: string;
  /** A newer one that's out. */
  latest?: string;
  /** What updates it, when it came from a package manager: it can't do that itself. */
  command?: string;
  /** An update under way: waiting for replies to finish, or running. */
  state?: "waiting" | "updating";
  /** Why the last update didn't work. */
  error?: string;
};
