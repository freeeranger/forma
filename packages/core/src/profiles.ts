/**
 * A person's profiles: separate accounts, such as one for work and one of their own, each with its own settings for
 * the AI chat and imports (server/src/settings.ts). Everyone has one; a design remembers which it's used with.
 */
export type ProfileName = { id: string; name: string };

/** The id of the one everyone starts with. What was asked before there were more was asked with it. */
export const FIRST_PROFILE = "default";
export const PROFILE_NAME_CHARS = 40;

/** What's wrong with a profile's name, given the others' (null: nothing). */
export function profileNameProblem(name: string, others: string[]): string | null {
  if (!name.trim()) return "Give the profile a name.";
  if (name.trim().length > PROFILE_NAME_CHARS) return `Use up to ${PROFILE_NAME_CHARS} characters.`;
  const taken = others.find((o) => o.toLowerCase() === name.trim().toLowerCase());
  return taken ? `There's a profile called ${taken} already.` : null;
}
