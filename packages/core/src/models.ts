/** The models the built-in chat can use, as their provider lists them, and how the Claude Code behind some of them is doing. */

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
