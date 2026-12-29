/** The models the built-in chat can use, as their provider lists them. */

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
};

/** `error`: why this is the last list the provider gave (or none), and not a new one. */
export type ModelList = { models: ModelOption[]; error?: string };
