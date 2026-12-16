/**
 * A design's name is its folder's name ("Landing page.design" is "Landing page"), so a new name has to
 * work as a folder name on every system the design might be copied to, not only this one.
 */

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i; // Windows device names
const BAD = /[\\/:*?"<>|\p{Cc}]/u;
export const MAX_DESIGN_NAME = 120;

/** Why `name` (already trimmed) can't be a design's name, or null if it can. */
export function designNameProblem(name: string): string | null {
  if (!name) return "Name can't be empty.";
  if (BAD.test(name)) return "A name can't have \\ / : * ? \" < > or | in it.";
  if (name.startsWith(".")) return "A name can't start with a dot.";
  if (name.endsWith(".")) return "A name can't end with a dot.";
  if (RESERVED.test(name)) return `“${name}” is a name Windows keeps for itself.`;
  if (name.length > MAX_DESIGN_NAME) return `A name can be ${MAX_DESIGN_NAME} characters at most.`;
  return null;
}
