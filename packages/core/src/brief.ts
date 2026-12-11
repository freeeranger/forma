/**
 * The design brief: notes for anyone (people and agents) working on this
 * design — what it's for, the brand, rules to keep. Saved as design.md in the
 * design folder; agents read it first. Plain Markdown in a Y.Text, so it
 * syncs live like everything else.
 */
import type * as Y from "yjs";

export const briefOf = (doc: Y.Doc) => doc.getText("brief");
export const briefText = (doc: Y.Doc) => briefOf(doc).toString();

/** Replace the brief, changing only the part that differs (so concurrent edits elsewhere survive). */
export function setBrief(doc: Y.Doc, text: string, origin: unknown) {
  const t = briefOf(doc);
  const old = t.toString();
  if (old === text) return;
  let start = 0;
  while (start < old.length && start < text.length && old[start] === text[start]) start++;
  let end = 0;
  while (end < old.length - start && end < text.length - start && old[old.length - 1 - end] === text[text.length - 1 - end]) end++;
  doc.transact(() => {
    t.delete(start, old.length - start - end);
    t.insert(start, text.slice(start, text.length - end));
  }, origin);
}
